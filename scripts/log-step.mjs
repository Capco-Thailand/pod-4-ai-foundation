import { styleText } from 'node:util';

const colors = { info: 'cyan', ok: 'green', warn: 'yellow', error: 'red' };

export function logStep(level, scope, message) {
  const time = `${new Date().toISOString().slice(11, 19)}Z`;
  const label = styleText(colors[level], level.toUpperCase().padEnd(5), { stream: process.stderr });
  console.error(`${time}  ${label}  ${scope} │ ${message}`);
}
