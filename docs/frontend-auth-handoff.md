# Sydney dev frontend sign-in and workspace reads

This handoff covers hosted sign-in and read-only workspace acceptance. The [Sydney deployment handoff](phase-4-dev-handoff.md) records two successful single-speaker Gemini smokes from the opted-in localhost Cognito frontend. AWS selection and paid execution use the separate dev runbook. Vercel remains read-only.

## Choose the Vercel origin

The supplied deployment, `legendary-adventure-c68qsvf8e-niteeshreddy859-2914.vercel.app`, matches Vercel’s commit-specific generated URL format. A later push generates a different deployment URL. In Vercel Project Settings → Domains, copy the domain assigned to the intended environment and confirm under Deployments that the domain serves the latest successful push. For a dev preview, use a stable domain assigned to the intended branch. The exact assigned domain still needs operator confirmation. In the steps below, `ORIGIN` means that exact HTTPS origin with no trailing slash. [Vercel generated URLs](https://vercel.com/docs/deployments/generated-urls) · [Vercel environments](https://vercel.com/docs/deployments/environments)

## Vercel build settings

Set Root Directory to `frontend` and set these public variables in the environment that serves `ORIGIN` before pushing. Use the existing GitHub integration to build the commit. The browser derives callback and logout URLs from the origin it was opened on.

Record the assigned stable domain, its branch or environment, and the Git revision currently served before applying the AWS allowlists. Leave `NEXT_PUBLIC_DEV_TTS_PREVIEW` unset or false in Vercel.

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
| Existing mappings behind the hosted write guard | `POST /estimates`, `POST /jobs`, `POST /projects`, `PATCH /projects/{projectId}`, `POST /projects/{projectId}/archive`, `POST /projects/{projectId}/unarchive`, `DELETE /assets/{assetId}` | The adapter routes match the contract, including the required job idempotency header. Estimate and admission were later exercised through the opted-in localhost preview. Remaining write paths were reviewed without runtime execution. |
| No frontend integration | `GET /health`, project trash, project and asset recycle-bin reads and restore/purge, asset title edits, admin account state and credit grants | Health is an operational endpoint. The remaining routes require later workspace or admin UI work. |

Model/voice catalogs, credit ledger, asset text search, asset move, job status filters, and clip counts have no corresponding public contract. The profile contract now includes optional, nullable email and the Account page displays a verified value when available. The frontend gates those features in Cognito mode. The current job DTO omits script, voice, model, linked asset and completion time, so the hosted job details omit those values.

The existing local-mode clip delete action maps to recoverable trash, while its confirmation and toast describe deletion. Update that copy when exposing the trash lifecycle in the hosted UI. The hosted guard currently prevents the action.

## Stage one Gemini TTS smoke from localhost

The merged schema v2 dialogue editor and multi-speaker generation are available through the [local stack](../LOCAL_DEVELOPMENT.md#local-dialogue) in `NEXT_PUBLIC_AUTH_MODE=local`. The localhost Cognito opt-in below still uses the Sydney schema v1 Kore path. Hosted dialogue needs the [separate v2 preview wiring and acceptance](phase-4-dev-handoff.md#duration-based-dialogue-release).

The standard Cognito build remains read-only. The dev browser preview uses the existing estimate and admission routes and the reviewed Gemini 3.8 Flash TTS / Kore preset. The API owns price, credits, limits, authorization and model validation. There is no new browser provider integration.

1. Use the Sydney dev Cognito variables above in the local frontend environment. Set `NEXT_PUBLIC_DEV_TTS_PREVIEW=true`, start `pnpm --dir frontend dev`, and open exactly `http://localhost:3000`. The opt-in only permits POST to the two organization-scoped quote and job routes from this localhost origin. Project and asset writes remain blocked.
2. Complete the [Sydney provider and pricing preflight](phase-4-dev-handoff.md#run-one-paid-sydney-dev-smoke) before admission. Check the existing server rate card and database Gemini control. If the test organization already has credits, skip the example credit grant. Preserve the global paid flag as false and selector as disabled while staging.
3. Sign in as the approved dev customer. Enter a short synthetic line, leave the project unselected for the unfiled readback, and choose **Generate speech**. Confirm the maximum reservation and select **Queue job** once. Copy the accepted job UUID from Speak or **Settings → Jobs**. The pre-existing Worker gate can acknowledge an early queue delivery while paid execution is disabled, so the frontend can remain queued.
4. Use that UUID in the [one-job activation](phase-4-dev-handoff.md#select-and-execute-the-admitted-job). Skip the CLI step that admits a job. Verify the intended UUID is still ACCEPTED and within its dispatch deadline before selecting it and waking the queue. Check the rate-card date, active tier and quotas, and the approved ceiling before enabling the paid flag.
5. Follow the job in Speak or Settings, verify settlement and download the original WAV in Audio clips. Close the paid window using the [pause steps](phase-4-dev-handoff.md#pause-and-roll-back). Remove the localhost preview variable when finished.


### Evidence and troubleshooting

The first localhost run showed “About 2 credits” and reserved up to 3 credits when the operator chose **Queue job**. The approved selected job completed and published a verified WAV. See the [Sydney job evidence](phase-4-dev-handoff.md#verified-sydney-one-job-execution). On 2026-12-11 the operator confirmed audible playback and successful WAV download from the signed-in localhost frontend. The same asset is the candidate for the hosted S3 check.

| Symptom | Check |
| --- | --- |
| Models not available yet | Open the registered localhost URL and restart the frontend after setting the Cognito mode and preview opt-in. |
| No active pricing is available for this model | Verify dev pricing v1 and its validity window before quoting. |
| The speech provider is disabled or paused | Check the dev Gemini admission row and resolve any pause before enabling. |
| Queue job label invisible | Refresh the current frontend build. The dialog now uses a primary confirmation style, including on hover. |
| Job stays queued | Check its deadline and selected-job controls. Submit only the one authorized UUID using the runbook. |
| Completed clip missing | Refresh the list and check its project filter. Use the signed-in organization that submitted the job. |

## Preview library edits and MP3 on localhost

For the Sydney Cognito dev account, set these independent flags in the ignored `frontend/.env.local` and restart the frontend. Both require exactly `http://localhost:3000` and the Sydney dev API origin in the settings above. Leave both flags unset or false on Vercel.

```dotenv
NEXT_PUBLIC_DEV_LIBRARY_PREVIEW=true
NEXT_PUBLIC_DEV_MP3_PREVIEW=true
```

**Audio clips** shows New project, clip and project action menus, and the MP3 button. The library preview admits only the existing organization-scoped project and clip create, rename, archive, trash and restore routes that the UI uses. The backend continues to require owner authorization for those writes. MP3 uses the existing authorized WAV read and converts locally in the browser. Each flag works independently of the Gemini job preview.

The operator verified the preview against the Sydney frontend and database. **Speak → Takes** and **Audio clips** both offer MP3 download, Rename clip, and Move to recycle bin on active assets when the corresponding opt-ins are enabled. Follow the [production release checks](plans/frontend-asset-lifecycle.md#production-handoff) when preparing the hosted rollout.
