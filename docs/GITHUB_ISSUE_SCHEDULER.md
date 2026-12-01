# GitHub issue scheduler

POD 4 AI Foundation provides a foreground Node.js scheduler with Codex builds and a read-only GitHub issue pass. The issue pass reports ticket eligibility and pull requests that need review. Builds leave changes in local checkouts for review.

## Run from the Foundation checkout

1. Use Node.js 24 and the GitHub CLI. The checkout records the development Node version in [.node-version](../.node-version). The scripts have zero npm dependencies.
2. Create `.env` from [.env.example](../.env.example) and set `GH_REPO` to `OWNER/REPO`. Use `gh auth login` or set a `GH_TOKEN` with read access to the repository, issues, and pull requests. Git ignores `.env`.
3. Run one dry run or repeat the read-only pass in the foreground.

   ```sh
   npm run dry-run
   npm run schedule:dry-run
   ```

The first scheduled pass starts immediately. The scheduler runs one pass at a time and waits 30 minutes after each pass, including failed passes and passes with zero eligible issues. Press **Ctrl+C** to stop scheduling and exit when the active worker exits. Each pass receives a unique `POD4_SCHEDULER_RUN_ID`.

Pass `-- OWNER/REPO` to either npm command to override `GH_REPO`. Append a JSON config path after the repository argument. The file accepts `ticketDirectory`, `maxIssues`, `riskTerms`, `storyLabels`, `bugLabels`, and `inactiveLabels`. Each supplied list replaces its default. [Worker implementation](../scripts/plan-issue-pass.mjs)

## Run Codex builds

Install Git, uv, and an authenticated Codex CLI alongside the GitHub CLI. Git needs read access to the target repository and its submodules. The target’s default branch must include the BMad runtime and `bmad-build-auto` skill so a fresh checkout can render the build workflow.

Set `CODEX_MODEL` in `.env` or your shell to select the Codex build model, for example `CODEX_MODEL=gpt-6.1-sol`. The launcher passes it as `--model` on every attempt. An unset or empty value uses the CLI default. The selected value appears in the process startup log and log header. Restart the scheduler after changing `.env`.

```sh
npm run build:issues
npm start
```

`build:issues` assesses tickets and attempts eligible builds once. `npm start` repeats that pass in the foreground. `npm run schedule:builds` is an alias for the same scheduled build mode. All three commands accept `-- OWNER/REPO [CONFIG.json]`. For each eligible ticket, the worker prepares a checkout at the assessed commit, renders `bmad-build-auto`, then launches `codex exec` with workspace-write access. Codex follows the project preflight and verification instructions. High-risk and unknown tickets stay in the reports for review.

The launcher passes an accepted Markdown ticket as standalone build intent. Files with native BMad `story`, `bug`, or `spike` frontmatter use BMad's ticket-tree lookup.

After Codex emits `turn.completed`, the launcher allows 15 seconds for process shutdown. If a structured final result is saved and the process stays open, the launcher stops that process tree and validates the result and checkout. The scheduler then waits for its next interval. A single `build:issues` pass exits after processing its issues.

The worker saves the checkout, Codex log, and result in `.pod4-builds/<owner>/<repo>/issue-<number>/`. On a later pass, an existing directory triggers completion verification. The latest result must be `built`, its plan must agree, acceptance tasks must be complete, and follow-up review must be resolved. The checkout must match the assessed baseline and preserve accepted requirements. The scheduler then reruns the configured npm `test`, `lint`, `typecheck`, `build`, and `test:e2e` scripts. A passing `test` script is required for reuse. Success reports `built` with `reused: true` and the verified checks.

Incomplete results or failing checks report `blocked` with a reason for recovery. Review the checkout before retrying. A new build still requires a BMad plan marked `built`, local changes, and an unchanged Git HEAD. Codex has up to 60 minutes per ticket. The launcher requests `on-request` with automatic review for eligible approval prompts. Organization policy still decides which settings and actions are allowed. GitHub updates, PR publishing, and automatic merging remain separate from the build mode.

### Retry and timeout limits

Builds default to three Codex process attempts, including the initial attempt, and 60 minutes of Codex execution shared across attempts for one issue. Process failures retry using the same checkout. A completed `blocked` result stops for review. The execution timer terminates the Codex process tree and records `timed-out`. Repository preparation and workflow rendering retain their separate command timeouts.

