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

The first scheduled pass starts immediately. The scheduler runs one pass at a time and waits one minute after each pass, including failed passes and passes with zero eligible issues. Press **Ctrl+C** to stop scheduling and exit when the active worker exits. Each pass receives a unique `POD4_SCHEDULER_RUN_ID`. Terminal logs use the host's locale and time zone. Structured progress events store UTC timestamps.

Pass `-- OWNER/REPO` to either npm command to override `GH_REPO`. Append a JSON config path after the repository argument. The file accepts `ticketDirectory`, `maxIssues`, `riskTerms`, `storyLabels`, `bugLabels`, and `inactiveLabels`. Each supplied list replaces its default. [Worker implementation](../scripts/plan-issue-pass.mjs)

## Run Codex builds

Install Git, uv, and an authenticated Codex CLI alongside the GitHub CLI. Git needs read access to the target repository and its submodules. The target’s default branch must include the BMad runtime and `bmad-build-auto` skill so a fresh checkout can render the build workflow.

Set `CODEX_MODEL` in `.env` or your shell to select the Codex build model, for example `CODEX_MODEL=gpt-6.1-sol`. The launcher passes it as `--model` on every attempt. An unset or empty value uses the CLI default. The selected value appears in the process startup log and log header. Restart the scheduler after changing `.env`.

```sh
npm run build:issues
npm start
```

`build:issues` assesses tickets and attempts eligible builds once. `npm run schedule:builds` repeats that local build pass in the foreground. `npm start` also publishes eligible verified builds and lets the ticket policy enable auto-merge. All three commands accept `-- OWNER/REPO [CONFIG.json]`. For each eligible ticket, the worker prepares a checkout at the assessed commit, renders `bmad-build-auto`, then launches `codex exec` with workspace-write access. Codex follows the project preflight and verification instructions. Eligible High-risk tickets go through the separate plan approval workflow in publishing mode. Unknown and policy-excluded tickets stay in the reports for review.

The launcher passes an accepted Markdown ticket as standalone build intent. Files with native BMad `story`, `bug`, or `spike` frontmatter use BMad's ticket-tree lookup.

After Codex emits `turn.completed`, the launcher allows 15 seconds for process shutdown. If a structured final result is saved and the process stays open, the launcher stops that process tree and validates the result and checkout. The scheduler then waits for its next interval. A single `build:issues` pass exits after processing its issues.

The worker saves the checkout, Codex log, and result in `.pod4-builds/<owner>/<repo>/issue-<number>/`. On a later pass, an existing directory triggers completion verification. The latest result must be `built`, its plan must agree and acceptance tasks must be complete. A BMad follow-up review recommendation stays in the plan as handover context. The checkout must match the assessed baseline and preserve accepted requirements. The scheduler then reruns the configured npm `test`, `lint`, `typecheck`, `build`, and `test:e2e` scripts. A passing `test` script is required for reuse. Success reports `built` with `reused: true` and the verified checks.

Incomplete results or failing checks report `blocked` with a reason for recovery. Review the checkout before retrying. A new build still requires a BMad plan marked `built`, local changes, and an unchanged Git HEAD. Codex has up to 60 minutes per ticket. The launcher requests `on-request` with automatic review for eligible approval prompts. Organization policy still decides which settings and actions are allowed.

### Publish pull requests and enable auto-merge

For an accepted High-risk ticket eligible for scheduled planning, `npm start` runs BMad in read-only mode and pushes a plan-only commit to a separate branch. The scheduler posts the plan link on the Issue. A reviewer with repository write access reviews the plan and applies the `plan-approved` label. The scheduler account may also apply the label. The next pass verifies the label event against the current announcement and commit before implementation.

Create the `plan-approved` label in the target repository. Give the scheduler's GitHub credentials Issues write access for announcement comments and label removal. The target workflow caller must grant `issues: read` and reference the updated Foundation workflow. When the plan revision changes, the scheduler removes the old approval label and posts the new plan with a comparison link. Use Issue comments for requested changes and review discussion. The reviewer applies the label again after the new announcement.

Publication is enabled by default with `npm start`. For a single pass, pass `--publish` explicitly:

```sh
npm start -- OWNER/REPO
npm run build:issues -- --publish OWNER/REPO
```

