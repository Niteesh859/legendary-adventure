# Phase 5 milestone — workspace sign-in and reads

The operator approved email/password managed login and read-only workspace integration. The baseline is e2cfc41, which contains the frontend from ff0f3c2. Use the existing OIDC client, UI and adapter, the API in docs/openapi.yaml, and the Sydney evidence in the Phase 4 handoff. The remaining prerequisites are the API scope, callback alignment and hosted origin registration.

1. Align PKCE callback and logout with the Sydney local baseline. Restore a tab session, renew on expiry, and clear rejected sessions.
2. Keep hosted API requests read-only and preserve the mock UI. Validate profile, org, project, job, asset and balance rendering using a browser and local fixtures.
3. Run frontend lint, typecheck and build. Document exact Vercel variables, operator AWS changes, rollback and post-push smoke checks.

The approved scope ends at this milestone. Hosted acceptance requires the operator’s stable Vercel domain and AWS configuration. The full Phase 5 independent review remains due when Phase 5 is implemented.

## Local acceptance

Frontend lint, format check, typecheck, generated OpenAPI drift check, Cognito fixture production build and default mock production build all exited 0. The Chromium smoke exercised code and state handling, PKCE S256, all six workspace reads, reload, successful and failed refresh, API 401, managed logout, read-only controls and actual browser preflight with the loopback API. The Cognito endpoints were intercepted with a synthetic fixture. A separate Chromium smoke against the mock production build verified the default session, logout, seeded-user picker and zero workspace network traffic. See the [README](../../frontend/README.md#local-browser-auth-smoke) for the reproducible command.

Next 16.5's TypeScript CLI mode compiled the bundle but failed to parse `tsc --showConfig` locally. The build uses Next's TypeScript compiler API with the pinned TypeScript 5 dependency. Both production builds still perform TypeScript checking.

Phase 5 stays open. The Vercel domain, hosted Cognito and API/S3 CORS acceptance, Google federation and recovery smoke, and the full phase review are pending. The [operator handoff](../frontend-auth-handoff.md) covers the approved hosted milestone.

## API coverage follow-up

Compared all 28 OpenAPI operations with the Express routes, adapter and UI calls. Fixed two read-path issues. Project pagination had silently dropped records after page ten, and credit formatting had rounded large integer strings through `Number`. The expanded Chromium fixture passed with a project on page eleven, job and asset pagination, job details, unfiled filtering, byte-for-byte WAV download and an exact balance above the safe integer limit. See the [coverage audit](../frontend-auth-handoff.md#frontend-api-coverage-audit) for unused and deferred operations.
