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
