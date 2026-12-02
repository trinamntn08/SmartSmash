import type { PresentationReviewMedia } from '../../../media/contracts';
import { detectCourt } from '../../court/detect-court';
import { packagedAppHost, preparePackagedPlayerAssets } from '../../players/player-assets';
import { trackPlayers } from '../../players/track-players';
import { analyzeActivePlay } from '../../rally/analyze-active-play';
import { automaticReplay, automaticReplayStages, createBadmintonRunner, type AutomaticReplayUpdate } from '../../../flow/badminton/automatic';
import { recordingSource } from './recording';

export type { AutomaticReplayUpdate } from '../../../flow/badminton/automatic';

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

  const definitions = automaticReplayStages({
    source, frames,
    detectCourt: (stageSignal) => detectCourt(media, stageSignal),
    trackPlayers: async (court, progress, stageSignal) =>
      trackPlayers(media, court, progress, stageSignal, await packagedAssets(stageSignal)),
    analyzeActivePlay: async (court, publish, stageSignal) =>
      analyzeActivePlay(media, court, publish, stageSignal, await packagedAssets(stageSignal)),
  }, send);
  const runner = createBadmintonRunner(new Map(definitions.map((node) => [node.id, node])), { source, frames },
    { preset: automaticReplay.id }, { concurrency: packagedApp ? 1 : 2, cacheResults: false });
  const cancel = () => { void runner.cancel(); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await runner.run(automaticReplay, () => {});
    if (result.phase === 'failed' && result.diagnostics?.length) {
      // The run stopped before its stages could report. A stage left cancelled never sent its own result or failure.
      const state = (id: string) => result.nodes.find((node) => node.id === id)?.status;
      if (state('court') === 'complete') {
        if (state('players') === 'cancelled') send({ kind: 'players-error' });
        if (state('active-play') === 'cancelled') send({ kind: 'active-play-error' });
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
