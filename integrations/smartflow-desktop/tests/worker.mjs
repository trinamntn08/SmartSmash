import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const { recording, contract, algorithm, params, inputs } = JSON.parse(Buffer.concat(chunks));
const reply = result => console.log(JSON.stringify(result));

if (contract.id === 'input' && algorithm.id === 'read') {
  if (params.mode === 'wait') {
    const decoder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)']);
    writeFileSync(recording + '.pid', String(decoder.pid));
    reply({ progress: 0.1 });
  } else if (params.mode === 'error') {
    reply({ status: 'execution-error', reason: 'Failed to read frame.' });
  } else if (params.mode === 'late') {
    reply({ status: 'ok', value: { recording, value: 7 } });
    reply({ preview: 8 });
  } else if (params.mode === 'bad-event') {
    reply({ unexpected: true });
  } else if (params.mode === 'bad-exit') {
    reply({ status: 'execution-error', reason: 'Decoder exited.' });
    process.exitCode = 3;
  } else if (params.mode === 'ok-bad-exit') {
    reply({ status: 'ok', value: { recording, value: 7 } });
    process.exitCode = 3;
  } else if (params.mode === 'empty') {
    reply({ status: 'insufficient-evidence', reason: 'No visible line.' });
  } else {
    reply({ status: 'ok', value: { recording, value: 7 } });
  }
} else if (contract.id === 'scale' && algorithm.id === 'multiply') {
  reply({ status: 'ok', value: inputs.sample ? inputs.sample.value * params.factor : 'absent' });
} else throw new Error('Unregistered step');
