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

## Project AGENTS.md entry

Add this instruction to the root `AGENTS.md` of each consuming project.

```markdown
- At kickoff, follow [Project kickoff](foundation/docs/PROJECT_KICKOFF.md) for relevant references and standards. For a new application, confirm and record the tech stack before scaffolding.
```
