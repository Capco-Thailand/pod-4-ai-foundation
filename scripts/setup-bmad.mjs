import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

const callerPath = '.github/workflows/pod4-ticket-policy.yml';

function ticketPolicyCaller() {
  const git = (...args) => execFileSync('git', ['-C', 'foundation', ...args], { encoding: 'utf8' }).trim();
  if (git('rev-parse', '--show-prefix')) throw new Error('Initialize the Foundation Git submodule first.');
  const revision = git('rev-parse', '--verify', 'HEAD');
  const template = readFileSync('foundation/bmad/project-workflows/pod4-ticket-policy.yml', 'utf8');
  return template.replace('FOUNDATION_COMMIT', revision);
}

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

  const caller = ticketPolicyCaller();
  for (const [source, destination] of [...overrides, ...projectGuides]) {
    if (existsSync(destination)) {
      console.log(`Kept ${destination}`);
      continue;
    }

    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination, constants.COPYFILE_EXCL);
    console.log(`Created ${destination}`);
  }

  if (!existsSync(callerPath)) {
    mkdirSync(dirname(callerPath), { recursive: true });
    writeFileSync(callerPath, caller, { flag: 'wx' });
    console.log(`Created ${callerPath}`);
  } else if (readFileSync(callerPath, 'utf8').replaceAll('\r\n', '\n') !== caller.replaceAll('\r\n', '\n')) {
    console.warn(`Kept ${callerPath}. Review its configuration and update the uses commit if upgrading Foundation.`);
  } else {
    console.log(`Kept ${callerPath}`);
  }

  console.log('Before publishing tickets, complete the GitHub setup in foundation/docs/TICKETING.md#github-setup.');
  return 0;
}

try {
  process.exitCode = setup();
} catch (error) {
  console.error(`BMad setup stopped: ${error.message}`);
  process.exitCode = 1;
}
