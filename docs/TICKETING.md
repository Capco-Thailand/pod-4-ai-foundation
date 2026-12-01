# Shared ticket workflow

Use this sequence for projects that review requirements in a pull request before implementation. Read the project's `docs/TICKETING.md` for IDs, paths, labels, commands, branch rules, and automation status. Link product scope and architecture decisions from the project's PRD and ADR.

The project's Markdown ticket owns requirements, acceptance criteria, dependencies, and accepted decisions. Its GitHub Issue displays the ticket and tracks ownership, discussion, status, and handover. Write accepted changes into the ticket and refresh its existing Issue. Preserve both links and the existing Issue number when editing requirements.

## Ticket creation flow

1. Refine the backlog draft into a local ticket using the [ticket template](TICKET_TEMPLATE.md). Keep the feature ID and record dependencies, the applicable data and authorization boundaries, and observable acceptance criteria.
2. For UI work, complete the reviewed UX handoff and link its design, experience, and browser-viewable mockups from the ticket.
3. Open the requirements and any UX handoff together. Mark a new Issue as pending and preserve the Issue link for updates. Every requirements PR needs human approval before merge.
4. After the handoff merges, create or reuse the Issue and link it in both directions. Confirm the ticket and link are on the target default branch before implementation, subject to documented project exceptions.

## Implementation and reporting

Use the project's preflight, plan, application checks, and approval rules. Update the PRD for changes to product scope and the local ticket for changes to its accepted requirements. Link the implementation PR to the Issue. Record the result and remaining work in the Issue handover.

### Severity and human review

Use the `Severity` recorded in the accepted Markdown ticket. Record it as an inline `**Severity:**` field or as the first line under a `Severity` heading. Resolve missing, `Unknown`, or ambiguous severity through the requirements PR before implementation.

| Accepted ticket severity | Implementation plan | Implementation PR |
| --- | --- | --- |
| Low or Medium | Ready to implement after the standard preflight. | Enable auto-merge when ready and let it merge after all required checks pass. |
| High or Critical | Obtain human approval of the current plan before starting implementation. Link the approval from the plan or its Issue. | Obtain human approval of the current changes before merging. |

Approval must come from a human reviewer other than the author. For PRs, obtain a GitHub approval from someone with write access to the repository. For plans, record the approving reviewer and the approved revision before starting the build.

### GitHub setup

The Foundation setup installs `.github/workflows/pod4-ticket-policy.yml` in the consuming repository. It calls the shared workflow at the Foundation submodule commit. Allow the consuming repository to use Foundation's private workflows in Foundation's Actions settings.

In the consuming repository, protect the default branch with a pull request requirement and the required status `POD 4 / Ticket review policy` from GitHub Actions. Require branches to be up to date so the policy uses the current accepted severity. Keep the project's other required checks, and enable auto-merge and squash merging. Use the policy status for conditional approval requirements. A separate blanket approval rule also applies to Low and Medium PRs. Keep the workflow and its configuration under maintainer control.

Use `Type: ticket/UX` for requirements PRs and `Type: implementation` for implementation PRs. The policy also treats changes under the ticket directory as requirements changes. Use `docs/tickets/` and `docs/implementation-plan/` or set the repository variables `POD4_TICKET_DIRECTORY` and `POD4_PLAN_DIRECTORY`. Include one implementation plan with a `**Ticket:** docs/tickets/<ticket>.md` line that points to the actual ticket. The workflow reads severity from the ticket at the PR's base commit. Update requirements and severity in an approved requirements PR before relying on them for implementation.

Auto-merge applies to branches in the consuming repository. If a fork review cannot write the status, a maintainer can recheck it with the PR comment `/pod4-ticket-policy`. When upgrading Foundation, update the caller's `uses` commit to match the submodule. Setup preserves an existing caller and reports differences.
