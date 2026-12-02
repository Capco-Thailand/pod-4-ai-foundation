# Shared ticket workflow

Use this sequence for projects that review requirements in a pull request before implementation. Read the project's `docs/TICKETING.md` for IDs, paths, labels, commands, branch rules, and automation status. Link product scope and architecture decisions from the project's PRD and ADR.

The project's Markdown ticket owns requirements, acceptance criteria, dependencies, and accepted decisions. Its GitHub Issue displays the ticket and tracks ownership, discussion, status, and handover. Write accepted changes into the ticket and refresh its existing Issue. Preserve both links and the existing Issue number when editing requirements.

## Ticket creation flow

1. Refine the backlog draft into a local ticket using the [ticket template](TICKET_TEMPLATE.md). Keep the feature ID and record dependencies, the applicable data and authorization boundaries, and observable acceptance criteria.
2. For UI work, complete the reviewed UX handoff and link its design, experience, and browser-viewable mockups from the ticket.
3. Open the requirements and any UX handoff together. Mark a new Issue as pending and preserve the Issue link for updates. A person with merge permission merges the requirements PR after its required checks pass.
4. After the handoff merges, create or reuse the Issue and link it in both directions. Confirm the ticket and link are on the target default branch before implementation, subject to documented project exceptions.

## Implementation and reporting

Use the project's preflight, plan, application checks, and approval rules. Update the PRD for changes to product scope and the local ticket for changes to its accepted requirements. Link the implementation PR to the Issue. Record the result and remaining work in the Issue handover.

Use the repository's PR template for the description. For an implementation PR, use a concise title that describes the outcome in the linked Issue and append `(#<issue number>)`. Fill `Type` and `Issue` with the PR type and linked Issue. In `Changes`, explain the problem, the observable result of the fix, and the implementation details a reviewer needs. In `Verification`, record checks that ran and any known coverage gaps. In `Handover`, link the implementation plan and record follow-up work.

Use `Closes #N` on an implementation PR that completes its linked Issue. Close the Issue as **Completed** when that PR merges into the default branch. Enable **Auto-close issues with merged linked pull requests** in the repository settings. The scheduler can complete an eligible Issue that is still open after its verified implementation PR merges. An Issue reopened after the merge stays open for follow-up.

### Ticket classification and human review

Follow the [ticket template](TICKET_TEMPLATE.md). Use `Risk` for a story and `Severity` for a bug. A subtask follows its parent ticket. Resolve missing, `Unknown`, or conflicting values through the requirements PR before implementation.

| Accepted ticket value | Implementation plan | Implementation PR |
| --- | --- | --- |
| Low or Medium | Ready to implement after the standard preflight. | Enable auto-merge when ready and let it merge after all required checks pass. |
| High, or Critical bug severity | Obtain human approval of the current plan before starting implementation and record it as described below. | Enable auto-merge after verifying the recorded plan approval. Merge after required checks pass. |

### Plan approval for High risk and Critical bugs

Before writing tests or changing application code, commit and push the prepared BMad plan with its accepted ticket link and frozen intent. Ask a human reviewer other than the PR author who has write access to the repository to review that revision.

For scheduler-managed plans, review the plan linked in the GitHub Issue announcement and apply the `plan-approved` label. Use Issue comments for change requests. The scheduler records the announcement URL and label event in the implementation plan and requests a new label approval when it publishes a new revision.

For manually managed plans, comment on the linked Issue using `Plan approved: <full plan commit SHA>`. Add `**Plan approval:** <GitHub Issue comment URL>` to the plan outside its `<frozen-after-approval>` block. Keep the approved commit in the implementation branch history and get a new approval if the ticket link or frozen intent changes.

The workflow reads the approval from GitHub and compares the plan's ticket link and frozen intent with the approved revision before enabling auto-merge. Verification notes and task progress can be updated outside the frozen block.

### GitHub setup

The Foundation setup script creates `.github/workflows/pod4-ticket-policy.yml` in the project and pins it to the Foundation submodule commit. Complete the GitHub settings below after running the script.

1. **Foundation administrator** — In the Foundation repo, open **Settings → Actions → General → Access**. Allow private repositories in the organization to use Foundation workflows. This is a one-time Foundation setting. [GitHub workflow sharing](https://docs.github.com/en/actions/how-tos/reuse-automations/share-with-your-organization)
2. **Project merge settings** — From the project root, run `node foundation/scripts/setup-bmad.mjs --configure-github OWNER/REPO` with an authenticated GitHub CLI session that can update repository settings. The script enables **Allow auto-merge** and **Allow squash merging** on the repository you name and verifies both settings. If GitHub denies the update, ask a project administrator to enable both in **Settings → General → Pull Requests**. Get the generated workflow and its pinned submodule reference onto the project's default branch using the project's existing review process. [GitHub repository API and permissions](https://docs.github.com/en/rest/repos/repos#update-a-repository) · [GitHub merge settings](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges)
3. **Project maintainer** — To register and verify the check, open a test PR to the default branch with a small documentation change and `Type: ticket/UX` in the PR description. In the PR checks, confirm that `POD 4 / Ticket review policy` passes and the PR is ready for manual merge. GitHub uses recent successful runs to populate the list of required checks. [Required check troubleshooting](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)
4. **Project administrator** — In **Settings → Rules → Rulesets** or **Settings → Branches**, protect the default branch. Require pull requests and make `POD 4 / Ticket review policy` from GitHub Actions a required status check. Require branches to be up to date so the workflow reads the current accepted ticket. Keep the project's other required checks and use this policy status for approval by ticket classification. A blanket approval rule also applies to Low and Medium PRs. Keep the workflow and its configuration under maintainer control. [GitHub branch protection](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)

**When an agent performs setup**, run the merge settings command when authorized to configure the project repository. Verify the remaining settings and test PR status before marking ticket automation ready. If a setting is missing and needs a repository administrator, pause ticket publishing and auto-merge. Tell the user which step is pending, who can complete it, and which repository settings page to open. Resume ticket publishing after the settings are verified and the check passes. Local project setup can continue while GitHub setup is pending.

### Workflow inputs

Use `Type: ticket/UX` for requirements PRs and `Type: implementation` for implementation PRs. The policy also treats changes under the ticket directory as requirements changes. Use `docs/tickets/` and `docs/implementation-plan/` or set the repository variables `POD4_TICKET_DIRECTORY` and `POD4_PLAN_DIRECTORY`. Include one implementation plan with a `**Ticket:** docs/tickets/<ticket>.md` line. For a subtask, use the parent ticket path on that line. The workflow reads the ticket at the PR's base commit. Make changes to the accepted ticket through a requirements PR.

Auto-merge applies to branches in the consuming repository. If a fork review cannot write the status, a maintainer can recheck it with the PR comment `/pod4-ticket-policy`. When upgrading Foundation, update the caller's `uses` commit to match the submodule. Setup preserves an existing caller and reports differences.
