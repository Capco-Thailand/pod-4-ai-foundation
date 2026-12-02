import { styleText } from 'node:util';

const colors = { info: 'cyan', ok: 'green', warn: 'yellow', error: 'red' };
const timeFormatter = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });

export function logStep(level, scope, message) {
  const time = timeFormatter.format(new Date());
  const label = styleText(colors[level], level.toUpperCase().padEnd(5), { stream: process.stderr });
  console.error(`${time}  ${label}  ${scope} │ ${message}`);
}
