# POD 4 AI Foundation

Shared engineering, UX, testing, and ticket standards for POD 4 projects. Each project pins the foundation version through a Git submodule.

## Project kickoff

Follow the [shared kickoff guide](docs/PROJECT_KICKOFF.md) when starting work. Copy its `AGENTS.md` entries into the consuming project.

## Add to a project

Run from the consumer repository root:

```sh
git submodule add https://github.com/Capco-Thailand/pod-4-ai-foundation.git foundation
```

Commit `.gitmodules` and the `foundation` Git link together. On an existing clone, use `git submodule update --init --recursive`. Developers and CI need read access to this private repository.

Use the project root `AGENTS.md` to name the files readers must open by task. Keep project commands, fixtures, labels, exceptions, and the configured theme with the consuming project.

- Engineering work follows the [shared engineering guardrails](docs/ENGINEERING_GUARDRAILS.md).
- Tests use the local test guide and [shared testing standard](docs/TESTING_STANDARD.md).
- Tickets use the local ticket guide, [shared workflow](docs/TICKETING.md), and [ticket template](docs/TICKET_TEMPLATE.md).
- UX uses the local theme and the [shared design standard](docs/DESIGN_STANDARD.md) and [visual and UX constraints](docs/VISUAL_UX_CONSTRAINTS.md). Use the [theme template](docs/UX_THEME_FOUNDATION.md) to set up the local theme.

## Update a project

Fetch and check out a reviewed commit, then commit the new Git link in the consumer repository.

```sh
git -C foundation fetch origin
git -C foundation checkout --detach COMMIT_SHA
git add foundation
```

## Feature delivery skill

Use [pod4-deliver-feature](skills/pod4-deliver-feature/SKILL.md) for projects that follow the shared ticket workflow and have `bmad-build` installed. Keep a local skill entry at `.agents/skills/pod4-deliver-feature/SKILL.md` with the same name and a short instruction to open `foundation/skills/pod4-deliver-feature/SKILL.md`. Link that entry from the project root `AGENTS.md` and any existing feature-delivery command. The local entry stays discoverable from a fresh clone and reads the workflow at the pinned submodule commit.

Use the project's ticket guide to supply preflight and build commands, branch names, evidence requirements, and GitHub settings.

## Set up BMad UX, Product Owner, and Build

From the project root, initialize the submodule and run the setup script. Install the upstream BMad UX, Product Owner, and Build skills in the project using BMad's normal setup so its runtime can load the overrides.

```sh
git submodule update --init --recursive
node foundation/scripts/setup-bmad.mjs
```

The script installs the three team overrides in `_bmad/custom/` and creates `docs/TICKETING.md`, `docs/UX_THEME_FOUNDATION.md`, and `docs/TESTING_STANDARD.md` if absent. It also installs a GitHub Actions caller pinned to the Foundation commit. Fill in the project guides and commit the project files with the pinned submodule reference.

To configure merge settings during setup, run `node foundation/scripts/setup-bmad.mjs --configure-github OWNER/REPO` with an authenticated GitHub CLI session that can update the project repository. Follow the [GitHub ticket policy setup](docs/TICKETING.md#github-setup) for workflow access and required checks before publishing tickets.

Setup keeps existing project guides and identical overrides. If an override differs, it prints a comparison command for each conflict and exits before writing any files. Review those differences before adopting the shared override. Keep project-specific instructions in the project guides or follow the upstream customization mechanism for additional rules.

## GitHub issue scheduler

Run a single GitHub dry run or start the foreground scheduler from the Foundation checkout or a consuming project. [GitHub issue scheduler guide](docs/GITHUB_ISSUE_SCHEDULER.md)

Run `npm start` to continuously assess tickets, build eligible work in Codex, and publish verified builds. Use `npm run schedule:builds` for continuous local builds, `npm run build:issues` for one local build pass, or `npm run schedule:dry-run` for continuous assessment only. Local build output is stored under `.pod4-builds/`.

### GitHub issue types and risk

Use the project's story or bug label. The scheduler reads the classification from the accepted Markdown ticket on the default branch.

| Issue type | Default labels | Markdown ticket field |
| --- | --- | --- |
| Story | `story` or `type:story` | `Risk` |
| Bug | `bug` or `type:bug` | `Severity` |

- Set **Status** to `Not Started` under **Progress & Handover**. The scheduler skips issues whose handover shows `In Progress`, `Blocked`, `In Review`, or `Done`, and issues linked to an open PR.
- Low or medium is eligible when the accepted ticket links back to the issue and no high-risk rule applies. High risk, critical bug severity, and missing or conflicting classifications require human review. PR risk is assessed separately.
- The dry run reports decisions locally. Build mode uses the same classification before launching Codex. `npm start` opens ready PRs for verified Low and Medium tickets and lets the ticket policy enable auto-merge. See the [scheduler guide](docs/GITHUB_ISSUE_SCHEDULER.md#publish-pull-requests-and-enable-auto-merge).

### Example story issue

Apply the project’s story label, such as `story`, and set the handover status to `Not Started`. Add this line to the GitHub issue body.

```markdown
**Ticket:** docs/tickets/fr-01.md
```

In `docs/tickets/fr-01.md`, set `**Risk:** Medium` and link back to the GitHub issue. Use the shared template for requirements and acceptance criteria. [Ticket template](docs/TICKET_TEMPLATE.md) · [Shared ticket workflow](docs/TICKETING.md)
