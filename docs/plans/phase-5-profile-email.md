# Verified profile email and production baseline rehearsal

Baseline: clean `3a0b20c`. Follow the [production handoff](../../PRODUCTION_HANDOFF.md), [Phase 5 workspace plan](phase-5-workspace-auth.md) and [phase review rules](../../RULES.md#r7--independent-phase-review-and-approval).

1. Use Cognito UserInfo on authenticated profile loads when the stored email is NULL. Validate scope, verified email and subject. Fill only active rows, preserve first-login concurrency and existing values, and grant only UPDATE on email. Expose the caller's nullable email with compatibility for the older API.
2. Verify resolver failures and concurrent onboarding/backfill, generated contracts and the AWS template. Rehearse migration from empty PostgreSQL with synthetic identities and synthesize the production baseline with disabled generation.
3. Record evidence and stop at the operator-only hosted checks and paid release gate. Carry forward the production activation design in the production handoff.

## Evidence and acceptance boundary

The UserInfo suite passed six cases. Phase 2 passed three integration cases against the marked PostgreSQL fixture, including concurrent sign-in, NULL backfill and the restricted runtime role. The frontend fixture smoke displayed the profile email. Rehearsed migrations on a fresh disposable PostgreSQL 17.7 container, reran the migration and checked all 16 journal hashes and column grants. Ten CDK assertions and offline production synth passed. The production template keeps paid generation off and Cognito UserInfo configuration on the API Lambda only.

Operator acceptance still needs the exact target, column grant, reviewed bundle deployment, and verified Cognito email readback for an existing NULL row. Production generation stays at the proposed rollout in the handoff until the hosted dev smoke and review.

## Operator rollout for the Sydney dev email fix

Target AWS account `371861911846`, region `ap-southeast-2`, stack `FilmAssets-dev` and the isolated Neon dev branch `br-dawn-moon-bkbq8opn`. AWS deployment and the hosted database grant are operator steps under R5. Paid generation stays disabled.

1. In Neon, confirm the branch ID and lifetime, then connect with the branch's **direct migration-owner** connection. Its last recorded hostname is `ep-long-king-bkusauw8.c-2.ap-southeast-2.aws.neon.tech` and database is `neondb`. Use TLS verification. Confirm the endpoint and branch in Neon before running SQL. Apply the email-only grant in the [production baseline guide](../../infra/README.md#connect-and-verify) and confirm email update is permitted and identity update is denied. Capture whether the email grant already existed for rollback.
2. Use the prepared assembly at `/tmp/film-assets-dev-profile-email` on this workstation. It was synthesized for the last recorded localhost CORS and Cognito callback configuration. If any hosted allowlist changes have since been applied, stop and reconcile those settings before deployment.

```bash
set -euo pipefail
export AWS_PROFILE=film-assets-dev AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
test "$(aws sts get-caller-identity --query Account --output text)" = 371861911846
test "$(aws ssm get-parameter --name /film-assets/dev/config/live-generation-enabled \
  --query Parameter.Value --output text)" = false
test "$(aws ssm get-parameter --name /film-assets/dev/config/gemini-preview-job \
  --query Parameter.Value --output text)" = disabled
aws cloudformation detect-stack-drift --stack-name FilmAssets-dev
```

Inspect the drift result and active Cognito, API and S3 allowlists. CloudFormation drift detection is an operator check and may require manual comparison for resources or settings it does not cover. Review the following diff before deploying. Expect only the API Lambda asset and its Cognito domain environment variable. Check that runtime limits, private storage, alerts, preview switches, and paid controls are preserved.

```bash
pnpm --dir infra exec cdk --app /tmp/film-assets-dev-profile-email diff FilmAssets-dev \
  --toolkit-stack-name FilmAssetsDevToolkit --method template
pnpm --dir infra exec cdk --app /tmp/film-assets-dev-profile-email deploy FilmAssets-dev \
  --toolkit-stack-name FilmAssetsDevToolkit --require-approval broadening
aws cloudformation describe-stacks --stack-name FilmAssets-dev --query 'Stacks[0].StackStatus'
```

3. Expect `UPDATE_COMPLETE` and HTTP 200 from the deployed `/health`. From the registered localhost origin, use managed email/password login with the configured scoped dev client. For an authorized test identity with an existing NULL row, verify the first signed-in profile request returns a verified email and the next reload preserves it. Use the migration-owner session to check `email IS NOT NULL` using the API's internal user UUID. Verify the user and organization IDs are stable, tokenless `/v1/me` is rejected, and both paid controls still read `false` and `disabled`. Record only nonsecret outcomes.
4. If rollback is needed, redeploy the previous known-good assembly reviewed against current allowlists. Preserve existing profile emails. If the operator also elects to remove the newly introduced privilege, revoke only `UPDATE(email)` after the older API is active. Preserve the database, queues, budget, and paid settings.

### Hosted result

With the operator's explicit R5 exception, the grant and API-only deployment completed on the isolated Sydney dev environment. The live template diff showed only the new API bundle and Cognito domain setting. The API became Active with a Successful update and health returned 200. The approved existing synthetic account had a NULL email before managed login. After the authorized password reset and PKCE login, the browser profile returned the verified email and the repeat read preserved the same user and organization IDs. Neon confirmed the value persisted and the runtime role still cannot update the identity column. ID-token and foreign-organization requests returned 403. The global paid setting and job selector remained false and disabled, respectively. No Gemini request ran.
