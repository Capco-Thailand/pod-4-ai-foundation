---
name: pod4-deliver-feature
description: Deliver a numbered feature through the project's ticket, GitHub Issue, BMad implementation, and PR workflow. Use when the project routes a feature-delivery request here.
---

# Deliver a feature

## Find the active handoff

When ticket automation is unverified in a new project, follow the [GitHub setup instructions](../../docs/TICKETING.md#github-setup) before publishing or merging ticket PRs.

Read the project root `AGENTS.md`, `docs/TICKETING.md`, and [shared ticket workflow](../../docs/TICKETING.md). Use the project guide for feature IDs, paths, commands, branch rules, evidence requirements, and automation status. A feature ID identifies a ticket and its linked GitHub Issue.

Resolve the feature ID to one current ticket. Inspect its linked Issue, ticket/UX handoff PR, implementation branch, and implementation PR. Apply the project's rules for inactive records. Resume the existing record when work has started. If the handoff is missing or awaiting merge, report the exact missing prerequisite and any existing PR URL. If a handoff is approved and merged but the Issue link is pending, follow the project's Issue creation and linking procedure.

## Plan and implement

Read the [shared engineering guardrails](../../docs/ENGINEERING_GUARDRAILS.md) before drafting the implementation plan.

For the first application scaffold in a greenfield project, follow [Project kickoff](../../docs/PROJECT_KICKOFF.md) before selecting the tech stack or adding application dependencies.

Check that the linked Issue is active and the ticket and reciprocal link are on the required branch. Read the full ticket, Issue, and referenced UX and architecture files. Run the project's ticket preflight before starting implementation. Report a failed gate and its cause.

Create or reuse the branch specified by the project. Put the draft plan in the project's plan directory using the installed `bmad-build` plan template. Review any generated draft against the ticket before using it. Use the project testing guide for commands and the [shared testing standard](../../docs/TESTING_STANDARD.md#test-driven-development) for criterion coverage and evidence.

For each behavior-changing slice, include the acceptance criterion, focused test name, test command, and expected Red failure in the implementation plan. Put these steps in the plan's execution tasks for the implementer and any delegate.

Add a `**Ticket:** <path>` line to the plan with the path to the accepted ticket. For a subtask, use the parent ticket path. Apply the [shared plan review rules](../../docs/TICKETING.md#ticket-classification-and-human-review) before writing tests or changing application code. When approval is required, follow the [plan approval steps](../../docs/TICKETING.md#plan-approval-for-high-risk-and-critical-bugs) before starting work. Keep the approved revision in the implementation branch and include the approval comment link in the plan.

1. Write and run the focused test. Record the observed Red result in the plan before changing the behavior. The failure must show that the behavior is missing or incorrect. Fix setup errors and rerun. If the test passes on the first run, verify that the criterion is already met or refine the test before changing the behavior.
2. Implement the smallest behavior change that makes the test pass. Rerun the same test and record Green before moving to the next slice.

Invoke `bmad-build` with the completed plan and linked ticket.

## Verify and publish

Run the checks required by the project. For UI work, record the browser E2E report location, verified acceptance criteria, and uncovered criteria. Update affected requirements and documentation with the code. Inspect the full diff, then open or update the implementation PR with its ticket and Issue links and verification results. Use the project's PR template and merge rules.

Apply the [shared implementation PR review rules](../../docs/TICKETING.md#ticket-classification-and-human-review) to the accepted ticket.

Verify the PR URL, check status, and merge state. After merge, verify that the linked Issue reflects the result according to the project's automation or manual procedure. Report any blocked check or handoff action with its evidence.
