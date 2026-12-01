# Project kickoff

## References and standards

Use the decisions and references already confirmed for the work. Ask this question when a missing reference affects the deliverable.

> Are there any formats, standards, or examples we should follow?

### UX/UI references

For work with a user interface or a visual deliverable, ask this question when the UX/UI references are still open.

> For the UX/UI, are there user flows, screen references, a design system, or brand guidelines we should follow?

Record the agreed references in the consuming project's requirements or UX documentation.

## Tech stack for a new application

For a new application, discuss the tech stack during initial project setup, before choosing technologies or creating the application scaffold. Ask about any tech stack choices that are still open.

> Do you have a required tech stack or infrastructure constraints, or would you like a recommendation?

Cover the language and runtime, framework, data storage, and hosting constraints that affect the first scaffold. If the requester wants a recommendation, propose a stack and confirm it before adding application dependencies or scaffolding the app. Record the agreed stack, constraints, and deferred choices in the consuming project's architecture document or architecture decision record (ADR). BMad installation and product discovery can proceed while a stack decision is open.

### Coding standard

Once the stack is confirmed, create `docs/CODING_STANDARD.md` in the consuming project before scaffolding. Use the [coding standard template](CODING_STANDARD_TEMPLATE.md) to record the stack, coding conventions, and local verification commands that apply to the project. Link the architecture document or ADR for the decisions behind the standard. If the project already has a coding standard, update it at its established path.

## GitHub ticket policy

When setting up a new consuming repository, follow the [GitHub setup instructions](TICKETING.md#github-setup) after installing the caller. Use the test PR and required check to confirm that ticket automation is ready.

## Project AGENTS.md entries

Add these instructions to the root `AGENTS.md` of each consuming project. Use the project's existing path for the coding standard if it differs.

```markdown
- At kickoff, follow [Project kickoff](foundation/docs/PROJECT_KICKOFF.md) for relevant references and standards. For a new application, confirm and record the tech stack before scaffolding.
- Before planning or implementing engineering work, read the [shared engineering guardrails](foundation/docs/ENGINEERING_GUARDRAILS.md).
- Before planning or making code changes, read the [project coding standard](docs/CODING_STANDARD.md).
```