Use a Git identity (`user.name` and `user.email`) and a `gh` login or personal access token in `GH_TOKEN` with repository Contents and Pull requests write access, in addition to the read permissions for issue assessment. Omit `OWNER/REPO` to use `GH_REPO`. Before publishing, the scheduler verifies that auto-merge and squash merging are enabled and `POD 4 / Ticket review policy` is required on the protected target branch. Follow the [ticket workflow setup](TICKETING.md#github-setup) to configure the policy caller and required checks.

The scheduler reruns configured npm checks even on fresh builds and requires the verified plan plus one changed Markdown handover under `docs/implementation-plan` with a `**Ticket:**` line for the accepted ticket. Set `planDirectory` in the optional JSON config to match a custom plan directory. The scheduler publishes a ready implementation PR for an eligible ticket from `pod4/issue-N` with `Closes #N`. The policy workflow enables squash auto-merge for the verified PR head. High-risk PRs must also pass the plan approval check. GitHub merges when required checks and reviews pass.

The PR description comes from `pull_request_template.md` in the assessed default branch commit. The scheduler checks `.github/`, the repository root, then `docs/`. It fills `Type`, `Issue`, `Changes`, `Verification`, and `Handover` from the verified build and keeps other template sections. If the repository has no template in those locations, it uses the same standard fields and sections.

Changed requirements, protected paths, submodule pointers, or a conflicting remote branch require manual review. If the branch was pushed before PR creation failed, the next pass can reuse it when the commit matches the verified build. The report records separate `publish_results` and the dashboard links to the PR. A later pass skips issues with an open PR. Use `--publish-drafts` to retain draft publication. An existing draft remains open for its author to mark ready.

With `--publish`, the scheduler checks eligible open issues for an implementation PR from the matching `pod4/issue-N` branch merged into the default branch of the same repository with `Closes #N`. It closes the issue as **Completed** before building again if GitHub has left it open. Grant the scheduler Issues write permission for this fallback. Issues reopened after the merge stay open for follow-up. `issue_completion_results` reports the outcome. Dry runs, local builds, and `--publish-drafts` do not update issue state.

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
node foundation/scripts/run-scheduler.mjs --interval-seconds 60 -- node foundation/scripts/plan-issue-pass.mjs OWNER/REPO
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

The worker assesses scheduled PRs separately and records the checked head SHA. Sensitive changed paths produce high risk. For other PRs, the report shows whether GitHub has enabled auto-merge. The [shared GitHub workflow](../.github/workflows/ticket-review-policy.yml) applies the ticket policy to `pod4/issue-N` branches and enables auto-merge for eligible ready Low and Medium PRs. A consumer pinned to a workflow revision that excludes scheduled branches must update its caller pin.

## Logs and verification

Progress, warnings, and failures go to stderr. Terminals that support color show color-coded levels. During a build, the scheduler shows Codex milestones such as shell commands, file edits, and failures as they happen. It logs elapsed time every 30 seconds while Codex is active. The full CLI output is saved in `codex.log` inside the issue's build directory.

The build prompt asks the agent to report preflight, planning, implementation, testing, review, and blockers. Completed agent messages appear live as `Agent` updates in the scheduler terminal. These messages describe progress. The scheduler verifies the final result from the plan and checkout when Codex exits.

Each Codex process has a log title containing the repository, issue number, BMad build, attempt number, and PID. The first JSON line of each process log records its title, PID, checkout path, start time, and timeout.

The summary shows the number of open issues, how many were assessed or skipped, and each skip reason appears in the logs and JSON report. The worker writes the JSON report to stdout. Use `npm run --silent dry-run > report.json` to capture it without npm's command banner.

### Workflow progress for a dashboard

Run `npm run dashboard` in the same checkout as the issue pass. Open `http://127.0.0.1:4173` to follow the latest run, filter Issues by status, and open an Issue's timeline. Run history shows up to 30 passes by GitHub Issue title and local start time. For runs with several issues, it shows the first build (or first assessed issue) and the number of other issues. For older logs, the dashboard uses titles from available runs or looks up the Issue with `gh`. If the title is unavailable it shows the issue number. The page checks for updates every five seconds and shows the expected next run while the scheduler is waiting. The dashboard server binds to loopback and reads the local event files.

Each issue pass writes an append-only stream to `.pod4-progress/<run-id>.jsonl` in the current checkout. Every line contains the schema `version`, event `type`, UTC timestamp `at`, `run_id`, `repository`, and `mode`. Events carry Issue and attempt numbers where applicable. A reader can load the file while the pass is running and wait for a newline before parsing the last record.

The launcher enables `POD4_PROGRESS` for recorded builds. To emit BMad phases, the target project's default branch must include the team `bmad-build-auto` override under `_bmad/custom/`. The worker accepts only standalone phase messages from Codex and records `build.phase` with `phase`, `state`, and `attempt`. Codex turn completion is an intermediate milestone. Use `build.finished` for the worker's final outcome and `run.finished` for the issue pass outcome. If a process is interrupted, its stream may end without a final event.

The progress stream contains event fields and excludes raw Codex messages and checkout paths. It is gitignored. If the stream cannot be written, the issue pass continues and logs a warning.

Run the focused tests after changes to scheduling, eligibility, or ticket policy.

```sh
node --test --test-isolation=none scripts/run-scheduler.test.mjs scripts/plan-issue-pass.test.mjs scripts/run-ticket-builds.test.mjs scripts/ticket-review-policy.test.mjs
```

The scheduler was smoke-tested on Windows. The live Foundation dry run verified GitHub reads and separate log and JSON streams. The focused tests cover eligible issues, human-review cases, and the reserved PR branch policy. A macOS smoke test is pending.
