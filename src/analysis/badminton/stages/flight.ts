import { defineNode, numberSettings } from '../define-node.js';
import { reconstructFlight, type FitSettings } from '../flight.js';
import type { FlowParameters } from '../ports.js';

const common = {
  cameraTolerancePx: { defaultValue: 12, min: 1, max: 40, label: 'Camera landmark tolerance (px)' },
  maxErrorPx: { defaultValue: 4, min: .1, max: 16, label: 'Maximum RMS error (px)' },
  minSpanMs: { defaultValue: 120, min: 80, max: 1000, label: 'Minimum observed span (ms)' },
};
const drag = numberSettings({
  ...common, terminalMps: { defaultValue: 6.7, min: 4, max: 12, label: 'Assumed terminal speed (m/s)' },
});

export const flightFit = defineNode.contract({
  id: 'flight.fit', version: 1, title: 'Reconstruct flight',
  inputs: {
    flight: { schema: 'shuttle-tracks@1' }, court: { schema: 'court-fit@1' },
    contacts: { schema: 'contact-events@1', optional: true },
  },
  output: { port: 'estimates', schema: 'flight-estimates@1' },
  algorithms: {
    planar: { version: 1, title: 'Straight vertical lane with drag', settings: drag },
    gravity: { version: 1, title: 'Free flight with gravity', settings: numberSettings(common) },
    drag: { version: 1, title: 'Free flight with gravity and drag', settings: drag },
    'net-plane': { version: 1, title: 'Net crossing with gravity and drag', settings: drag },
  },
});

function settings(model: FitSettings['model'], params: FlowParameters): FitSettings {
  return {
    model, cameraTolerancePx: Number(params.cameraTolerancePx), maxErrorPx: Number(params.maxErrorPx),
    minSpanMs: Number(params.minSpanMs), terminalMps: Number(params.terminalMps ?? 6.7),
  };
}

export function flightFitStage() {
  return flightFit.implement({
    planar: (input, params, context) => reconstructFlight(input, settings('planar', params), context),
    gravity: (input, params, context) => reconstructFlight(input, settings('gravity', params), context),
    drag: (input, params, context) => reconstructFlight(input, settings('drag', params), context),
    'net-plane': (input, params, context) => reconstructFlight(input, settings('net-plane', params), context),
  });
}
