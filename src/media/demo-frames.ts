import type { Outcome } from '../measurement/contracts';
import { orientSourceGeometry } from '../measurement/geometry';
import { indexFrames } from '../measurement/timing';
import type { ReviewMedia } from './contracts';
import { readFixtureManifest } from './fixture-manifest';
import { aborted, failureIssue, MediaError } from './media-error';

interface FrameManifest {
  readonly schemaVersion: 1;
  readonly sourceSha256: string;
  readonly frameSha256: readonly string[];
}

async function sha256(blob: Blob): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function fetchAsset(url: URL, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) {
    throw new MediaError('decoder', 'demo-frame-asset-missing', 'A bundled demo asset is missing. Reopen the demo or reinstall the preview.');
  }
  return response;
}

export async function openBundledFrameMedia(
  recording: File,
  timing: File,
  demoBase: URL,
  signal?: AbortSignal,
): Promise<Outcome<ReviewMedia>> {
  try {
    const manifest = await readFixtureManifest(timing);
    const linked: Partial<FrameManifest> | null = await (
      await fetchAsset(new URL('synthetic-smashes.frames.json', demoBase), signal)
    ).json();
    const sourceSha256 = await sha256(recording);
    const hashes = linked?.frameSha256;
    if (linked?.schemaVersion !== 1 || linked.sourceSha256 !== sourceSha256
      || sourceSha256 !== manifest.captureMap.clip.sourceSha256.toLowerCase()
      || recording.size !== manifest.sourceByteLength || !Array.isArray(hashes)
      || hashes.length !== manifest.samples.length
      || !hashes.every((hash) => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))) {
      throw new MediaError('timing', 'demo-frame-source-mismatch', 'The demo frames and timeline do not match the bundled recording.');
    }
    const index = indexFrames(manifest.captureMap.clip, manifest.timeBase, manifest.samples, manifest.captureMap);
    if (!index.ok) return index;
    const geometry = orientSourceGeometry({
      codedWidth: manifest.codedWidth, codedHeight: manifest.codedHeight, rotation: 0, mirror: false,
    });
    if (!geometry.ok) return geometry;
    signal?.throwIfAborted();

    const lifetime = new AbortController();
    return {
      ok: true,
      value: {
        timeline: 'capture',
        label: recording.name,
        byteLength: recording.size,
        framingId: `${sourceSha256}:${index.value.clip.trackId}:${geometry.value.width}x${geometry.value.height}:identity`,
        codec: 'AVC source · lossless frame images',
        geometry: geometry.value,
        index: index.value,
        async readFrame(frameId, requestSignal) {
          if (lifetime.signal.aborted || requestSignal?.aborted) throw aborted();
          const frame = index.value.frames.find(({ id }) => id === frameId);
          if (!frame) throw new Error('Select a frame from the current demo recording.');

          const request = new AbortController();
          const stop = () => request.abort(aborted());
          lifetime.signal.addEventListener('abort', stop, { once: true });
          requestSignal?.addEventListener('abort', stop, { once: true });
          try {
            const name = `frames/frame-${String(frame.ordinal + 1).padStart(4, '0')}.png`;
            const response = await fetchAsset(new URL(name, demoBase), request.signal);
            const blob = await response.blob();
            if (await sha256(blob) !== hashes[frame.ordinal]) throw new Error('This demo image failed its source frame check.');
            request.signal.throwIfAborted();
            const bitmap = await createImageBitmap(blob);
            if (request.signal.aborted) {
              bitmap.close();
              throw aborted();
            }
            if (bitmap.width !== geometry.value.width || bitmap.height !== geometry.value.height) {
              bitmap.close();
              throw new Error('This demo image has unexpected dimensions.');
            }
            return bitmap;
          } finally {
            lifetime.signal.removeEventListener('abort', stop);
            requestSignal?.removeEventListener('abort', stop);
          }
        },
        dispose() { lifetime.abort(aborted()); },
      },
    };
  } catch (error) {
    if (signal?.aborted) throw aborted();
    return { ok: false, issue: failureIssue(error) };
  }
}
