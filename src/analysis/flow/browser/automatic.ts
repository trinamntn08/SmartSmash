import type { PresentationReviewMedia } from '../../../media/contracts';
import { packagedAppHost, preparePackagedPlayerAssets } from '../../players/player-assets';
import { automaticReplay } from '../automatic-preset';
import { createFlowRunner } from '../run-flow';
import { automaticReplayStages, type AutomaticReplayUpdate } from '../stages/automatic-replay';
import { recordingSource } from './recording';

export type { AutomaticReplayUpdate } from '../stages/automatic-replay';

/** Execute the trusted preset while forwarding the established replay worker results directly. */
export async function startAutomaticReplay(
  media: PresentationReviewMedia, publish: (update: AutomaticReplayUpdate) => void, signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  const packagedApp = typeof location !== 'undefined' && location.hostname === packagedAppHost;
  let packaged: ReturnType<typeof preparePackagedPlayerAssets> | undefined;
  function packagedAssets(stageSignal: AbortSignal) {
    if (!packagedApp) return undefined;
    return (packaged ??= preparePackagedPlayerAssets(stageSignal)).then(({ assets }) => assets);
  }
  const { frames } = media.index;
  const source = recordingSource(media);
  let closed = false;

  function send(update: AutomaticReplayUpdate, stageSignal = signal) {
    if (!closed && !signal.aborted && !stageSignal.aborted) publish(update);
  }

  const definitions = automaticReplayStages(media, source, send, packagedAssets);
  const runner = createFlowRunner(new Map(definitions.map((node) => [node.id, node])), { source, frames },
    { preset: automaticReplay.id }, { concurrency: packagedApp ? 1 : 2, cacheResults: false });
  const cancel = () => runner.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await runner.run(automaticReplay, () => {});
    if (result.phase === 'failed' && result.diagnostics?.length) {
      const state = (id: string) => result.nodes.find((node) => node.id === id)?.status;
      if (state('court') === 'complete') {
        if (state('players') === 'waiting' || state('players') === 'running') send({ kind: 'players-error' });
        if (state('active-play') === 'waiting' || state('active-play') === 'running') send({ kind: 'active-play-error' });
      } else if (state('court') !== 'unavailable' && state('court') !== 'failed') {
        send({ kind: 'court-error' });
      }
    }
  } finally {
    closed = true;
    signal.removeEventListener('abort', cancel);
    runner.dispose();
    const assets = await packaged?.catch(() => undefined);
    assets?.dispose();
  }
}
