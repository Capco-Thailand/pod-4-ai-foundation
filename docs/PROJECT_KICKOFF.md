# Project kickoff

For a new application, discuss the tech stack during initial project setup, before choosing technologies or creating the application scaffold. Use decisions the requester or project architecture has already confirmed. Ask about any choices that are still open.

> Do you have a required tech stack or infrastructure constraints, or would you like a recommendation?

Cover the language and runtime, framework, data storage, and hosting constraints that affect the first scaffold. If the requester wants a recommendation, propose a stack and confirm it before adding application dependencies or scaffolding the app. Record the agreed stack, constraints, and deferred choices in the consuming project's architecture document or architecture decision record (ADR). BMad installation and product discovery can proceed while a stack decision is open.

## Project AGENTS.md entry

Add this instruction to the root `AGENTS.md` of each consuming project.

```markdown
- At kickoff for a new application, follow [Project kickoff](foundation/docs/PROJECT_KICKOFF.md) to confirm and record the tech stack before scaffolding.
```
