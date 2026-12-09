# Local-first verification before AWS deployment

Accepted by the operator on 2026-12-08. Keep the existing two-Lambda Sydney CDK architecture and develop against PostgreSQL 17.7, official AWS Emulator, ephemeral signed JWTs and deterministic local audio. Reuse the Lambda bundles. Native x64 development and ARM64 runtime compatibility have separate evidence. Use specialist emulators only for demonstrated gaps. Live deployment, account checks and cloud smoke tests remain operator-controlled.
