# Sydney dev frontend sign-in and workspace reads

This handoff covers hosted sign-in and read-only workspace acceptance. The [Sydney deployment handoff](phase-4-dev-handoff.md) records the AWS deployment, independent review status and operator-only paid Gemini smoke through the dev API. That smoke uses a single selected job and does not expose generation in the browser.

## Choose the Vercel origin

The supplied deployment, `legendary-adventure-c68qsvf8e-niteeshreddy859-2914.vercel.app`, matches Vercel’s commit-specific generated URL format. A later push generates a different deployment URL. In Vercel Project Settings → Domains, copy the domain assigned to the intended environment and confirm under Deployments that the domain serves the latest successful push. For a dev preview, use a stable domain assigned to the intended branch. The exact assigned domain still needs operator confirmation. In the steps below, `ORIGIN` means that exact HTTPS origin with no trailing slash. [Vercel generated URLs](https://vercel.com/docs/deployments/generated-urls) · [Vercel environments](https://vercel.com/docs/deployments/environments)

## Vercel build settings

Set Root Directory to `frontend` and set these public variables in the environment that serves `ORIGIN` before pushing. Use the existing GitHub integration to build the commit. The browser derives callback and logout URLs from the origin it was opened on.

```dotenv
NEXT_PUBLIC_AUTH_MODE=cognito
NEXT_PUBLIC_API_URL=https://80n3ucnmg9.execute-api.ap-southeast-2.amazonaws.com
NEXT_PUBLIC_AWS_REGION=ap-southeast-2
NEXT_PUBLIC_COGNITO_USER_POOL_ID=ap-southeast-2_bX46l84zZ
NEXT_PUBLIC_COGNITO_CLIENT_ID=4cvjhta9tobkbep58a3771s2ar
NEXT_PUBLIC_COGNITO_DOMAIN=https://film-assets-dev-371861911846.auth.ap-southeast-2.amazoncognito.com
```

The Cognito app client is public. The app sends the scoped access token as a bearer token to API Gateway. The app stores OAuth state and the authenticated session in tab-scoped browser storage. Reload restores a valid session, expiry triggers refresh, and failed refresh clears the session. Sign-out clears the tab’s session before redirecting to Cognito to clear its managed-login cookie. See the Cognito documentation for token lifetime after managed logout. [Vercel environment variables](https://vercel.com/docs/environment-variables) · [Cognito token endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/token-endpoint.html) · [Cognito logout endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/logout-endpoint.html)

## Proposed AWS changes for the operator

Target account `371861911846`, region `ap-southeast-2`, environment `dev`, stack `FilmAssets-dev`. Capture the current entries in each console screen before editing. Append the stable origin to each list and keep the registered localhost entries.

| Console location | Add or verify |
| --- | --- |
| Cognito → User pools → `ap-southeast-2_bX46l84zZ` → App clients → `4cvjhta9tobkbep58a3771s2ar` → Login pages → Managed login pages → Edit | Add allowed callback `ORIGIN/auth/callback` and allowed sign-out URL `ORIGIN`, with no trailing slash on either entry. Keep localhost callback `http://localhost:3000/auth/callback` and logout `http://localhost:3000`. Verify authorization code grant, Cognito user pool sign-in, and scopes `openid email profile film-assets/access`. |
| API Gateway → HTTP API `80n3ucnmg9` → CORS → Configure | Add `ORIGIN` to Allowed origins. Keep `Authorization`, `Content-Type`, `Idempotency-Key`, the existing allowed methods, exposed `X-Request-Id`, and 300-second max age. Preserve the unauthenticated `OPTIONS /v1/{proxy+}` route. |
| CloudFormation → `FilmAssets-dev` → Outputs → `AssetBucket`, then S3 → that bucket → Permissions → CORS → Edit | Append `ORIGIN` to the existing rule’s `AllowedOrigins`. Keep `GET` and `HEAD`, request header `Range`, exposed `Accept-Ranges`, `Content-Length`, `Content-Range`, `ETag`, and 300-second max age. WAV stays private and the browser uses the authorized, signed read URL. |

These proposed additive console edits let localhost and the hosted environment both work. The current CDK inputs synthesize one origin and one callback/logout per environment, so additive console changes create drift that a future stack update could overwrite. Record the confirmed origin and reconcile the CDK configuration before a subsequent stack update. To roll back the console edits, remove the four added values from their respective lists and repeat the localhost smoke. Keep the global paid flag off, selected job disabled, and Gemini provider disabled. [HTTP API CORS](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html)

## Browser smoke after your GitHub push

1. In a fresh private tab, open `ORIGIN/settings/jobs`. Expect the email sign-in gate and zero workspace API calls while signed out.
2. Click **Sign in with email** and authenticate with an authorized dev account. Expect the Cognito managed login page, the return through `/auth/callback`, and then `/speak` with a clean address bar. Verify the requests using browser developer tools without copying OAuth query strings, tokens or signed URLs.
3. Confirm preflight returns HTTP 204 and allows the exact hosted origin and the `Authorization` header. Verify HTTP 200 for `GET /v1/me`, `GET /v1/orgs` and the selected organization’s projects and balance. Open **Audio clips**, **Settings → Jobs**, and **Settings → Credits** to verify asset and job lists and available/reserved balances. Empty data should show an empty state. If an existing dev WAV is available, play or download it and verify the direct S3 response allows the hosted origin.
4. Reload in the same tab and confirm the workspace restores. Wait through access-token expiration and confirm reads recover. To exercise failed refresh, temporarily block the Cognito `/oauth2/token` request in developer tools before the access session expires. Confirm the app returns to the signed-out gate, then remove the block and sign in again.
5. Confirm **Generate** and project creation are disabled and project/clip write actions are unavailable. Workspace traffic should consist of reads and browser preflights.
6. Select **Settings → Account → Sign out**. Expect Cognito logout to return to `ORIGIN` and the sign-in gate to persist after reload. Repeat the localhost sign-in smoke to verify the original registrations still work.

## Frontend API coverage audit

Compared all 28 OpenAPI operations with the Express routes, frontend adapter and UI call sites. Paths in the organization rows are relative to `/v1/orgs/{orgId}`.

| Coverage | Routes | Notes |
| --- | --- | --- |
| Hosted workspace reads | `GET /v1/me`, `GET /v1/orgs`, `GET /projects`, `GET /jobs`, `GET /jobs/{jobId}`, `GET /assets`, `GET /assets/{assetId}/url`, `GET /credits/balance` | Profile and membership establish workspace context. Projects follow all cursors and jobs and clips expose Load more. The adapter maps the No project filter to `project_id=unfiled`. WAV requests fetch the returned file URL directly. Balance and job credit strings display without rounding. |
| Mapped detail routes | `GET /projects/{projectId}`, `GET /assets/{assetId}` | The former refreshes the project after the existing local edit flow. The asset detail mapping has no hosted UI caller because the list supplies clip metadata. |
| Existing mappings behind the hosted write guard | `POST /estimates`, `POST /jobs`, `POST /projects`, `PATCH /projects/{projectId}`, `POST /projects/{projectId}/archive`, `POST /projects/{projectId}/unarchive`, `DELETE /assets/{assetId}` | The adapter routes match the contract, including the required job idempotency header. Execution of these paths was outside the browser audit. Generation still depends on the catalog and paid controls. |
| No frontend integration | `GET /health`, project trash, project and asset recycle-bin reads and restore/purge, asset title edits, admin account state and credit grants | Health is an operational endpoint. The remaining routes require later workspace or admin UI work. |

Model/voice catalogs, credit ledger, asset text search, asset move, job status filters, clip counts and profile email have no corresponding public contract. The frontend gates those features in Cognito mode. The current job DTO omits script, voice, model, linked asset and completion time, so the hosted job details omit those values.

The existing local-mode clip delete action maps to recoverable trash, while its confirmation and toast describe deletion. Update that copy when exposing the trash lifecycle in the hosted UI. The hosted guard currently prevents the action.
