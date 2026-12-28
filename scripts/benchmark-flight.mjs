import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { benchmarkFlightRankings } from './flight-ranking.ts';

const { values } = parseArgs({ options: {
  pairs: { type: 'string' }, synthetic: { type: 'boolean' }, inventory: { type: 'string' },
} });
if (Object.values(values).filter(Boolean).length !== 1) {
  throw Error('Use exactly one of --synthetic, --inventory directory, --pairs paired-speed.json.');
}
const report = values.pairs ? benchmarkFlightRankings(JSON.parse((await readFile(values.pairs, 'utf8')).replace(/^\uFEFF/, '')))
  : values.inventory ? await inventory(values.inventory) : await simulation();
console.log(JSON.stringify(report, null, 2));

// Restricted to original recordings. This command never treats an observed playback clock as sensor timing.
async function inventory(directory) {
  const rows = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.mp4$/i.test(entry.name)) continue;
    const file = resolve(directory, entry.name);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=id,codec_name,width,height,avg_frame_rate,nb_frames,duration', '-of', 'json', file],
    { timeout: 60000, windowsHide: true }));
    rows.push({ sourceSha256: hash.digest('hex'), video: probe.streams?.[0] ?? null, eligible: false,
      reason: 'MP4 alone supplies neither an independent hardware clock nor paired same-shot references.' });
  }
  return { source: 'original files only', eligibleForPairedValidation: 0, reviewed: rows.length, rows };
}

// Independent projection and midpoint reference, intentionally different from the RK4 solver.
// The simulator knows its own launch state. The candidate receives image points and timestamps only.
function projectTrial({ side, vx0 = 0, vy0, vz0, terminal = 6.7, noise = 0, span = .54, fps = 120, pitch = .24 }) {
  const focal = 1160;
  const pixel = (x, y, z) => {
    const right = side ? y - 6.7 : x - 3.05;
    const ahead = side ? 14 - x : y + 7;
    const scale = focal / (Math.cos(pitch) * ahead + Math.sin(pitch) * (4 - z));
    return { x: 960 + scale * right, y: 540 + scale * (Math.cos(pitch) * (4 - z) - Math.sin(pitch) * ahead) };
  };
  const court = { status: 'detected', lines: [],
    corners: [pixel(0,0,0), pixel(6.1,0,0), pixel(6.1,13.4,0), pixel(0,13.4,0)],
    net: [pixel(0,6.7,0), pixel(0,6.7,1.55), pixel(6.1,6.7,1.55), pixel(6.1,6.7,0)] };
  const flight = [];
  const step = 1 / 24000;
  let x = 2.4, y = 1.1, z = 3, vx = vx0, vy = vy0, vz = vz0, clearanceM = null;
  for (let i = 0; i * step <= span && z >= 0; ++i) {
    if (i % (24000 / fps) === 0) {
      const p = pixel(x,y,z);
      flight.push({ frameId: 'obs' + i, segment: 1, timeUs: Math.round(i * step * 1e6), cutBefore: false,
        offset: { x: 0, y: 0 }, point: { x: p.x + noise * Math.sin(i), y: p.y + noise * Math.cos(i * 3) } });
    }
    const a = 9.81 * Math.hypot(vx, vy, vz) / terminal**2;
    const dx = -a * vx * step, dy = -a * vy * step, dz = -(a * vz + 9.81) * step;
    x += step * (vx + dx/2);
    y += step * (vy + dy/2);
    z += step * (vz + dz/2);
    vx += dx;
    vy += dy;
    vz += dz;
    if (clearanceM === null && y >= 6.7) clearanceM = z - 1.524 - .026 * (2 * x / 6.1 - 1)**2;
  }
  return { court, flight, clearanceM, initialKmh: Math.hypot(vx0, vy0, vz0) * 3.6,
    angleDeg: Math.atan2(-vz0, Math.hypot(vx0, vy0)) * 180 / Math.PI };
}

