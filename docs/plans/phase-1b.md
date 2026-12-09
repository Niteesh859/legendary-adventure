# Phase 1B local development
Approved scope: isolate PostgreSQL and emulator state, qualify SDK operations with dummy credentials, invoke both existing bundles, test queue retry, local signed identity and fixture encoding. Preserve Phase 1A synth and stop before schema migrations. Run startup, repeated seed, tests, shutdown, reset and architecture probe. Record unsupported behavior separately from deployed AWS acceptance.

2026-12-08 — Local gate passed after adding a loopback proxy for the internal bridge and a scoped SNS delivery policy on the capture queue. Native Linux x64 and ARM64 bundle evidence is in SESSION_LOG.md. The harness uses actual worker exceptions to verify both main and DLQ redelivery. No specialist emulator was required. Phase 2 awaits a separate assignment.
