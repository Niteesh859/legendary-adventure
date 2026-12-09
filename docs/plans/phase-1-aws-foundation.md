# Phase 1 AWS foundation

The local gate delivers the Sydney CDK assembly, two Lambda bundles, Cognito configuration and CDK assertions under §18 “Phase 1 — AWS infrastructure and authentication foundation”. The operator owns account checks, deployment, credentials, cost approval and smoke testing. §19 cloud and business acceptance stays open until verified. Phase 2 schema, identity middleware and tenant APIs are outside this assignment.

The checkout starts at `b909da6` with earlier Phase 0 changes in the worktree. Phase 0 evidence covers health, database connectivity and Node 26.14.0. `infra` currently exports only the Sydney region. API infrastructure uses the existing Express app and a bundled Lambda adapter. Worker wiring is fail-closed for queue deliveries until durable handling exists.

1. Add backend Lambda entry points and reproducible bundles. Exercise the built health handler and worker event routing locally. Preserve the existing OpenAPI contract and local server.
2. Add environment-scoped CDK resources under `infra/src`. Assert ARM64 Node 26 and two Lambda functions, private S3, queue and scheduler settings, Cognito/JWT configuration, scoped grants, retention and monitoring. Keep queue consumption and periodic maintenance disabled for the first deployment. Use optional inputs for Google federation, deployment OIDC and budget settings.
3. Run the existing backend/infra checks, Lambda bundle smoke tests and credential-free CDK assertions/synth. Add local-only checks to CI.
4. Deliver the operator handoff in `infra/README.md` with exact dev commands, expected results and rollback. Keep live quota, billing, Neon verification and sandbox acceptance pending until there is evidence. Recover local changes by reverting Phase 1 files or hunks without replacing earlier work.

2026-12-08 — Local gate passed. The Sydney stack, optional Google and GitHub OIDC configuration, Cognito resource scope, runtime SSM access, retained private storage and monitoring are implemented. Both queue mappings and the schedule start paused. The dev schedule has a wiring-smoke option. The heartbeat alarm is wired with actions suppressed until durable maintenance emits the heartbeat. Strict synth and seven CDK assertions passed with no AWS context lookup. Two bundle tests, three backend unit tests and one local PostgreSQL integration test passed. The operator handoff is in [infra/README.md](../../infra/README.md).

Next is the operator's dev account and quota preflight, Sydney estimate and budget, then bootstrap, deployment and dev smoke. Google credentials and redirect details, SNS confirmation, Neon dev configuration/direct TLS, and cloud behavior remain to be verified. The first migrations are part of Phase 2. No Phase 2 implementation started.
