import { AudioSampleEntry, createFile, MP4BoxBuffer, VisualSampleEntry } from 'mp4box';
import type { Movie, Sample, Track } from 'mp4box';
import { orientSourceGeometry } from './source-geometry';
import { indexFrames, sourceFrameId } from '../measurement/timing';
import type { IndexedFrame } from '../measurement/contracts';
import type { BrowserFixtureManifest } from './contracts';
import { MAX_RECORDING_BYTES, readFixtureManifest } from './fixture-manifest';
import { MediaError } from './media-error';
import type { MediaMetadata } from './messages';

const MP4_SLICE_BYTES = 512 * 1024;
const MAX_SAMPLE_BYTES = 2 * 1024 * 1024;
const MAX_PRESENTATION_BYTES = 128 * 1024 * 1024;
const MAX_PRESENTATION_SAMPLES = 30_000;
const MAX_PRESENTATION_PIXELS = 1920 * 1080;
const IDENTITY_DISPLAY_MATRIX = [65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824];

export interface DecodeSample {
  readonly id: string;
  readonly offset: number;
  readonly size: number;
  readonly timestamp: number;
  readonly duration: number;
  readonly sync: boolean;
}

export interface AvcSource {
  readonly metadata: MediaMetadata;
  readonly samples: readonly DecodeSample[];
  readonly config: VideoDecoderConfig;
}

function unsupportedContainer(): MediaError {
  return new MediaError('decoder', 'media-unsupported-container',
    'Use a supported single-track AVC MP4 with square pixels and a fixed display orientation.');
}

function mismatchedSamples(): MediaError {
  return new MediaError('timing', 'media-sample-mismatch',
    'The timing manifest and original have different sample timing or geometry. Select the matching pair.');
}

type ImportTimeline = 'capture' | 'presentation';

async function inspectMovie(recording: File, signal: AbortSignal, timeline: ImportTimeline) {
  const file = createFile(false);
  const inspection: { movie?: Movie } = {};
  file.onReady = (info) => { inspection.movie = info; };
  file.onError = () => { throw unsupportedContainer(); };
  for (let offset = 0; offset < recording.size;) {
    const end = Math.min(recording.size, offset + MP4_SLICE_BYTES);
    const bytes = await recording.slice(offset, end).arrayBuffer();
    signal.throwIfAborted();
    const next = file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(bytes, offset), end === recording.size);
    const { movie } = inspection;
    if (movie && (!movie.isFragmented || timeline === 'capture')) break;
    // A fragmented track keeps adding samples after onReady. MP4Box can skip media payloads between fragment headers.
    offset = movie?.isFragmented && typeof next === 'number' && Number.isSafeInteger(next) && next > end ? next : end;
  }
  const { movie } = inspection;
  if (!movie || movie.videoTracks.length !== 1 || (movie.isFragmented && timeline === 'capture')) throw unsupportedContainer();
  if (movie.isFragmented) file.flush();
  return { file, track: movie.videoTracks[0], audioTracks: movie.audioTracks };
}

function toMicroseconds(ticks: number, timescale: number): number {
  const denominator = BigInt(timescale);
  const rounded = Number((BigInt(Math.abs(ticks)) * 2_000_000n + denominator) / (2n * denominator));
  return ticks < 0 ? -rounded : rounded;
}

function matchesSample(sample: Sample, expected: BrowserFixtureManifest['samples'][number], timescale: number): boolean {
  return sample.number === expected.ordinal && sample.cts === expected.ptsTicks
    && sample.dts === expected.dtsTicks && sample.duration === expected.durationTicks
    && sample.is_sync === expected.sync && sample.timescale === timescale
    && toMicroseconds(sample.cts, timescale) === expected.presentationUs;
}

