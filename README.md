# POD 4 AI Foundation

Shared UX standards for POD 4 projects. Each project pins the foundation version through a Git submodule.

## Add to a project

After this repository has an initial commit, run from the consumer repository root:

```sh
git submodule add https://github.com/Capco-Thailand/pod-4-ai-foundation.git foundation
```

Commit `.gitmodules` and the `foundation` Git link together. On an existing clone, use `git submodule update --init --recursive`. Developers and CI need read access to this private repository.

In the project's `AGENTS.md`, link to the shared [design standard](docs/DESIGN_STANDARD.md) and [visual and UX constraints](docs/VISUAL_UX_CONSTRAINTS.md) under `foundation/docs/`. Use [the theme foundation](docs/UX_THEME_FOUNDATION.md) as a template for the project's own theme document so brand choices live with the project. BMad consumers should update their UX override to read the shared standards and the local theme.

## Update a project

Fetch and check out a reviewed commit, then commit the new Git link in the consumer repository.

```sh
git -C foundation fetch origin
git -C foundation checkout --detach COMMIT_SHA
git add foundation
```
