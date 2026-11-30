# POD 4 AI Foundation

Shared UX, testing, and ticket standards for POD 4 projects. Each project pins the foundation version through a Git submodule.

## Add to a project

Run from the consumer repository root:

```sh
git submodule add https://github.com/Capco-Thailand/pod-4-ai-foundation.git foundation
```

Commit `.gitmodules` and the `foundation` Git link together. On an existing clone, use `git submodule update --init --recursive`. Developers and CI need read access to this private repository.

Use the project root `AGENTS.md` to name the files readers must open by task. Keep project commands, fixtures, labels, exceptions, and the configured theme with the consuming project.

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
