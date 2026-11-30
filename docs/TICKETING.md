# Shared ticket workflow

Use this sequence for projects that review requirements in a pull request before implementation. Read the project's `docs/TICKETING.md` for IDs, paths, labels, commands, branch rules, and automation status. Link product scope and architecture decisions from the project's PRD and ADR.

The project's Markdown ticket owns requirements, acceptance criteria, dependencies, and accepted decisions. Its GitHub Issue displays the ticket and tracks ownership, discussion, status, and handover. Write accepted changes into the ticket and refresh its existing Issue. Preserve both links and the existing Issue number when editing requirements.

## Ticket creation flow

1. Refine the backlog draft into a local ticket using the [ticket template](TICKET_TEMPLATE.md). Keep the feature ID and record dependencies, the applicable data and authorization boundaries, and observable acceptance criteria.
2. For UI work, complete the reviewed UX handoff and link its design, experience, and browser-viewable mockups from the ticket.
3. Open the requirements and UX handoff together for review. Mark the Issue as pending.
4. After the handoff merges, create or reuse the Issue and link it in both directions. Confirm the ticket and link are on the target default branch before implementation, subject to documented project exceptions.

## Implementation and reporting

Use the project's preflight, plan, application checks, and approval rules. Update the PRD for changes to product scope and the local ticket for changes to its accepted requirements. Link the implementation PR to the Issue. Record the result and remaining work in the Issue handover.