async function recordingHash(recording: File, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  // Both import paths bound the file size before hashing.
  const digest = await crypto.subtle.digest('SHA-256', await recording.arrayBuffer());
  signal.throwIfAborted();
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readAvcTrack(recording: File, signal: AbortSignal, timeline: ImportTimeline) {
  const { file, track } = await inspectMovie(recording, signal, timeline);
  const width = track.video?.width;
  const height = track.video?.height;
  if (!width || !height || !/^avc1\.[\da-f]{6}$/i.test(track.codec)) throw unsupportedContainer();

  const mp4Samples = file.getTrackSamplesInfo(track.id);
  const entry = mp4Samples[0]?.description;
  if (!mp4Samples[0]?.is_sync || !(entry instanceof VisualSampleEntry) || entry.type !== 'avc1' || !entry.avcC
    || mp4Samples.some((sample) => sample.description !== entry)) throw unsupportedContainer();
  const aspect = file.getBox('pasp');
  if (track.matrix.length !== 9 || !Array.from(track.matrix).every((value, index) => value === IDENTITY_DISPLAY_MATRIX[index])
    || track.track_width !== width || track.track_height !== height
    || entry.boxes?.some(({ type }) => type === 'clap')
    || (aspect && (aspect.hSpacing <= 0 || aspect.hSpacing !== aspect.vSpacing))) throw unsupportedContainer();

  if (mp4Samples.some(({ offset, size }) => !Number.isSafeInteger(offset) || offset < 0
    || !Number.isSafeInteger(size) || size <= 0 || size > MAX_SAMPLE_BYTES || offset + size > recording.size)) {
    throw unsupportedContainer();
  }

  const geometry = orientSourceGeometry({ codedWidth: width, codedHeight: height, rotation: 0, mirror: false });
  if (!geometry.ok) throw unsupportedContainer();

  const { start, hdr_size: headerSize, size } = entry.avcC;
  if (start === undefined || headerSize === undefined || size <= headerSize || size > 64 * 1024
    || start < 0 || start + size > recording.size) throw unsupportedContainer();
  const description = await recording.slice(start + headerSize, start + size).arrayBuffer();
  signal.throwIfAborted();
  return {
    track, mp4Samples, geometry: geometry.value,
    config: { codec: track.codec, codedWidth: width, codedHeight: height, description },
  };
}

export async function openAvcSource(recording: File, manifestFile: File, signal: AbortSignal): Promise<AvcSource> {
  const manifest = await readFixtureManifest(manifestFile);
  const mismatch = new MediaError('timing', 'media-source-mismatch', 'Select the original MP4 that belongs to this timing manifest.');
  if (recording.size !== manifest.sourceByteLength || recording.size > MAX_RECORDING_BYTES) throw mismatch;
  const sourceSha256 = await recordingHash(recording, signal);
  if (sourceSha256 !== manifest.captureMap.clip.sourceSha256.toLowerCase()) throw mismatch;

  const { track, mp4Samples, geometry, config } = await readAvcTrack(recording, signal, 'capture');
  if (track.edits?.length) {
    throw new MediaError('timing', 'media-edit-unsupported',
      'This fixture route accepts only an unedited timeline. Select the generated original.');
  }
  if (track.id !== manifest.captureMap.clip.trackId || track.timescale !== manifest.timeBase.denominator
    || geometry.width !== manifest.codedWidth || geometry.height !== manifest.codedHeight
    || mp4Samples.length !== manifest.samples.length
    || mp4Samples.some((sample, ordinal) => !matchesSample(sample, manifest.samples[ordinal], track.timescale))) {
    throw mismatchedSamples();
  }

  const clip = { sourceSha256, trackId: track.id };
  const index = indexFrames(clip, manifest.timeBase, manifest.samples, manifest.captureMap);
  if (!index.ok || index.value.frames.some((frame) => frame.captureUs === null)) throw mismatchedSamples();
  return {
    metadata: {
      timeline: 'capture',
      label: recording.name,
      byteLength: recording.size,
      codec: track.codec,
      framingId: `${sourceSha256}:${track.id}:${manifest.codedWidth}x${manifest.codedHeight}:identity`,
      geometry,
      index: index.value,
    },
    samples: mp4Samples.map((sample, ordinal) => ({
      id: sourceFrameId(clip, sample.number),
      offset: sample.offset,
      size: sample.size,
      timestamp: manifest.samples[ordinal].presentationUs,
      duration: toMicroseconds(sample.duration, track.timescale),
      sync: sample.is_sync,
    })),
    config,
  };
}

function playbackWindow(track: Track, samples: readonly Sample[]): { origin: number; durationUs: number } {
  const edits = track.edits ?? [];
  if (edits.length === 0) {
    return { origin: Math.min(...samples.map(({ cts }) => cts)), durationUs: Infinity };
  }
  const [edit] = edits;
  if (edits.length === 1 && edit.media_rate_integer === 1 && edit.media_rate_fraction === 0
    && Number.isSafeInteger(edit.media_time) && edit.media_time >= 0 && Number.isSafeInteger(edit.segment_duration)
    && edit.segment_duration > 0 && Number.isSafeInteger(track.movie_timescale) && track.movie_timescale > 0) {
    return { origin: edit.media_time, durationUs: toMicroseconds(edit.segment_duration, track.movie_timescale) };
  }
  throw new MediaError('decoder', 'media-edit-unsupported', 'Use a single continuous MP4 clip with standard playback timing.');
}

export async function openPresentationAvcSource(recording: File, signal: AbortSignal): Promise<AvcSource> {
  if (recording.size === 0) throw unsupportedContainer();
  if (recording.size > MAX_PRESENTATION_BYTES) {
    throw new MediaError('decoder', 'media-presentation-too-large', 'Choose a local AVC MP4 of 128 MiB or less.');
  }
  const { track, mp4Samples, geometry, config } = await readAvcTrack(recording, signal, 'presentation');
  if (!Number.isSafeInteger(track.id) || track.id <= 0 || !Number.isSafeInteger(track.timescale) || track.timescale <= 0
    || geometry.width * geometry.height > MAX_PRESENTATION_PIXELS || mp4Samples.length > MAX_PRESENTATION_SAMPLES
    || mp4Samples.some((sample, ordinal) => sample.number !== ordinal || sample.timescale !== track.timescale
      || !Number.isSafeInteger(sample.cts) || !Number.isSafeInteger(sample.dts)
      || !Number.isSafeInteger(sample.duration) || sample.duration <= 0)) {
    throw new MediaError('decoder', 'media-presentation-unsupported',
      'Use an AVC MP4 with stable sample timing and up to 1920 × 1080 pixels.');
  }
  const { origin, durationUs } = playbackWindow(track, mp4Samples);
  const sourceSha256 = await recordingHash(recording, signal);
  const clip = { sourceSha256, trackId: track.id };
  const samples = mp4Samples.map((sample) => ({
    id: sourceFrameId(clip, sample.number), offset: sample.offset, size: sample.size, sync: sample.is_sync,
    timestamp: toMicroseconds(sample.cts, track.timescale), duration: toMicroseconds(sample.duration, track.timescale),
  }));
  const frames: IndexedFrame[] = mp4Samples.map((sample, ordinal) => ({
    id: samples[ordinal].id, ordinal, ptsTicks: sample.cts, dtsTicks: sample.dts, durationTicks: sample.duration,
    presentationUs: toMicroseconds(sample.cts - origin, track.timescale), sync: sample.is_sync,
    exposure: 'uncertain', captureUs: null, segmentId: null, issues: [],
  }));
  if (new Set(samples.map(({ timestamp }) => timestamp)).size !== samples.length
    || samples.some(({ timestamp, duration }) => !Number.isSafeInteger(timestamp) || !Number.isSafeInteger(duration) || duration <= 0)
    || frames.some(({ presentationUs }) => !Number.isSafeInteger(presentationUs))) {
    throw new MediaError('decoder', 'media-presentation-unsupported', 'The video does not provide unique, usable presentation times.');
  }
  const visibleFrames = frames.filter(({ presentationUs }) => presentationUs >= 0 && presentationUs < durationUs)
    .sort((left, right) => left.presentationUs - right.presentationUs);
  if (visibleFrames.length < 2 || visibleFrames.some(({ presentationUs }, i) =>
    i > 0 && presentationUs === visibleFrames[i - 1].presentationUs)) throw unsupportedContainer();

  return {
    metadata: {
      timeline: 'presentation', label: recording.name, byteLength: recording.size, codec: track.codec,
      framingId: `${sourceSha256}:${track.id}:${geometry.width}x${geometry.height}:identity`, geometry,
      // An edit moves its media origin to playback zero. Unedited MP4 keeps its original PTS.
      playbackOffsetUs: track.edits?.length ? 0 : toMicroseconds(origin, track.timescale),
      index: { clip, timeBase: { numerator: 1, denominator: track.timescale }, frames: visibleFrames },
    },
    samples,
    config,
  };
}

// Optional audio must share the native player's movie clock. Complex audio edits are omitted.
export async function readPresentationAac(recording: File, signal: AbortSignal) {
  const { file, track: video, audioTracks } = await inspectMovie(recording, signal, 'presentation');
  if (audioTracks.length !== 1) return null;
  const [track] = audioTracks;
  if (track.codec !== 'mp4a.40.2' || !track.audio || track.timescale <= 0) return null;
  const audio = file.getTrackSamplesInfo(track.id);
  const videoSamples = file.getTrackSamplesInfo(video.id);
  if (audio.length === 0 || audio.length > 80_000 || !videoSamples.length) return null;
  const entry = audio[0].description;
  if (!(entry instanceof AudioSampleEntry)) return null;
  const esds = entry.boxes?.find((box) => box.type === 'esds') as
    { esd?: { findDescriptor(tag: number): { findDescriptor(tag: number): { data?: unknown } | undefined } | undefined } } | undefined;
  const description: unknown = esds?.esd?.findDescriptor(4)?.findDescriptor(5)?.data;
  if (!(description instanceof Uint8Array) || description.length < 2 || description.length > 64) return null;
  const audioOrigin = track.edits?.length ? playbackWindow(track, audio).origin : 0;
  const videoOffset = video.edits?.length ? 0 : toMicroseconds(playbackWindow(video, videoSamples).origin, video.timescale);
  if (audio.some((sample) => sample.description !== entry || sample.timescale !== track.timescale ||
    !Number.isSafeInteger(sample.cts) || !Number.isSafeInteger(sample.duration) || sample.duration <= 0 ||
    !Number.isSafeInteger(sample.offset) || !Number.isSafeInteger(sample.size) || sample.offset < 0 ||
    sample.size <= 0 || sample.size > 32_768 || sample.offset + sample.size > recording.size)) return null;
  return {
    config: { codec: track.codec, description: Uint8Array.from(description), sampleRate: track.audio.sample_rate,
      numberOfChannels: track.audio.channel_count } satisfies AudioDecoderConfig,
    samples: audio.map(({ offset, size, cts, duration, timescale }) => ({
      offset, size, timestamp: toMicroseconds(cts - audioOrigin, timescale) - videoOffset,
      duration: toMicroseconds(duration, timescale),
    })),
  };
}
