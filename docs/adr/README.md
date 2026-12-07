# Architecture decision records

PROJECT_CONTEXT.md §2 and §3.1 already record approved architecture/product decisions. Do not duplicate them into many ADRs just for setup. Use an ADR for a material proposed change, trade-off or new decision (e.g., additional Lambda, provider retry policy, quota/retention, billing semantics, dependency boundary).

Create `NNNN-short-title.md` with:

- Status: Proposed / Accepted / Superseded / Rejected; date; approving decision-maker (when known).
- Context and observed evidence; constraints from PROJECT_CONTEXT.md.
- Alternatives and costs/risks (security, financial, migration, operations).
- Decision and rationale; consequences, migration/rollback plan and tests.
- Explicit approval evidence and superseded references. Update PROJECT_CONTEXT.md and relevant contracts only after acceptance.

A proposed ADR does not authorize implementation that violates the current specification. No new architecture decisions were approved by creating this setup pack.
