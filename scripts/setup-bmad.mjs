import { constants, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const overrides = [
  ['foundation/bmad/custom/bmad-ux.toml', '_bmad/custom/bmad-ux.toml'],
  ['foundation/bmad/custom/bmad-agent-po.toml', '_bmad/custom/bmad-agent-po.toml'],
  ['foundation/bmad/custom/bmad-build.toml', '_bmad/custom/bmad-build.toml'],
];

const projectGuides = [
  ['foundation/bmad/project-docs/TESTING_STANDARD.md', 'docs/TESTING_STANDARD.md'],
  ['foundation/bmad/project-docs/TICKETING.md', 'docs/TICKETING.md'],
  ['foundation/bmad/project-docs/UX_THEME_FOUNDATION.md', 'docs/UX_THEME_FOUNDATION.md'],
];

function setup() {
  if (resolve('foundation/scripts/setup-bmad.mjs') !== fileURLToPath(import.meta.url)) {
    console.error('Run node foundation/scripts/setup-bmad.mjs from the project root.');
    return 1;
  }

  const conflicts = overrides.filter(
    ([source, destination]) => existsSync(destination)
      && !readFileSync(destination).equals(readFileSync(source)),
  );
  if (conflicts.length > 0) {
    console.error('Reconcile the existing BMad overrides before rerunning setup:');
    for (const [source, destination] of conflicts) {
      console.error(`  git diff --no-index -- ${destination} ${source}`);
    }
    return 1;
  }

  for (const [source, destination] of [...overrides, ...projectGuides]) {
    if (existsSync(destination)) {
      console.log(`Kept ${destination}`);
      continue;
    }

    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination, constants.COPYFILE_EXCL);
    console.log(`Created ${destination}`);
  }

  return 0;
}

try {
  process.exitCode = setup();
} catch (error) {
  console.error(`BMad setup stopped: ${error.message}`);
  process.exitCode = 1;
}