function stats(numbers) {
  if (!numbers.length) return null;
  const sorted = numbers.map(Math.abs).sort((a,b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return { count: numbers.length, bias: numbers.reduce((a,b) => a + b, 0) / numbers.length,
    medianAbsolute: (sorted[mid] + sorted[Math.floor((sorted.length-1) / 2)]) / 2,
    p90Absolute: sorted[Math.ceil(sorted.length * .9) - 1] };
}

async function simulation() {
  const src = new URL('../src/', import.meta.url);
  registerHooks({ resolve(specifier, context, next) {
    return next(context.parentURL?.startsWith(src.href) && specifier.startsWith('.') && specifier.endsWith('.js')
      ? specifier.slice(0,-3) + '.ts' : specifier, context);
  } });
  const { flightFitStage } = await import('../src/analysis/badminton/stages/flight.ts');
  const conditions = [
    { name: 'straight', vy0: 36, vz0: -4.7 },
    { name: 'fast', vy0: 55, vz0: -7.5, fps: 240 },
    { name: 'cross-court', vx0: 8, vy0: 36, vz0: -4, fps: 60 },
    { name: 'pixel-noise', vy0: 40, vz0: -5, noise: .4 },
    { name: 'different-drag', vy0: 38, vz0: -4, terminal: 7.1, noise: .15, pitch: .31 },
    { name: 'same-side', vy0: 8, vz0: 0, fps: 30 },
    { name: 'net-hit', vy0: 36, vz0: -12, span: .32 },
    { name: 'truncated', vy0: 35, vz0: -3, span: .08 },
  ];
  const trials = conditions.flatMap(c => [false, true].map(side => ({
    ...projectTrial({ ...c, side }), name: (side ? 'side-' : 'rear-') + c.name,
  })));
  const models = {};
  for (const [model, algorithm] of flightFitStage().algorithms) {
    const rows = [];
    const start = performance.now();
    const settings = algorithm.settings({});
    for (const { name, angleDeg, initialKmh, clearanceM, court, flight } of trials) {
      const frames = flight.map(row => ({ id: row.frameId, presentationUs: row.timeUs }));
      const output = await algorithm.run({ court, flight }, settings, {
        source: { width: 1920, height: 1080 }, frames, signal: new AbortController().signal, onProgress() {},
      });
      const result = output.status === 'ok' ? output.value.flights[0] : null;
      const reason = result ? result.reason : output.reason;
      rows.push({ name, reason, supportedCrossing: clearanceM !== null && clearanceM > 0, ...(!reason && {
        initialSpeedErrorPercent: 100 * (result.samples[0].speedKmh / initialKmh - 1),
        angleErrorDeg: result.angleDeg - angleDeg,
        clearanceErrorM: result.clearanceM !== null && clearanceM !== null ? result.clearanceM - clearanceM : null,
        residualPx: result.residualPx,
      }) });
    }
    const fits = rows.filter(r => !r.reason);
    models[model] = {
      settings, attempts: trials.length, fitted: fits.length, rejected: trials.length - fits.length,
      elapsedMs: Math.round(performance.now() - start),
      unsupportedCrossingsAccepted: model === 'net-plane' ? fits.filter(r => !r.supportedCrossing).length : null,
      initialSpeedErrorPercent: stats(fits.map(r => r.initialSpeedErrorPercent)), angleErrorDeg: stats(fits.map(r => r.angleErrorDeg)),
      clearanceErrorM: stats(fits.flatMap(r => r.clearanceErrorM === null ? [] : [r.clearanceErrorM])), rows,
    };
  }
  const shared = models.drag.rows.flatMap((row, i) => {
    const net = models['net-plane'].rows[i];
    return row.reason || net.reason ? [] : [{ drag: row.initialSpeedErrorPercent, netPlane: net.initialSpeedErrorPercent }];
  });
  return {
    source: 'synthetic', timeBasis: 'simulated real time', metric: 'speed at first observation', models,
    sharedDragAndNet: { count: shared.length, drag: stats(shared.map(r => r.drag)), netPlane: stats(shared.map(r => r.netPlane)) },
  };
}
