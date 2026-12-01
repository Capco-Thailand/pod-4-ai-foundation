# Ticket requirement template

Follow the [shared ticket workflow](TICKETING.md) and the project's `docs/TICKETING.md` for the filename, feature ID prefix, labels, and Issue commands. Choose one body below. Use level-two headings in the ticket and replace each prompt with the requirement or accepted decision.

## Story body (`story.yml`)

**Title:** `[Story] [short outcome-focused title]`
**Labels:** [project story label], `[role:...]`
**GitHub Issue:** Pending ticket/UX PR merge
**Feature ID:** [Project feature ID]
**Product context:** [Link to the PRD relative to the ticket's final location]
**Risk:** [Low / Medium / High / Critical — reason]
**State:** Backlog draft

### Summary and objective

[What outcome should this story deliver? State its feature ID, if assigned, and link the PRD for product context.]

### User story or requirement

As a [user or role], I want [capability], so that [benefit].

[Use a system requirement when a user story does not fit.]

### Business or technical context

[Why this is needed; relevant PRD, decision, UX, and API links; applicable data, authorization, and human-review boundaries. Use N/A if none.]

[Add ticket-specific business rules or data contracts here when needed. State each rule in testable terms, including exceptions and source. Do not duplicate broad PRD text.]

### Acceptance criteria

- [ ] [Observable success outcome and its conditions.]
- [ ] [Relevant error, empty, authorization, or edge-case outcome.]
- [ ] [Required safety behavior: no unauthorized side effect or state change where applicable.]

### Scope and out of scope

In scope:
- [Required behavior and boundaries.]

Out of scope:
- [Explicit exclusions.]

### Dependencies

[Prerequisite Issues or decisions, or None. Add native blocking dependencies in GitHub where available.]

### Related subtasks

[Subtask Issues or None. Add native sub-issues in GitHub where available.]

### Accepted decisions and readiness

[Dated decisions from Issue discussion that change the build; N/A if none. State whether dependencies and UX handoff are ready.]

### UX handoff references

[DESIGN.md, EXPERIENCE.md, and browser-viewable mockup paths for UI work; N/A otherwise.]

### Definition of Done

- [ ] Acceptance criteria satisfied
- [ ] Applicable tests completed
- [ ] Relevant documentation updated
- [ ] Code review completed, if applicable
- [ ] CI checks passed, if applicable
- [ ] Related Issues and PRs linked
- [ ] Progress and handover updated
- [ ] No unresolved blockers

## Bug body (`bug.yml`)

**Title:** `[Bug] [short failure summary]`
**Labels:** [project bug label], `[role:...]`

### Bug summary

[What fails, and where? Link the affected ticket or Issue and the PRD for product context.]

### Severity

[Critical / High / Medium / Low / Unknown]

**Risk:** [Low / Medium / High / Critical — reason]

### Steps to reproduce

1. [Prerequisite and permitted test input.]
2. [Action.]
3. [Observed result.]

[Explain why reproduction is unavailable if needed.]

### Expected vs. actual behavior

Expected: [Expected behavior.]
Actual: [Observed behavior.]

### Environment

[Relevant version, platform, or configuration; N/A if unknown.]

### Evidence and logs

[Link screenshots, logs, or test output. Redact secrets and personal data.]

### Related Issues or PRs

[Links or N/A.]

### Verification criteria

- [ ] [How to confirm the fix.]
- [ ] [Relevant regression and safety checks.]

[Copy the Definition of Done section from the story body.]

## Subtask body (`subtask.yml`)

**Title:** `[Subtask] [short bounded outcome]`
**Labels:** [project subtask label], `[role:...]`

### Parent Issue

[#123 or full Issue URL. Add this as a native sub-issue where available.]

**Risk:** [Low / Medium / High / Critical — reason]

### Objective

[What outcome should this subtask deliver?]

### Implementation scope

[Bounded work and exclusions; link relevant parent acceptance criteria.]

### Acceptance criteria

- [ ] [Observable result and conditions.]
- [ ] [Relevant failure or safety behavior.]

### Dependencies

[Prerequisite Issues or decisions, or None. Add native blocking dependencies where available.]

### Relevant files or components

[Paths or links when known; N/A otherwise.]

### Test requirements

[Applicable checks and expected evidence; N/A if none.]

[Copy the Definition of Done section from the story body.]

Update **Progress & Handover** in the Issue before stopping or transferring work. Use `Not Started`, `In Progress`, `Blocked`, or `In Review` while implementation is underway. When the Issue workflow is enabled, an implementation PR merge sets the status to `Done` and records the merged PR; until then, update the Issue manually.
