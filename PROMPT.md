# Reusable Codex prompts

Use one prompt at a time from the Git root. These are operator entry points, not automatically loaded instructions. AGENTS.md and PROJECT_CONTEXT.md remain authoritative. Replace bracketed placeholders before submitting.

## 1. Initial implementation (start here)

> Read AGENTS.md, RULES.md, PROJECT_CONTEXT.md in full, PLANS.md, and SESSION_LOG.md. Inspect actual Git status, existing files and available scripts. Identify the earliest unfinished prerequisite in §18. Implement Phase 0 locally in small, testable steps, preserving existing work. Create a durable plan where required. Use independent pnpm packages, strict TypeScript, local isolated PostgreSQL, mock provider mode and Express health verification. Keep frontend minimal. Do not deploy, call live providers, access production, commit or push. Run the actual applicable tests, lint, typecheck and build; record exact evidence, update only verified checklist items and append the session log. Stop at the Phase 0 gate and report the next recommended task and blockers. Do not start Phase 1 until I request it.

## 2. Resume implementation

> Read AGENTS.md and RULES.md, the latest PROJECT_CONTEXT.md, relevant ADRs and SESSION_LOG.md. Inspect Git status and any active plan. Verify the last session's evidence. Continue [phase/task] from the first unmet prerequisite; do not redo completed work or expand scope. Implement and verify locally. Update canonical checklists, plan and session log with evidence. Report unresolved checks and next step.

## 3. Infrastructure foundation

> Implement Phase 1 per PROJECT_CONTEXT.md after verifying Phase 0 gate. Preserve exactly two Lambda functions, Sydney, private S3, SQS/DLQ/Scheduler and least-privilege roles. Keep live generation disabled, reserved concurrency unset by default, Cognito Google-first and SES deferred. Use CDK assertions and synth locally; document any unresolved account settings. Do not bootstrap, deploy, query real account credentials or create billable resources without separate authorization. Record test results and update progress.

## 4. Implement a feature

> Implement [feature] within [phase] and approved specification. Identify affected requirements, request/response contract, authorization, DB transaction boundaries, constraints, failure paths and test cases. Plan significant changes, then implement the smallest complete vertical slice. Add migrations/tests/docs as applicable. Use mocks and isolated DB. Update OpenAPI and generated client if changed. Run checks and record evidence. Do not alter the architecture or release scope without approval.

## 5. Review-only audit

> Review [files/diff/phase] against PROJECT_CONTEXT.md §3.1, AGENTS.md and RULES.md. Do not edit code. Prioritize correctness, security, billing/storage races, duplicate delivery, unknown paid outcomes, stale tokens, tenant isolation, deletion and privacy. Report findings by severity with file:line, reproducible scenario, expected behavior and suggested fix/test. Distinguish confirmed bugs from hypotheses and state checks not run. Do not mark any task complete.

## 6. Fix approved findings

> Implement the fixes for [approved findings] only. Preserve requirements, backward compatibility and unrelated changes. Write regression tests covering the reported failure scenarios, run relevant checks, and update progress evidence. If a fix changes an approved product or architecture decision, stop that part and propose an ADR before making the change.

## 7. End-of-session handoff

> Reconcile actual Git diff with PROJECT_CONTEXT.md §18–20 and the active plan. Run remaining relevant safe checks if feasible. Append a detailed SESSION_LOG.md entry with paths, commands/exit codes, test results, blockers, risks, approval-gated tasks and next step; add concise summary row to §20. Mark only implemented and verified tasks. Do not claim deployment, tests or commits not performed. Do not commit/push without approval.

## 8. Authorized sandbox deployment (only after approval)

> Prepare a deployment checklist for [explicit dev account/region/environment]. Show planned resources, costs/limits, target identity and migration strategy, mock/live state, expected smoke tests and rollback. Do not execute deployment until I authorize the exact target and operation. After authorization, execute only approved operations, capture redacted evidence, report failures, and keep live provider calls disabled unless separately approved.
