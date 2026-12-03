import { flowBuild } from 'virtual:smartsmash-flow-build';
import type { PresentationReviewMedia } from '../../../media/contracts';
import { defaultPlayerIdentityTuning } from '../../players/player-identity';
import { maxGroundGapUs } from '../../players/player-movement';
import { analysisFlowCatalog, createBadmintonRunner, createStageRegistry, validateAnalysisFlow } from '../../badminton';
import { openBrowserStageHost } from './services';

export { analysisFlowCatalog, validateAnalysisFlow };

export function createAnalysisFlow(media: PresentationReviewMedia, { inspection = false } = {}) {
  const host = openBrowserStageHost(media);
  const registry = createStageRegistry(() => host, {
    progressivePlayers: Boolean(host.detectPlayersStream), progressiveTracking: Boolean(host.openPlayerTracker),
  });
  const { source, frames } = host;
  const { packages, ...build } = flowBuild;
  const runner = createBadmintonRunner(registry, { source, frames }, {
    qualification: 'development', runtime: 'browser-webcodecs', browser: navigator.userAgent,
    ...build, build: 'smartsmash-badminton-flow-v1',
    decoder: `mp4box-${packages.decoder}`, detectorRuntime: `mediapipe-tasks-vision-${packages.detectorRuntime}`,
    playerModel: 'efficientdet_lite0_int8.tflite',
    playerModelSha256: '0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb',
    tracker: { matcher: defaultPlayerIdentityTuning, maxGroundGapUs },
  }, { inspection, streaming: true });
  return {
    run: runner.run, cancel: runner.cancel,
    catalog: analysisFlowCatalog,
    validate: validateAnalysisFlow,
    dispose() {
      runner.dispose();
      host.dispose();
    },
  };
}
