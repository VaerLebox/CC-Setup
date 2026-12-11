import { launch, stopOnSignals } from './app.js';

const { exitCode, dashboard } = await launch(
  process.env,
  (message) => process.stdout.write(`${message}\n`),
  (message) => process.stderr.write(`${message}\n`),
);
process.exitCode = exitCode;
if (dashboard) stopOnSignals(dashboard, process);
