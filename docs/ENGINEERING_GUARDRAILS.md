# Engineering guardrails

Apply these minimum rules when planning, implementing, and accepting work in a POD 4 project. Use the project's ticket and standards to identify the applicable roles, data, allowed actions, and verification commands.

| Area | When it applies | Rule | Evidence |
| --- | --- | --- | --- |
| Scope | An implementation would change agreed behavior, permissions, or data use. | Record the proposed change and get agreement before implementing it. | A revised ticket or recorded decision. |
| Access | An action or data is restricted. | Check permission at the boundary that performs the action or returns the data. If permission cannot be established, deny the request before returning restricted data or causing a side effect. | A check at that boundary shows that an unauthorized request is denied and leaves protected state unchanged. |
| Data and secrets | Work handles sensitive data or credentials, or produces test and review artifacts. | Limit data collection and disclosure to what the workflow needs. Use the project's approved secret storage and keep secrets out of source control and shared artifacts. Use synthetic or approved data in tests and shared evidence. | Check the applicable outputs and artifacts, such as responses, fixtures, logs, screenshots, and reports, for unintended disclosure. |
| Side effects | Work writes data, sends messages, or calls an external service. | Define when the action is allowed and what state should remain if it fails or is retried. Verify the failure and retry cases that matter to the workflow. | Relevant scenarios show the resulting state and external calls after success, failure, or retry. |
| AI-assisted decisions and actions | Model output informs a decision or proposes an action. | Treat user-supplied content, retrieved content, and model output as untrusted. Check model-assisted decisions against the project's required evidence. Enforce permissions, business rules, and required approvals in application code before executing a proposed action. Define and use a fallback when required evidence is missing or conflicting. | Relevant tests show that untrusted instructions cannot override project rules, missing or conflicting evidence triggers the defined fallback, and blocked actions leave protected state unchanged and skip restricted calls. |
| Acceptance | Work is ready for review or handoff. | Link each acceptance criterion to a verification result. Record any unverified part and why it remains open. | A ticket or handoff links to the available results and identifies gaps. |

Use the [ticket workflow](TICKETING.md) to record scope and decisions and the [testing standard](TESTING_STANDARD.md) to plan checks and capture evidence.
