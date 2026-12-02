import type { FlowNode } from '../flow';
import { flowAlgorithmLabel, flowNodeLabel } from '../review/AnalysisFlowGraphEditor';

const tasks: Readonly<Record<string, string>> = {
  'recording.input': 'Open recording',
  'frames.plan': 'Sample frames',
  'court.fit': 'Fit court',
  'frames.prepare': 'Align frames',
  'player.detect': 'Detect players',
  'player.track': 'Track players',
  'net.detect': 'Detect net',
  'shuttle.detect': 'Detect shuttle',
  'shuttle.track': 'Track shuttle',
  'audio.transients': 'Detect audio transients',
  'contact.detect': 'Detect contacts',
  'contact.candidates': 'Find contact candidates',
  'rally.segment': 'Segment rallies',
  'rally.reference': 'Estimate active play',
  'replay.output': 'Render replay',
};

const algorithms: Readonly<Record<string, string>> = {
  'local-avc': 'Local H.264',
  'court-and-player-samples': 'Timed frame sampling',
  'active-court-lines': 'Court-line fitting',
  'court-offset-and-cuts': 'Court offsets and cut detection',
  'efficientdet-near-crop': 'EfficientDet Lite0 (near-side crop)',
  'efficientdet-full-frame': 'EfficientDet Lite0 (full frame)',
  'yolo11n-pose': 'YOLO11n Pose',
  'near-side-identity': 'Near-side identity matching',
  'court-guided-net': 'Post and tape detection',
  'projected-net': 'Court geometry projection',
  'bright-motion': 'Bright motion',
  'yolo11s-shuttle': 'YOLO11s shuttle',
  'observed-paths': 'Observed flight paths',
  'aac-transients': 'AAC transient detection',
  'player-and-audio-turns': 'Flight turns, players and audio',
  'yolo-pose': 'YOLO pose motion',
  'yolo-shuttle': 'YOLO shuttle flight',
  'yolo-pose-shuttle': 'YOLO pose + shuttle',
  'supported-shuttle-intervals': 'Shuttle flight intervals',
  'existing-visual-evidence': 'Visual active-play analysis',
  'near-side-overlays': 'Near-side overlays',
};

export function taskLabel(id: string) {
  return Object.hasOwn(tasks, id) ? tasks[id] : flowNodeLabel(id);
}

export function algorithmLabel(id: string) {
  return Object.hasOwn(algorithms, id) ? algorithms[id] : flowAlgorithmLabel(id);
}

export function stepLabel({ contract, algorithm }: Pick<FlowNode, 'contract' | 'algorithm'>) {
  return `${taskLabel(contract.id)} – ${algorithmLabel(algorithm.id)}`;
}
