import { createFile, MP4BoxBuffer, VisualSampleEntry } from 'mp4box';
import type { Movie, Sample } from 'mp4box';
import { orientSourceGeometry } from '../measurement/geometry';
import { indexFrames, sourceFrameId } from '../measurement/timing';
import type { BrowserFixtureManifest } from './contracts';
import { MAX_RECORDING_BYTES, readFixtureManifest } from './fixture-manifest';
import { MediaError } from './media-error';
import type { MediaMetadata } from './messages';

const MP4_SLICE_BYTES = 512 * 1024;
const MAX_SAMPLE_BYTES = 2 * 1024 * 1024;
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
    'Use the generated, unedited AVC MP4 fixture. This reviewer has no decoder route for this recording.');
}

function mismatchedSamples(): MediaError {
  return new MediaError('timing', 'media-sample-mismatch',
    'The timing manifest and original have different sample timing or geometry. Select the matching pair.');
}

async function inspectMovie(recording: File, signal: AbortSignal) {
  const file = createFile(false);
  let movie: Movie | undefined;
  file.onReady = (info) => { movie = info; };
  file.onError = () => { throw unsupportedContainer(); };
  for (let offset = 0; offset < recording.size && !movie; offset += MP4_SLICE_BYTES) {
    const end = Math.min(recording.size, offset + MP4_SLICE_BYTES);
    const bytes = await recording.slice(offset, end).arrayBuffer();
    signal.throwIfAborted();
    file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(bytes, offset), end === recording.size);
  }
  if (!movie || movie.isFragmented || movie.videoTracks.length !== 1) throw unsupportedContainer();
  return { file, track: movie.videoTracks[0] };
}

function toMicroseconds(ticks: number, timescale: number): number {
  const denominator = BigInt(timescale);
  return Number((BigInt(ticks) * 2_000_000n + denominator) / (2n * denominator));
}

function matchesSample(sample: Sample, expected: BrowserFixtureManifest['samples'][number], timescale: number): boolean {
  return sample.number === expected.ordinal && sample.cts === expected.ptsTicks
    && sample.dts === expected.dtsTicks && sample.duration === expected.durationTicks
    && sample.is_sync === expected.sync && sample.timescale === timescale
    && toMicroseconds(sample.cts, timescale) === expected.presentationUs;
}

export async function openAvcSource(recording: File, manifestFile: File, signal: AbortSignal): Promise<AvcSource> {
  const manifest = await readFixtureManifest(manifestFile);
  if (recording.size !== manifest.sourceByteLength || recording.size > MAX_RECORDING_BYTES) {
    throw new MediaError('timing', 'media-source-mismatch', 'Select the original MP4 that belongs to this timing manifest.');
  }
  signal.throwIfAborted();
  // Web Crypto digests one buffer. The fixture size limit bounds this transient allocation.
  const digest = await crypto.subtle.digest('SHA-256', await recording.arrayBuffer());
  signal.throwIfAborted();
  const sourceSha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (sourceSha256 !== manifest.captureMap.clip.sourceSha256.toLowerCase()) {
    throw new MediaError('timing', 'media-source-mismatch', 'Select the original MP4 that belongs to this timing manifest.');
  }

  const { file, track } = await inspectMovie(recording, signal);
  if (!/^avc1\.[\da-f]{6}$/i.test(track.codec)) throw unsupportedContainer();
  if (track.edits?.length) {
    throw new MediaError('timing', 'media-edit-unsupported',
      'This fixture route accepts only an unedited timeline. Select the generated original.');
  }
  if (track.id !== manifest.captureMap.clip.trackId || track.timescale !== manifest.timeBase.denominator
    || track.video?.width !== manifest.codedWidth || track.video?.height !== manifest.codedHeight) {
    throw mismatchedSamples();
  }

  const mp4Samples = file.getTrackSamplesInfo(track.id);
  if (mp4Samples.length !== manifest.samples.length || !mp4Samples[0]?.is_sync) throw mismatchedSamples();
  const entry = mp4Samples[0].description;
  if (!(entry instanceof VisualSampleEntry) || entry.type !== 'avc1' || !entry.avcC
    || mp4Samples.some((sample) => sample.description !== entry)) throw unsupportedContainer();
  const aspect = file.getBox('pasp');
  if (track.matrix.length !== 9 || !Array.from(track.matrix).every((value, index) => value === IDENTITY_DISPLAY_MATRIX[index])
    || track.track_width !== manifest.codedWidth || track.track_height !== manifest.codedHeight
    || entry.boxes?.some(({ type }) => type === 'clap')
    || (aspect && (aspect.hSpacing <= 0 || aspect.hSpacing !== aspect.vSpacing))) throw unsupportedContainer();

  if (mp4Samples.some((sample, ordinal) => !matchesSample(sample, manifest.samples[ordinal], track.timescale))) {
    throw mismatchedSamples();
  }
  if (mp4Samples.some(({ offset, size }) => !Number.isSafeInteger(offset) || offset < 0
    || !Number.isSafeInteger(size) || size <= 0 || size > MAX_SAMPLE_BYTES || offset + size > recording.size)) {
    throw unsupportedContainer();
  }

  const clip = { sourceSha256, trackId: track.id };
  const index = indexFrames(clip, manifest.timeBase, manifest.samples, manifest.captureMap);
  if (!index.ok || index.value.frames.some((frame) => frame.captureUs === null)) throw mismatchedSamples();
  const geometry = orientSourceGeometry({
    codedWidth: manifest.codedWidth, codedHeight: manifest.codedHeight, rotation: 0, mirror: false,
  });
  if (!geometry.ok) throw unsupportedContainer();

  const { start, hdr_size: headerSize, size } = entry.avcC;
  if (start === undefined || headerSize === undefined || size <= headerSize || size > 64 * 1024
    || start < 0 || start + size > recording.size) throw unsupportedContainer();
  const description = await recording.slice(start + headerSize, start + size).arrayBuffer();
  signal.throwIfAborted();

  return {
    metadata: {
      label: recording.name,
      byteLength: recording.size,
      codec: track.codec,
      framingId: `${sourceSha256}:${track.id}:${manifest.codedWidth}x${manifest.codedHeight}:identity`,
      geometry: geometry.value,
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
    config: {
      codec: track.codec,
      codedWidth: manifest.codedWidth,
      codedHeight: manifest.codedHeight,
      description,
    },
  };
}