Set the limits in the JSON configuration passed after `OWNER/REPO`.

```json
{
  "build": {
    "maxAttempts": 3,
    "timeoutMinutes": 60
  }
}
```

`maxAttempts` accepts 1–10 and `timeoutMinutes` accepts 1–1440. Attempt one uses `codex.log` and `codex-result.json`. Later attempts use names such as `codex-attempt-2.log` and `codex-result-attempt-2.json` to preserve earlier evidence. These limits bound process retries and elapsed execution time. BMad's repair steps run within that time budget.

## Run from a consuming project

Initialize the Foundation submodule and run from the consumer repository root. Use `--interval-seconds` on the generic scheduler to change the delay between passes.

```sh
node foundation/scripts/plan-issue-pass.mjs OWNER/REPO
node foundation/scripts/run-scheduler.mjs --interval-seconds 1800 -- node foundation/scripts/plan-issue-pass.mjs OWNER/REPO
```

For unattended BMad configuration, install the BMad runtime and `bmad-build-auto` in the consuming project, then run `node foundation/scripts/setup-bmad.mjs --unattended`. The installer copies the [team override](../bmad/custom/bmad-build-auto.toml) into `_bmad/custom/`. The override keeps ticket and verification requirements in the build context. Publishing and merge decisions belong to the orchestration workflow.

## Issue and pull request decisions

The worker checks open PRs against the default branch before issuing eligibility decisions. It skips issues already linked by an open PR's closing reference or by a same-repository `pod4/issue-N` branch. It also skips issues with an inactive label or a **Status** other than `Not Started` under **Progress & Handover**. An open issue without a recorded handover status can still be assessed against its accepted ticket.

Put `**Ticket:** docs/tickets/<file>.md` on its own line in the issue, or use a `**Repository ticket:**` Markdown link labeled with the ticket path. Link the accepted ticket back to the issue. The worker reads the ticket at the default-branch commit captured at the start of the pass.

| Issue type | Default GitHub labels | Accepted Markdown ticket field |
| --- | --- | --- |
| Story | `story`, `type:story` | `Risk` |
| Bug | `bug`, `type:bug` | `Severity` |

Low or medium classifications from the accepted ticket are eligible unless a high-risk rule applies. Missing, conflicting, or high classifications require human review, as does critical bug severity. Use the project’s configured labels to identify issue type. The dry run routes unsupported issue types, including subtasks, to human review. The shared workflow uses the parent ticket’s classification for subtasks. [Shared ticket workflow](TICKETING.md)

The worker assesses scheduled PRs separately and records the checked head SHA. Sensitive changed paths produce high risk. Other PRs remain unknown pending contextual assessment and validation. The [shared GitHub workflow](../.github/workflows/ticket-review-policy.yml) still checks the ticket and approvals for `pod4/issue-N` branches and leaves the auto-merge decision for those branches to a future orchestration step.

## Logs and verification

Progress, warnings, and failures go to stderr. Terminals that support color show color-coded levels. During a build, the scheduler shows Codex milestones such as shell commands, file edits, and failures as they happen. It logs elapsed time every 30 seconds while Codex is active. The full CLI output is saved in `codex.log` inside the issue's build directory.

The build prompt asks the agent to report preflight, planning, implementation, testing, review, and blockers. Completed agent messages appear live as `Agent` updates in the scheduler terminal. These messages describe progress. The scheduler verifies the final result from the plan and checkout when Codex exits.

Each Codex process has a log title containing the repository, issue number, BMad build, attempt number, and PID. The first JSON line of each process log records its title, PID, checkout path, start time, and timeout.

The summary shows the number of open issues, how many were assessed or skipped, and each skip reason appears in the logs and JSON report. The worker writes the JSON report to stdout. Use `npm run --silent dry-run > report.json` to capture it without npm's command banner.

Run the focused tests after changes to scheduling, eligibility, or ticket policy.

```sh
node --test --test-isolation=none scripts/run-scheduler.test.mjs scripts/plan-issue-pass.test.mjs scripts/run-ticket-builds.test.mjs scripts/ticket-review-policy.test.mjs
```

The scheduler was smoke-tested on Windows. The live Foundation dry run verified GitHub reads and separate log and JSON streams. The focused tests cover eligible issues, human-review cases, and the reserved PR branch policy. A macOS smoke test is pending.
