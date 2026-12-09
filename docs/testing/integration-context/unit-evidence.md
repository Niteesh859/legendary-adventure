# Authored unit snapshot

Source prefix `backend/tests/unit/unit_tests/`. Word sections refer to `backend/tests/unit/Unit Test Specifications.docx`. This inventory describes assertions in authored source. Passing execution is unverified. The dependency column records the Word fixture contract, and individual entries cite exact test declarations, import wiring and supporting units. Question IDs Q01–Q37 refer to the complete Word assumption block and the corresponding decision review.

| Section | Unit | Functions | Existing case IDs | Mocked dependencies | Integration coverage gaps | Unresolved assumptions |
|---|---|---|---|---|---|---|
| [01](#section-01) | Read the caller | `createReadCaller` | RC-01, RC-02, RC-03, RC-04, RC-05, RC-06, RC-07, RC-08, RC-09, RC-10, RC-11, RC-12 | Mocks: the standard fake req (without id), res and next. There is no database mock, because this unit must not need one. | Word §1 gap block below. G01 in the coverage inventory. | Q01 below. |
| [02](#section-02) | Find or create user | `createFindOrCreateUser` | FU-01, FU-02, FU-03, FU-04, FU-05, FU-06, FU-07, FU-08, FU-09, FU-10, FU-11, FU-12, FU-13 | Mocks: users and identity are objects of spy functions. All three users functions and identity.getEmail are spies in every test, so "not called" can be asserted. | Word §2 gap block below. G02 in the coverage inventory. | Q02 below. |
| [03](#section-03) | Check org access | `createCheckOrgAccess` | OA-01, OA-02, OA-03, OA-04, OA-05, OA-06, OA-07, OA-08, OA-09, OA-10 | Mocks: memberships.findWithOrg is a spy. The standard fake req carries user: { id: U2, orgId: O2, email: "ravi@example.com" } unless a case says otherwise. | Word §3 gap block below. G03 in the coverage inventory. | Q03 below. |
| [04](#section-04) | Validate the input | `validate` | VI-01, VI-02, VI-03, VI-04, VI-05, VI-06, VI-07, VI-08, VI-09, VI-10, VI-11, VI-12, VI-13, VI-14, VI-15 | Mocks: none beyond the standard fake req, res and next. | Word §4 gap block below. G04 in the coverage inventory. | Q04 below. |
| [05](#section-05) | Profile | `createProfileHandler` | PF-01, PF-02, PF-03, PF-04, PF-05, PF-06, PF-07 | Mocks: both repo functions are spies. req.user = { id: U2, orgId: O2, email: "ravi@example.com" }. | Word §5 gap block below. G05 in the coverage inventory. | Q05 below. |
| [06](#section-06) | Wallet | `createBalanceHandler`, `createLedgerHandler` | WL-01, WL-02, WL-04, WL-05, WL-06, WL-07, WL-08, WL-09, WL-10, WL-11, WL-12, WL-13 | Mocks: both wallet functions are spies. req.org = { id: O2, role: "OWNER" }. | Word §6 gap block below. G06 in the coverage inventory. | Q06 below. |
| [07](#section-07) | Projects | `createListProjectsHandler`, `createCreateProjectHandler`, `createUpdateProjectHandler` | PJ-01, PJ-02, PJ-03, PJ-04, PJ-05, PJ-06, PJ-07, PJ-08, PJ-09, PJ-10, PJ-11, PJ-12 | Mocks: all three projects functions are spies. req.org = { id: O2, role: "OWNER" }; req.user.id = U2. | Word §7 gap block below. G07 in the coverage inventory. | Q07 below. |
| [08](#section-08) | Catalog | `createCatalogHandler`, `createVoicesHandler` | CT-01, CT-02, CT-03, CT-04, CT-05, CT-06, CT-07, CT-08, CT-11, CT-09, CT-10 | Mocks: pricing.listRulesWithLatestPrice is a spy. req has no org, because these routes have none. | Word §8 gap block below. G08 in the coverage inventory. | Q08 below. |
| [09](#section-09) | Estimate | `createEstimator`, `normalizeInput`; `createEstimateHandler` | ES-01, ES-02, ES-04, ES-05, ES-06, ES-07, ES-08, ES-09, ES-10, ES-11, ES-12, ES-13, ES-14, ES-15, ES-16, ES-03, ES-17 | Mocks: pricing.findRuleWithLatestPrice and countTokens are spies. catalogFile is LIMITS = { models: { "mock-tts": { limits: { max_chars: 20, max_turns: 2, max_speakers: 1 } }, "mock-sfx": { limits: { max_chars: 20 } } } }. RULE_TTS = { id: R1, service: "tts", model: "mock-tts", enabled: true, billing_unit: "PER_OUTPUT_MINUTE", version: 2, credits_per_unit: 5, output_ms_per_input_token: 550 }. RULE_SFX = the same with service: "sfx", model: "mock-sfx" and output_ms_per_input_token: 800. Unless a case says otherwise: service: "tts", model: "mock-tts", input = INPUT_REQ, the rule lookup resolves RULE_TTS, countTokens returns 100. | Word §9 gap block below. G09 in the coverage inventory. | Q09 below. |
| [10](#section-10) | Submit job | `createSubmitJobHandler`, `computeRequestHash` | SJ-01, SJ-02, SJ-03, SJ-04, SJ-05, SJ-06, SJ-07, SJ-08, SJ-09, SJ-10, SJ-11, SJ-12, SJ-13, SJ-14, SJ-15, SJ-16, SJ-17, SJ-18, SJ-19, SJ-20, SJ-21, SJ-22, SJ-23, SJ-24, SJ-25, SJ-26, SJ-27 | Mocks: standard fake db and tx; every function above is a spy; clock.now() returns NOW; hashRequest returns "hash-1"; normalizeInput returns its input unchanged; catalogFile.voices = [{ id: "kore" }]. Unless a case says otherwise: req.idempotencyKey = KEY1; req.body = { service: "tts", model: "mock-tts", project_id: P1, input: INPUT_REQ, max_authorized_credits: "5" }; findByIdempotencyKey resolves null; jobs.countReconciling resolves 0; estimator.estimate resolves EST = { rule: { id: R1, version: 2 }, normalizedInput: INPUT_REQ, inputTokens: 100, estimatedOutputMs: 55000, credits: 5 }; projects.findActive resolves a row; tx.wallet.hold resolves true; tx.jobs.insert resolves { id: J15 }; queue.send and jobs.markDispatched resolve. | Word §10 gap block below. G10 in the coverage inventory. | Q10 below. |
| [11](#section-11) | Job status | `createGetJobHandler`, `createListJobsHandler` | JS-01, JS-02, JS-03, JS-04, JS-05, JS-06, JS-07, JS-13, JS-08, JS-09, JS-10, JS-11, JS-12 | Mocks: both jobs functions are spies. req.org.id = O2. ROW3 = { id: J3, service: "tts", model: "mock-tts", status: "FAILED", project_id: P1, normalized_input: { speakers: [{ name: "Speaker 1", voice_id: "kore", voice_kind: "builtin" }], turns: [{ speaker: "Speaker 1", text: "Seed line for job 3." }] }, reserved_credits: 3, charged_credits: null, safe_error_code: "GENERATION_FAILED", internal_error_code: "PROVIDER_REJECTED", asset_id: null, created_at: new Date("2026-12-08T10:00:00Z"), finished_at: new Date("2026-12-08T10:01:00Z") }. | Word §11 gap block below. G11 in the coverage inventory. | Q11 below. |
| [12](#section-12) | Assets | `createListAssetsHandler`, `createAssetUrlHandler`, `createMoveAssetHandler`, `createDeleteAssetHandler` | AS-01, AS-02, AS-03, AS-04, AS-05, AS-06, AS-07, AS-08, AS-09, AS-10, AS-11, AS-12, AS-13, AS-14, AS-15, AS-16 | Mocks: every function above is a spy; clock.now() returns NOW; config.urlTtlSeconds = 300; req.org.id = O2; the fake res also has a spy end. | Word §12 gap block below. G12 in the coverage inventory. | Q12 below. |
| [13](#section-13) | Admin | `createRequireAdmin`, `createGrantCreditsHandler`, `createNewPriceHandler`, `createSetModelEnabledHandler`, `grantCreditsBody`, `newPriceBody`, `setModelEnabledBody` | AD-01, AD-02, AD-03, AD-04, AD-05, AD-06, AD-07, AD-08, AD-09, AD-10, AD-11, AD-12, AD-13, AD-14, AD-15, AD-16, AD-17, AD-18, AD-19, AD-20, AD-21, AD-22 | Mocks: standard fake db and tx; every function above is a spy. req.user.id = UA. Grant defaults: req.idempotencyKey = KEY2; req.body = { org_id: O3, kind: "GRANT", amount: "50", reason_code: "BETA_GRANT", reason: "Welcome credits" }; tx.wallet.adjust resolves { available: 50, reserved: 0 }. Price defaults: req.params.ruleId = R1; req.body = { credits_per_unit: "6", output_ms_per_input_token: 550, provider_cost_micro_usd_per_unit: 10000, reason: "Price rise" }; getRule resolves { id: R1, service: "tts", billing_unit: "PER_OUTPUT_MINUTE" }; getMaxVersion resolves 2. | Word §13 gap block below. G13 in the coverage inventory. | Q13 below. |
| [14](#section-14) | Startup | `createBootstrap` | SU-01, SU-02, SU-03, SU-04, SU-05, SU-06, SU-07, SU-08, SU-09, SU-10, SU-11, SU-12 | Mocks: ssm.getParameters, readEnvFile, logger and the four factories are spies; each factory returns a distinct marker object. Unless a case says otherwise: env = { NODE_ENV: "production", CONFIG_PATH: "/film-assets/prod/api", JOB_QUEUE_URL: "https://sqs.example/jobs", ASSET_BUCKET: "film-assets-prod" }; ssm.getParameters resolves { DATABASE_URL: DB_URL }, where DB_URL = "postgres://<fixture-user>:<fixture-password>@db.example/app". | Word §14 gap block below. G14 in the coverage inventory. | Q14 below. |
| [15](#section-15) | Claim the job | `createClaimJob` | CJ-01, CJ-02, CJ-03, CJ-04, CJ-05, CJ-06, CJ-07, CJ-08, CJ-09 | Mocks: the standard fake db and tx; clock.now() returns NOW; newToken() returns TOK7; config.mainQueueArn = MAIN_ARN. Unless a case says otherwise: record = { eventSourceARN: MAIN_ARN, body: JSON.stringify({ job_id: J7 }) }, claim resolves JOB7, insert resolves { id: AT7 }. | Word §15 gap block below. G15 in the coverage inventory. | Q15 below. |
| [16](#section-16) | Authorize the call | `createAuthorizeCall` | AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07, AC-08, AC-09, AC-10, AC-11, AC-12, AC-13, AC-14, AC-15, AC-16, AC-17 | Mocks: standard fake db and tx; clock.now() returns NOW; settings.generationEnabled = true. Unless a case says otherwise: job = JOB7, attemptId = AT7, token = TOK7, stillOwned resolves true, getVersion resolves RULE = { provider: "mock", model: "mock-tts", enabled: true, billing_unit: "PER_OUTPUT_MINUTE", provider_cost_micro_usd_per_unit: 10000 }, reserve resolves true. | Word §16 gap block below. G16 in the coverage inventory. | Q16 below. |
| [17](#section-17) | Call the provider | `createCallProvider` | CP-01, CP-02, CP-03, CP-04, CP-05, CP-06, CP-07, CP-08, CP-09, CP-10, CP-11, CP-12 | Mocks: the three adapters are objects with a spy generate. Timing cases use fake timers and providerTimeoutMs: 1000. Unless a case says otherwise: provider: "mock", model: "mock-tts", input is INPUT2 after the voice swap (Narrator's voice_id is "mock-voice-0001"), and mock.generate resolves AUDIO_OK = { audio: Buffer.from("abc"), mime_type: "audio/wav", duration_ms: 70000, provider_request_id: "mock-req-2", usage: { input_tokens: 100, output_ms: 70000 } }. | Word §17 gap block below. G17 in the coverage inventory. | Q17 below. |
| [18](#section-18) | Store the audio | `createStoreAudio` | SA-01, SA-02, SA-03, SA-04, SA-05, SA-06, SA-07, SA-08, SA-09, SA-10, SA-11 | Mocks: storage.putIfAbsent, measureDurationMs and sleep are spies. Unless a case says otherwise: orgId = O2, jobId = J2, attemptId = AT2, audio = Buffer.from("abc"), mimeType = "audio/wav", providerRequestId = "mock-req-2", usage = { input_tokens: 100, output_ms: 70000 }, measureDurationMs returns 70000, every write resolves. DIR = "org/" + O2 + "/jobs/" + J2 + "/attempts/" + AT2. ABC_SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad". | Word §18 gap block below. G18 in the coverage inventory. | Q18 below. |
| [19](#section-19) | Finish the job | `createFinishJob` | FJ-01, FJ-02, FJ-03, FJ-04, FJ-05, FJ-06, FJ-07, FJ-08, FJ-09, FJ-10, FJ-11, FJ-12, FJ-13, FJ-14, FJ-15, FJ-16, FJ-17 | Mocks: standard fake db and tx; clock.now() returns NOW. Unless a case says otherwise: jobId = J1, attemptId = AT1, token = TOK1, providerRequestId = "mock-req-1", usage = { input_tokens: 100, output_ms: 90000 }, stored = { audioKey: KEY, manifestKey: MKEY, bytes: 4320000, checksumSha256: ABC_SHA, durationMs: 90000, mimeType: "audio/wav" }; lockOwned resolves JOB1 = { id: J1, org_id: O2, project_id: P1, service: "tts", reserved_credits: 8, pricing_rule_id: R1, pricing_version: 1, normalized_input: INPUT }; getVersion resolves { billing_unit: "PER_OUTPUT_MINUTE", credits_per_unit: 4, provider_cost_micro_usd_per_unit: 8000 }; attempts.get resolves { budget_month: "2026-12-01", exposure_micro_usd: 14667 }; assets.insert resolves { id: AS1 }. | Word §19 gap block below. G19 in the coverage inventory. | Q19 below. |
| [20](#section-20) | Or fail and refund | `createFailAndRefund` | FR-01, FR-02, FR-03, FR-04, FR-05, FR-06, FR-07, FR-08, FR-09, FR-10, FR-11, FR-12, FR-13, FR-14 | Mocks: standard fake db and tx; clock.now() returns NOW. Unless a case says otherwise: jobId = J3, attemptId = AT3, token = TOK3, internalCode = "PROVIDER_REJECTED"; lockOwned resolves { id: J3, org_id: O2, reserved_credits: 3 }; attempts.get resolves { phase: "SUBMITTING", budget_month: "2026-12-01", exposure_micro_usd: 4584 }. | Word §20 gap block below. G20 in the coverage inventory. | Q20 below. |
| [21](#section-21) | Or mark as unknown | `createMarkUnknown` | MU-01, MU-02, MU-03, MU-04, MU-05, MU-06, MU-07, MU-08, MU-09, MU-10 | Mocks: standard fake db; tx also carries spies for wallet.release, wallet.settle, ledger.insert, budgets.release, budgets.settle, jobs.markFailed and jobs.markCompleted, so "not called" can be asserted. clock.now() returns NOW. Unless a case says otherwise: jobId = J6, attemptId = AT6, token = TOK6, failureCode = "STORAGE_FAILED"; lockOwned resolves { id: J6, org_id: O2, reserved_credits: 2 }. | Word §21 gap block below. G21 in the coverage inventory. | Q21 below. |
| [22](#section-22) | Look at the job (dead letter) | `createLookAtJob` | LJ-01, LJ-02, LJ-03, LJ-04, LJ-05, LJ-06, LJ-07, LJ-08, LJ-09, LJ-10, LJ-11, LJ-12 | Mocks: jobs.findWithAttempt and logger are spies; clock.now() returns NOW; config.dlqArn = DLQ_ARN. Unless a case says otherwise: record = { eventSourceARN: DLQ_ARN, body: JSON.stringify({ job_id: J13 }) }. | Word §22 gap block below. G22 in the coverage inventory. | Q22 below. |
| [23](#section-23) | Fail and refund (dead letter) | `createDlqFailAndRefund` | DF-01, DF-02, DF-03, DF-04, DF-05, DF-06, DF-07, DF-08, DF-09, DF-10 | Mocks: standard fake db and tx; clock.now() returns NOW. Unless a case says otherwise: jobId = J16; failIfAbandoned resolves { id: J16, org_id: O2, reserved_credits: 2, current_attempt_id: null }. | Word §23 gap block below. G23 in the coverage inventory. | Q23 below. |
| [24](#section-24) | Resend waiting jobs | `createResendWaiting` | RW-01, RW-02, RW-03, RW-04, RW-05, RW-06, RW-07, RW-08, RW-09 | Mocks: all four are spies; clock.now() returns NOW; settings.generationEnabled = true; config = { batchSize: 10, resendCooldownMs: 120000 }. Unless a case says otherwise: listWaiting resolves [{ id: J14 }], touchDispatch resolves true, queue.send resolves. | Word §24 gap block below. G24 in the coverage inventory. | Q24 below. |
| [25](#section-25) | Close overdue jobs | `createCloseOverdue` | CO-01, CO-02, CO-03, CO-04, CO-05, CO-06, CO-07, CO-08, CO-09 | Mocks: standard fake db and tx, where db.commitCount counts the transactions that committed; tx also carries spies for budgets.release, budgets.commitHeld and attempts.get. clock.now() returns NOW; config.batchSize = 10. Unless a case says otherwise: listOverdue resolves [{ id: J13 }]; failIfAccepted resolves { id: J13, org_id: O2, reserved_credits: 2 }. | Word §25 gap block below. G25 in the coverage inventory. | Q25 below. |
| [26](#section-26) | Expired leases | `createExpiredLeases` | EL-01, EL-02, EL-03, EL-04, EL-05, EL-06, EL-07, EL-08, EL-09, EL-10, EL-11, EL-12, EL-13, EL-14 | Mocks: standard fake db (with db.commitCount) and tx, which also carries spies for the budgets functions; clock.now() returns NOW; config.batchSize = 10. STUCK12 = listExpiredLeases resolves [{ id: J12 }], takeExpired resolves { id: J12, org_id: O2, reserved_credits: 2, dispatch_deadline: <NOW + 10 minutes>, current_attempt_id: AT12 }, attempts.get resolves { id: AT12, phase: "PREPARED" }. STUCK11 = the same for J11 and AT11 with phase: "SUBMITTING". | Word §26 gap block below. G26 in the coverage inventory. | Q26 below. |
| [27](#section-27) | Settle unknown jobs | `createSettleUnknown` | SK-01, SK-02, SK-03, SK-04, SK-05, SK-06, SK-07, SK-08, SK-09, SK-10, SK-11, SK-12, SK-13, SK-14, SK-15, SK-16, SK-17, SK-18 | Mocks: standard fake db (with db.commitCount) and tx, which also carries a spy budgets.release; finishJob is a spy resolving { outcome: "COMPLETED" }; clock.now() returns NOW; config.batchSize = 10. DIR10 = "org/" + O7 + "/jobs/" + J10 + "/attempts/" + AT10. MAN = { job_id: J10, attempt_id: AT10, checksum_sha256: ABC_SHA, mime_type: "audio/wav", bytes: 3, duration_ms: 70000, provider_request_id: "mock-req-10", usage: { input_tokens: 100, output_ms: 70000 } }. Unless a case says otherwise: listReconciling resolves [{ id: J10, org_id: O7, current_attempt_id: AT10, resolution_deadline: <NOW - 60 minutes>, reserved_credits: 3 }]; getObject resolves null for every key; failIfReconciling resolves that job; attempts.get resolves { id: AT10, budget_month: "2026-12-01", exposure_micro_usd: 4584 }. "With a receipt" means getObject resolves the JSON text of MAN for the manifest key and Buffer.from("abc") for the audio key. | Word §27 gap block below. G27 in the coverage inventory. | Q27 below. |
| [28](#section-28) | Delete files | `createDeleteFiles` | DL-01, DL-02, DL-03, DL-04, DL-05, DL-06, DL-07, DL-08, DL-09, DL-10, DL-11, DL-12, DL-13, DL-14 | Mocks: all are spies; assets has no function that removes a row; clock.now() returns NOW; config.batchSize = 10. CLIP = { id: AS2, media_type: "audio", s3_key: "org/x/jobs/y/attempts/z/audio.wav", details: { duration_ms: 70000 } }. VOICE = { id: V1, media_type: "voice", s3_key: "org/x/voices/sample.wav", details: { provider_voice_id: "mock-voice-0001", name: "Narrator" } }. Unless a case says otherwise: listDeletionPending resolves [CLIP]; every deletion resolves; markDeleted resolves true. | Word §28 gap block below. G28 in the coverage inventory. | Q28 below. |
| [29](#section-29) | Check balances | `createCheckBalances` | CB-01, CB-02, CB-03, CB-06, CB-07, CB-08, CB-09 | Mocks: all are spies. GOOD = { org_id: O2, available: "70", reserved: "8", ledger_available: "70", ledger_reserved: "8", held_by_jobs: "8" }. Unless a case says otherwise: listBalanceChecks resolves [GOOD]. | Word §29 gap block below. G29 in the coverage inventory. | Q29 below. |
| [30](#section-30) | Startup | `createWorkerBootstrap`; `createWorkerHandler` | WS-01, WS-02, WS-03, WS-12, WS-15, WS-04, WS-05, WS-06, WS-07, WS-08, WS-09, WS-10, WS-11, WS-13, WS-14 | Mocks: every function is a spy; each factory returns a distinct marker; createProviders returns { mock, gemini, openrouter }; listEnabledProviders resolves ["mock", "gemini", "openrouter"]. config = { mainQueueArn: MAIN_ARN, dlqArn: DLQ_ARN }. Unless a case says otherwise: env = { NODE_ENV: "production", CONFIG_PATH: "/film-assets/prod/worker", JOB_QUEUE_URL: "https://sqs.example/jobs", ASSET_BUCKET: "film-assets-prod" }; ssm.getParameters resolves { DATABASE_URL: DB_URL, GEMINI_API_KEY: "<fixture-gemini-key>", OPENROUTER_API_KEY: "<fixture-openrouter-key>" } with DB_URL = "postgres://<fixture-user>:<fixture-password>@db.example/app". MAIN_EVENT = { Records: [{ messageId: "m1", eventSourceARN: MAIN_ARN, body: JSON.stringify({ job_id: J7 }) }] }. DLQ_EVENT = the same with DLQ_ARN. TICK = { source: "aws.events", "detail-type": "Scheduled Event" }. | Word §30 gap block below. G30 in the coverage inventory. | Q30 below. |
| [31](#section-31) | Central error handler | `createErrorHandler` | EH-01, EH-02, EH-03, EH-04, EH-05, EH-06, EH-07, EH-08, EH-09 | Mocks: the standard fake req, res (with headersSent: false) and next; logger with spies error and warn. | Word §31 gap block below. G31 in the coverage inventory. | Q31 below. |
| [32](#section-32) | Token counter | `countTokens` | TK-01, TK-02, TK-03, TK-04, TK-05, TK-06, TK-07 | Mocks: none. | Word §32 gap block below. G32 in the coverage inventory. | Q32 below. |
| [33](#section-33) | Audio length measurement | `measureDurationMs` | MD-01, MD-02, MD-03, MD-04, MD-05, MD-06, MD-07, MD-08 | Mocks: none. | Word §33 gap block below. G33 in the coverage inventory. | Q33 below. |
| [34](#section-34) | Provider adapters | `createGeminiAdapter`, `createOpenRouterAdapter`, `ProviderRejectedError`, `ProviderNotFoundError` | PA-01, PA-02, PA-03, PA-04, PA-05, PA-06, PA-07, PA-08, PA-09, PA-10, PA-11, PA-12 | Mocks: http is a spy. OK is, for each adapter, a 200 answer in that provider's own format carrying a small audio payload and a request id. REQ = { model: "mock-tts", speakers: [{ name: "Maya", voice: "kore" }], turns: [{ speaker: "Maya", text: "Hello there." }] }. apiKey = "<synthetic-api-key>". | Word §34 gap block below. G34 in the coverage inventory. | Q34 below. |
| [35](#section-35) | Run a job | `createRunJob` | RJ-01, RJ-02, RJ-03, RJ-04, RJ-05, RJ-06, RJ-07, RJ-08, RJ-09, RJ-10, RJ-11, RJ-12, RJ-13, RJ-14, RJ-15 | Mocks: all seven steps are spies. HAPPY = claimJob resolves { outcome: "CLAIMED", job: JOB7, attemptId: AT7, token: TOK7 }; authorizeCall resolves { outcome: "AUTHORIZED", provider: "mock", model: "mock-tts", input: INPUT }; callProvider resolves { outcome: "AUDIO", audio: Buffer.from("abc"), mimeType: "audio/wav", durationMs: 70000, providerRequestId: "mock-req-7", usage: {} }; storeAudio resolves STORED7 = { outcome: "STORED", audioKey: "k", manifestKey: "m", bytes: 3, checksumSha256: ABC_SHA, durationMs: 70000, mimeType: "audio/wav" }; finishJob resolves { outcome: "COMPLETED", assetId: AS1, chargedCredits: 6 }; failAndRefund resolves { outcome: "FAILED" }; markUnknown resolves { outcome: "RECONCILING" }. Each case starts from HAPPY and changes one step. | Word §35 gap block below. G35 in the coverage inventory. | Q35 below. |
| [36](#section-36) | Handle a dead letter | `createHandleDeadLetter` | HD-01, HD-02, HD-03, HD-04, HD-05 | Mocks: both steps are spies. Unless a case says otherwise: lookAtJob resolves { outcome: "FAIL_AND_REFUND", job: { id: J16 }, attempt: null }; dlqFailAndRefund resolves { outcome: "FAILED" }. | Word §36 gap block below. G36 in the coverage inventory. | Q36 below. |
| [37](#section-37) | Run maintenance | `createRunMaintenance` | RM-01, RM-02, RM-03, RM-04, RM-05, RM-06, RM-07 | Mocks: the six checks are spies resolving a small summary object each; metrics.count and logger.error are spies. | Word §37 gap block below. G37 in the coverage inventory. | Q37 below. |

## Section 01

**Read the caller.** `backend/tests/unit/unit_tests/api/01-read-caller.test.ts`. Assumed modules under `backend/src` `api/middleware/readCaller.ts`. Word §1: 12 cases and 22 runs. Source has 12 declarations and 22 expanded runs. Related dependencies Gateway adapter, §2.

### Assumed contract and dependencies

````text
Unit: createReadCaller({ nodeEnv }) returns an Express middleware (req, res, next).
Claims location: req.apiGateway.event.requestContext.authorizer.jwt.claims.
Dev header: x-dev-user, read from req.headers.
Success: sets req.id and req.caller, calls next() once with no arguments, and sends no response.
Failure: sends status 401 with the standard error body and never calls next.
Mocks: the standard fake req (without id), res and next. There is no database mock, because this unit must not need one.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 46 | 1 | RC-01 readCaller: normal AWS request -> caller from claims, next() once |
| 55 | 1 | RC-02 readCaller: every request -> req.id matches /^req_.+/ |
| 63 | 1 | RC-03 readCaller: two separate requests -> different ids |
| 71 | 1 | RC-04 readCaller: no identity at all -> 401 UNAUTHENTICATED with request_id = req.id |
| 79 | 1 | RC-05 readCaller: dev header in development -> caller { devUserId } |
| 88 | 1 | RC-06 readCaller: dev header in production -> 401 UNAUTHENTICATED |
| 95 | 1 | RC-07 readCaller: claims and dev header in production -> claims win, no devUserId |
| 103 | 1 | RC-08 readCaller: claims and dev header in development -> header ignored |
| 112 | 6 | RC-09 readCaller: claims with %s -> 401 UNAUTHENTICATED |
| 129 | 5 | RC-10 readCaller: %s undefined -> 401 UNAUTHENTICATED without throwing |
| 146 | 2 | RC-11 readCaller: %s dev header -> 401 UNAUTHENTICATED |
| 156 | 1 | RC-12 readCaller: extra claim keys -> caller keys exactly issuer, authSub |

### Not reachable by unit tests

````text
Token verification. It is done by API Gateway, not by this code.
The request id appearing in later log lines. That belongs to the logger's tests.
Whether the real Lambda adapter puts the claims where this spec assumes. Needs one integration test.
````

### Assumptions awaiting confirmation

````text
Claims location: req.apiGateway.event... depends on the Lambda-to-Express adapter in use. Not confirmed for the adapter this project will choose.
Local caller shape: { devUserId }. The task map says the header carries a user id but gives no shape.
Both present locally (RC-08): claims win.
Invalid dev id: a non-blank but malformed x-dev-user passes through here and is rejected by Find or create user (FU-09).
````

## Section 02

**Find or create user.** `backend/tests/unit/unit_tests/api/02-find-or-create-user.test.ts`. Assumed modules under `backend/src` `api/middleware/findOrCreateUser.ts`. Word §2: 13 cases and 18 runs. Source has 14 declarations and 18 expanded runs. Related dependencies §1, PostgreSQL/Cognito.

### Assumed contract and dependencies

````text
Unit: createFindOrCreateUser({ users, identity }) returns an Express middleware (req, res, next).
users.findByIssuerSub(issuer, authSub) resolves a row { id, org_id, email, is_active } or null.
users.findById(id) resolves the same row shape or null. Used only for a local caller.
users.createWithPersonalOrg({ issuer, authSub, email }) inserts the four rows in one transaction and resolves the new user row. It rejects with uniqueViolation when another request created the user first.
identity.getEmail(accessToken) asks Cognito and resolves the email string.
Access token: taken from req.headers.authorization, format Bearer <token>.
Input: req.caller as set by Read the caller: { issuer, authSub } or { devUserId }.
Success: sets req.user = { id, orgId, email } and calls next() once with no arguments.
Mocks: users and identity are objects of spy functions. All three users functions and identity.getEmail are spies in every test, so "not called" can be asserted.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 58 | 1 | FU-01 findOrCreateUser: returning user -> req.user attached, next() once |
| 70 | 1 | FU-02 findOrCreateUser: returning user -> one read only, no Cognito, no create |
| 80 | 1 | FU-03 findOrCreateUser: suspended user -> 403 USER_SUSPENDED |
| 90 | 1 | FU-04 findOrCreateUser: first login -> email from Cognito, account created and attached |
| 105 | 1 | FU-05 findOrCreateUser: lost the create race -> re-reads and attaches the winner's row |
| 118 | 1 | FU-06 findOrCreateUser: race but re-read finds nothing -> next(Error) |
| 130 | 1 | FU-07 findOrCreateUser: local developer -> looked up by id and attached |
| 142 | 1 | FU-08 findOrCreateUser: local id matching no user -> 401 UNAUTHENTICATED, nothing created |
| 153 | 3 | FU-09 findOrCreateUser: malformed local id %j -> 401 UNAUTHENTICATED, no lookup |
| 164 | 1 | FU-10 findOrCreateUser: suspended local user -> 403 USER_SUSPENDED |
| 178 | 2 | FU-11 findOrCreateUser: %s -> no create, next(Error) |
| 192 | 2 | FU-12 findOrCreateUser: first login with authorization %s -> 401 UNAUTHENTICATED |
| 207 | 1 | FU-13 (row 1) findOrCreateUser: findByIssuerSub fails -> next(same dbError) |
| 217 | 1 | FU-13 (row 2) findOrCreateUser: createWithPersonalOrg fails with dbError -> next(same dbError), no re-read |

### Not reachable by unit tests

````text
The four inserts being all-or-nothing. That is inside createWithPersonalOrg and needs a real Postgres.
The unique index on (issuer, auth_sub) actually refusing the second insert.
The new wallet starting at 0 available and 0 held, and the org being named after the email. Both are set inside the repo function.
The real Cognito call and its response format.
````

### Assumptions awaiting confirmation

````text
Email source: identity.getEmail(accessToken) with the token from the authorization header. The task map says "using the access token" but not how the Lambda obtains it.
Unknown local user (FU-08): 401 UNAUTHENTICATED, and no account is created. The task map does not cover this case.
Local id format (FU-09): must be a UUID, checked here before any database call.
First login without a token (FU-12): 401 UNAUTHENTICATED. In AWS this cannot happen, because API Gateway has already required the token.
Race re-read finds nothing (FU-06): treated as an unexpected error (500), not retried.
````

## Section 03

**Check org access.** `backend/tests/unit/unit_tests/api/03-check-org-access.test.ts`. Assumed modules under `backend/src` `api/middleware/checkOrgAccess.ts`. Word §3: 10 cases and 15 runs. Source has 10 declarations and 15 expanded runs. Related dependencies §2, tenant repositories.

### Assumed contract and dependencies

````text
Unit: createCheckOrgAccess({ memberships }) returns an Express middleware (req, res, next).
memberships.findWithOrg(orgId, userId) resolves { role, is_active, org_is_active } or null when the caller has no membership row for that org (including when the org does not exist).
Input: req.params.orgId and req.user.id.
Success: sets req.org = { id, role } and calls next() once with no arguments.
Mocks: memberships.findWithOrg is a spy. The standard fake req carries user: { id: U2, orgId: O2, email: "ravi@example.com" } unless a case says otherwise.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 40 | 1 | OA-01 checkOrgAccess: active member -> req.org attached, next() once |
| 52 | 1 | OA-02 checkOrgAccess: route without an org -> skipped, next() once |
| 60 | 5 | OA-03 checkOrgAccess: invalid org id %j -> 404 NOT_FOUND, no database read |
| 71 | 1 | OA-04 checkOrgAccess: stranger -> 403 FORBIDDEN with fixed message |
| 84 | 1 | OA-05 checkOrgAccess: removed member -> 403 FORBIDDEN |
| 94 | 1 | OA-06 checkOrgAccess: stranger, missing org, removed member -> identical answers |
| 113 | 1 | OA-07 checkOrgAccess: member of a suspended org -> 403 ORG_SUSPENDED |
| 123 | 1 | OA-08 checkOrgAccess: removed member of a suspended org -> 403 FORBIDDEN, not ORG_SUSPENDED |
| 132 | 2 | OA-09 checkOrgAccess: stored role %s -> copied unchanged |
| 140 | 1 | OA-10 checkOrgAccess: database failure -> next(same dbError) |

### Not reachable by unit tests

````text
The query joining memberships to organizations and returning the right row. Needs a real Postgres.
That every route under /v1/orgs/:orgId really has this middleware mounted. Needs a route-level test.
That later tasks use req.org.id and never the raw URL value. Checked in each task's own section.
````

### Assumptions awaiting confirmation

````text
Skip rule: the middleware skips when req.params.orgId is undefined. If it is instead mounted only on the org router, OA-02 is dropped.
Role values: "MEMBER" is used as a second role in OA-05, OA-08 and OA-09. The task map only shows "OWNER"; take the real list from the migration.
Order of checks (OA-08): membership is checked before the org's status, so only members can learn that an org is suspended.
FORBIDDEN message: the exact text from the task map example is asserted in OA-04.
````

## Section 04

**Validate the input.** `backend/tests/unit/unit_tests/api/04-validate.test.ts`. Assumed modules under `backend/src` `api/middleware/validate.ts`. Word §4: 15 cases and 29 runs. Source has 16 declarations and 29 expanded runs. Related dependencies §1–3, Express routes and Zod.

### Assumed contract and dependencies

````text
Unit: validate({ params?, query?, body?, requireIdempotencyKey? }) returns an Express middleware (req, res, next). Each of the first three is a Zod schema.
Success: replaces req.params and req.body with the parsed values and puts the parsed query on req.validatedQuery (Express 5 does not allow req.query to be replaced), for every part that has a schema; sets req.idempotencyKey when a key is required, and calls next() once with no arguments.
Failure: status 400, error.code "VALIDATION_FAILED", error.message in the form <field path>: <reason>, error.request_id. next is not called.
Header: the key is read from req.headers["idempotency-key"].
Fixture schemas (defined in the test file, not the real route schemas): BODY = z.object({ name: z.string().min(1).max(200) }).strict(); QUERY = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).strict(); PARAMS = z.object({ projectId: z.string().uuid() }).strict(); NESTED = z.object({ input: z.object({ turns: z.array(z.object({ text: z.string().min(1) })) }) }).strict().
Mocks: none beyond the standard fake req, res and next.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 39 | 1 | VI-01 validate: valid body -> next() once, body kept |
| 47 | 2 | VI-02 validate: query with %s -> validatedQuery.limit is a number |
| 60 | 1 | VI-03 validate: empty project name -> 400 VALIDATION_FAILED, message starts with 'name:' |
| 68 | 1 | VI-04 validate: unknown body field -> 400 naming 'color' |
| 79 | 1 | VI-05 validate: unknown query field -> 400 naming 'page' |
| 90 | 4 | VI-06 validate: limit %j -> 400, message starts with 'limit:' |
| 101 | 1 | VI-07 (row 1) validate: projectId 'not-a-uuid' -> 400, message starts with 'projectId:' |
| 112 | 1 | VI-07 (row 2) validate: projectId P1 -> next() once |
| 119 | 1 | VI-08 validate: creating route with a key -> next(), req.idempotencyKey set |
| 129 | 3 | VI-09 validate: creating route with key %s -> 400 naming Idempotency-Key |
| 147 | 1 | VI-10 validate: non-creating route without a key -> next(), no idempotencyKey |
| 154 | 4 | VI-11 validate: name of %i characters -> accepted=%s |
| 171 | 5 | VI-12 validate: body is %s -> 400 VALIDATION_FAILED without throwing |
| 187 | 1 | VI-13 validate: error deep inside the body -> message starts with 'input.turns.1.text:' |
| 197 | 1 | VI-14 validate: params and body both wrong -> one answer, params reported first |
| 208 | 1 | VI-15 validate: part with no schema -> left alone |

### Not reachable by unit tests

````text
The real schema of each route. Each route's section tests its own schemas.
That every route actually declares schemas, and that every creating route sets requireIdempotencyKey. Needs a route-level test.
The exact wording after the field name, for example "must be between 1 and 200 characters". That text belongs to each route schema.
````

### Assumptions awaiting confirmation

````text
Factory shape: validate({ params, query, body, requireIdempotencyKey }). The task map only says each route declares Zod schemas.
Message format: <path>: <reason>, with nested paths joined by dots and array indexes as numbers. Only the first problem is reported.
Order of reporting (VI-14): parameters, then query, then body, then the header.
Where the key goes: req.idempotencyKey.
Property name: req.validatedQuery is a name chosen for this spec. The project is on Express 5, where req.query cannot be replaced.
````

## Section 05

**Profile.** `backend/tests/unit/unit_tests/api/05-profile.test.ts`. Assumed modules under `backend/src` `api/handlers/profile.ts`. Word §5: 7 cases and 9 runs. Source has 7 declarations and 9 expanded runs. Related dependencies §2–3, admin and membership reads.

### Assumed contract and dependencies

````text
Unit: createProfileHandler({ admins, memberships }) returns an Express handler (req, res, next).
admins.isActiveAdmin(userId) resolves true or false.
memberships.listActiveWithOrgs(userId) resolves rows { org_id, name, kind, role } for the user's active memberships, in no guaranteed order.
Ordering is done in the handler, so the tests supply rows in the wrong order on purpose.
Success: status 200 with { user: { id, email, is_admin }, organizations: [{ id, name, kind, role }] }.
Mocks: both repo functions are spies. req.user = { id: U2, orgId: O2, email: "ravi@example.com" }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 25 | 1 | PF-01 profile: Ravi opens the app -> 200 with personal org first |
| 40 | 2 | PF-02 profile: isActiveAdmin resolves %s -> is_admin equals it |
| 51 | 1 | PF-03 profile: several teams -> personal first, teams by name ignoring case |
| 65 | 1 | PF-04 profile: brand-new user -> one PERSONAL org |
| 73 | 1 | PF-05 profile: no active membership -> 200 with empty organizations |
| 81 | 1 | PF-06 profile: extra fields on user and rows -> nothing internal leaks |
| 95 | 2 | PF-07 profile: %s rejects with dbError -> next(dbError) |

### Not reachable by unit tests

````text
Leaving out switched-off memberships, and treating an inactive admin row as not an admin. Both are filters inside the queries.
That this route skips the org check. Covered by OA-02 and a route-level test.
````

### Assumptions awaiting confirmation

````text
Order of teams (PF-03): by name, A to Z, ignoring case. The task map only says the personal org comes first.
Suspended orgs: whether an org with is_active = false appears in the list is decided inside the query. The task map reads that column but does not say. Needs a decision before the integration test is written.
Where filtering happens: in the query, not in the handler.
````

## Section 06

**Wallet.** `backend/tests/unit/unit_tests/api/06-wallet.test.ts`. Assumed modules under `backend/src` `api/handlers/wallet.ts`. Word §6: 12 cases and 16 runs. Source has 12 declarations and 16 expanded runs. Related dependencies §2–4, credit accounts/ledger.

### Assumed contract and dependencies

````text
Units: createBalanceHandler({ wallet }) and createLedgerHandler({ wallet }), each returning an Express handler (req, res, next).
wallet.getAccount(orgId) resolves { available, reserved } or null.
wallet.listLedger(orgId, { beforeId, limit }) resolves ledger rows { id, kind, available_delta, reserved_delta, job_id, reason_code, created_at }, newest first, with ids below beforeId when it is given.
Input: req.org.id from the org check; req.validatedQuery = { limit, cursor? }, the query as parsed by validation.
Balance success: status 200 with { available, reserved }, both strings.
Ledger success: status 200 with { items: [...], next_cursor }, where next_cursor is a string or null.
Mocks: both wallet functions are spies. req.org = { id: O2, role: "OWNER" }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 36 | 1 | WL-01 balance: Ravi opens the Credits page -> 200 with string amounts |
| 45 | 2 | WL-02 balance: amounts as %s -> strings |
| 56 | 1 | WL-04 balance: new org with nothing -> 200 with zeros |
| 64 | 1 | WL-05 balance: wallet row missing -> next(Error) |
| 75 | 1 | WL-06 ledger: first page that is also the last -> next_cursor null |
| 86 | 1 | WL-07 ledger: following page -> cursor passed as beforeId |
| 97 | 1 | WL-08 ledger: extra row -> trimmed and next_cursor is last returned id |
| 105 | 3 | WL-09 ledger: %i rows with limit 2 -> page boundary |
| 120 | 1 | WL-10 ledger: a hold and a grant -> string deltas, job_id, ISO dates |
| 156 | 1 | WL-11 ledger: no movements yet -> 200 with empty page |
| 164 | 1 | WL-12 ledger: rows carry internal fields -> only public keys returned |
| 191 | 2 | WL-13 wallet: %s rejects with dbError -> next(dbError) |

### Not reachable by unit tests

````text
The query ordering rows newest first and returning only ids below the cursor.
That one org can never read another org's wallet at the SQL level. The unit tests only prove that req.org.id is what gets passed.
The limits on limit and the format of cursor. They belong to this route's validation schema, which is not fixed yet.
````

### Assumptions awaiting confirmation

````text
Meaning of next_cursor: the id of the last row returned, so the next page reads ids strictly below it. The task map says "its position" about the extra row; if the extra row's own id were used with a strictly-below read, that row would be skipped.
Ledger response names: items and next_cursor. Take the real names from API contract v0.
Ledger id type: a string in the answer, whatever the column type.
Missing wallet row (WL-05): an unexpected error (500), because every org gets a wallet when it is created.
Amounts beyond 2^53: not tested (WL-03 was removed), because schema.ts reads the columns with mode: "number" and digits are lost before this code sees the value. If the columns move to bigint or string mode, the case comes back.
Default and maximum limit: not stated in the task map, so no case asserts them.
````

## Section 07

**Projects.** `backend/tests/unit/unit_tests/api/07-projects.test.ts`. Assumed modules under `backend/src` `api/handlers/projects.ts`. Word §7: 12 cases and 22 runs. Source has 12 declarations and 22 expanded runs. Related dependencies §2–4, project SQL, §10 shared lock.

### Assumed contract and dependencies

````text
Units: createListProjectsHandler, createCreateProjectHandler and createUpdateProjectHandler, each taking { projects } and returning an Express handler (req, res, next).
projects.listWithCounts(orgId) resolves { projects: [{ id, name, description, is_archived, created_at, asset_count }], unfiled_count }, archived projects included.
projects.create({ orgId, name, createdBy }) resolves the new row. Rejects with uniqueViolation when an active project of the org already has that name.
projects.update(orgId, projectId, changes) resolves the updated row, or null when no row matches both ids. Rejects with uniqueViolation on a name clash.
Schemas (exported, tested directly in PJ-12): createProjectBody and updateProjectBody.
List success: 200 with { projects: [...], unfiled_count }. Create success: 201 with { id, name, description, is_archived, asset_count: 0 }. Update success: 200 with the project.
Mocks: all three projects functions are spies. req.org = { id: O2, role: "OWNER" }; req.user.id = U2.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 50 | 1 | PJ-01 listProjects: list with an archived project -> 200 with counts |
| 63 | 1 | PJ-02 listProjects: no projects yet -> 200 with empty list |
| 71 | 1 | PJ-03 listProjects: counts arrive as strings -> numbers in the answer |
| 87 | 1 | PJ-04 createProject: Ravi creates Teaser -> 201 with asset_count 0 |
| 105 | 1 | PJ-05 createProject: name used by an active project -> 409 PROJECT_NAME_TAKEN |
| 121 | 1 | PJ-06 updateProject: rename -> only name changed, 200 |
| 134 | 2 | PJ-07 updateProject: is_archived %s -> only is_archived changed, 200 |
| 151 | 1 | PJ-08 updateProject: rename and archive together -> both changed, 200 |
| 162 | 1 | PJ-09 updateProject: project not in this org -> 404 NOT_FOUND |
| 173 | 1 | PJ-10 updateProject: rename onto a taken name -> 409 PROJECT_NAME_TAKEN |
| 186 | 3 | PJ-11 projects: %s rejects with dbError -> next(dbError), not 409 |
| 207 | 8 | PJ-12 %s: safeParse(%j) -> success %s |

### Not reachable by unit tests

````text
The count query: that only active clips are counted, and that clips with no project land in unfiled_count.
The unique index on active project names per org, including how it treats upper and lower case and archived projects.
The update matching on both the project id and the org id.
````

### Assumptions awaiting confirmation

````text
List response names: projects and unfiled_count. Take the real names from API contract v0.
Update answer: 200 with the updated project. The task map does not show it.
Empty update body (PJ-12): rejected. At least one of name and is_archived is required.
Repeat of the same Idempotency-Key on create: not specified in the task map. As written, a repeat gets 409 PROJECT_NAME_TAKEN rather than the first 201. No case covers it until this is decided.
Order of the list: not stated, so no case asserts it.
````

## Section 08

**Catalog.** `backend/tests/unit/unit_tests/api/08-catalog.test.ts`. Assumed modules under `backend/src` `api/handlers/catalog.ts`. Word §8: 11 cases and 12 runs. Source has 11 declarations and 12 expanded runs. Related dependencies pricing history, static model data, §9.

### Assumed contract and dependencies

````text
Units: createCatalogHandler({ pricing, catalogFile }) and createVoicesHandler({ catalogFile }), each returning an Express handler (req, res, next).
pricing.listRulesWithLatestPrice() resolves one row per pricing rule: { id, service, model, billing_unit, enabled, version, credits_per_unit }, already joined to its newest price version.
catalogFile is a plain object passed in: { services: ["tts", "sfx"], models: { "<model>": { label, summary, limits } }, voices: [{ id, name, sample_url }] }. The tests pass a small fixture, not the real file.
Catalog success: 200 with { services: [{ service, enabled, models: [{ id, label, summary, billing_unit, credits_per_unit, limits, enabled }] }] }.
Voices success: 200 with { voices: [...] }.
Mocks: pricing.listRulesWithLatestPrice is a spy. req has no org, because these routes have none.
Fixture: FILE = { services: ["tts", "sfx"], models: { "mock-tts": { label: "Mock TTS", summary: "Test voice model", limits: { max_chars: 20000, max_turns: 200, max_speakers: 4 } }, "mock-tts-2": { label: "Mock TTS 2", summary: "Second test model", limits: { max_chars: 5000, max_turns: 50, max_speakers: 2 } }, "mock-sfx": { label: "Mock SFX", summary: "Test sound model", limits: { max_chars: 500 } } }, voices: [{ id: "kore", name: "Kore", sample_url: "https://cdn.example/voices/kore.wav" }, { id: "puck", name: "Puck", sample_url: "https://cdn.example/voices/puck.wav" }] }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 57 | 1 | CT-01 catalog: Speak page loads -> tts entry with label, limits and string price |
| 79 | 1 | CT-02 catalog: two services -> grouped tts then sfx |
| 92 | 1 | CT-03 catalog: one model on, one off -> service enabled, both listed |
| 104 | 1 | CT-04 catalog: every model of a service off -> service disabled, model listed |
| 116 | 1 | CT-05 catalog: row carries provider cost -> never in the answer |
| 141 | 2 | CT-06 catalog: credits_per_unit %j -> \"5\" |
| 147 | 1 | CT-07 catalog: priced model unknown to the file -> left out, no throw |
| 155 | 1 | CT-08 catalog: empty pricing table -> every service disabled with no models |
| 165 | 1 | CT-11 catalog: listRulesWithLatestPrice rejects with dbError -> next(dbError) |
| 177 | 1 | CT-09 voices: voice picker loads -> 200 with the file's voices |
| 192 | 1 | CT-10 voices: no pricing or asset repo given -> 200, no UUID voice ids |

### Not reachable by unit tests

````text
The query choosing the highest version per rule.
That the real catalog file has an entry for every model in pricing_rules. Needs a consistency test against the seed data.
That the sample links actually resolve.
Decisions confirmed
Switched-off models (CT-03, CT-04): listed, each model carrying enabled: true or false. This adds enabled to the model shape in the contract.
````

### Assumptions awaiting confirmation

````text
Service with no priced model (CT-08): still listed, with enabled: false and an empty models list. The list and order of services come from the catalog file.
Model missing from the file (CT-07): left out, not an error.
Voices answer: { voices: [{ id, name, sample_url }] }. Take the real field names from API contract v0.
Catalog file injection: the file is passed to the factory so tests can use a fixture.
````

### Decisions confirmed in the Word snapshot

````text
Switched-off models (CT-03, CT-04): listed, each model carrying enabled: true or false. This adds enabled to the model shape in the contract.
Assumptions awaiting confirmation
Service with no priced model (CT-08): still listed, with enabled: false and an empty models list. The list and order of services come from the catalog file.
Model missing from the file (CT-07): left out, not an error.
Voices answer: { voices: [{ id, name, sample_url }] }. Take the real field names from API contract v0.
Catalog file injection: the file is passed to the factory so tests can use a fixture.
````

## Section 09

**Estimate.** `backend/tests/unit/unit_tests/api/09-estimate.test.ts`. Assumed modules under `backend/src` `api/services/estimator.ts`, `api/handlers/estimate.ts`. Word §9: 17 cases and 28 runs. Source has 18 declarations and 28 expanded runs. Related dependencies §4, §8, §32, pricing SQL.

### Assumed contract and dependencies

````text
Units: createEstimator({ pricing, catalogFile, countTokens }) returns { estimate }; normalizeInput(service, input) is a pure function exported from the same module; createEstimateHandler({ estimator }) returns an Express handler.
estimator.estimate({ service, model, input }) resolves { rule, normalizedInput, inputTokens, estimatedOutputMs, credits } or rejects with an ApiError. inputTokens is what countTokens returned; Submit job saves it in the billing details of the job.
pricing.findRuleWithLatestPrice(service, model) resolves { id, service, model, enabled, billing_unit, version, credits_per_unit, output_ms_per_input_token } or null. It is the only database function this unit has.
countTokens(text) returns a whole number. The real one is characters / 4 rounded up (section 32); these tests pass a fake so each case controls the count.
Cleaning: each text is trimmed and every run of spaces, tabs and line breaks becomes one space.
Text that is counted: for TTS, the cleaned turn texts joined with a line break, speaker names not included. For SFX and BGM, the cleaned prompt.
Length: tokens x output_ms_per_input_token. Credits: length x credits_per_unit / 60000, rounded up, as a number; the handler writes it as a string in the answer. Per-item services: the flat credits_per_unit, and estimatedOutputMs is null.
Handler success: 200 with { estimated_credits, maximum_credits, estimated_output_ms }.
Mocks: pricing.findRuleWithLatestPrice and countTokens are spies. catalogFile is LIMITS = { models: { "mock-tts": { limits: { max_chars: 20, max_turns: 2, max_speakers: 1 } }, "mock-sfx": { limits: { max_chars: 20 } } } }. RULE_TTS = { id: R1, service: "tts", model: "mock-tts", enabled: true, billing_unit: "PER_OUTPUT_MINUTE", version: 2, credits_per_unit: 5, output_ms_per_input_token: 550 }. RULE_SFX = the same with service: "sfx", model: "mock-sfx" and output_ms_per_input_token: 800. Unless a case says otherwise: service: "tts", model: "mock-tts", input = INPUT_REQ, the rule lookup resolves RULE_TTS, countTokens returns 100.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 82 | 1 | ES-01 estimate: 100 tokens at 5 credits/minute -> 55000 ms, 5 credits |
| 90 | 1 | ES-02 estimate: rule lookup -> called with service and model, rule returned |
| 98 | 1 | ES-04 estimate: model switched off -> ApiError 409 MODEL_DISABLED |
| 104 | 1 | ES-05 estimate: untidy text -> cleaned before counting |
| 114 | 1 | ES-06 estimate: several turns -> texts joined with a line break |
| 124 | 3 | ES-07 estimate: over a limit (%s) -> ApiError 400 VALIDATION_FAILED |
| 134 | 3 | ES-08 estimate: at a limit (%s) -> resolves |
| 143 | 2 | ES-09 estimate: only white space (%j) -> ApiError 400 VALIDATION_FAILED |
| 156 | 1 | ES-10 estimate: sound effect -> prompt cleaned and counted |
| 169 | 4 | ES-11 estimate: %i tokens at 800 ms -> %i ms and %i credits (rounded up) |
| 188 | 1 | ES-12 estimate: Voice Design -> flat price, null length and tokens |
| 210 | 1 | ES-13 estimate: model that does not exist -> ApiError 400 starting \"model:\" |
| 216 | 1 | ES-14 estimate: read-only -> only the rule lookup is called, once |
| 223 | 1 | ES-15 estimate: same arguments twice -> deep-equal results |
| 234 | 3 | ES-16 estimate: %s -> rejects with a non-ApiError |
| 262 | 1 | ES-03 estimateHandler: estimate resolves -> 200 with string credits |
| 284 | 1 | ES-17 estimateHandler: ApiError(409 MODEL_DISABLED) -> standard error body |
| 296 | 1 | ES-17 estimateHandler: dbError -> next(dbError), no response |

### Not reachable by unit tests

````text
How close characters / 4 comes to what a provider really counts, above all for text that is not English.
The query picking the newest price version for the rule.
Whether the estimate matches what the provider later produces. The task map notes that a short description producing a long clip costs the platform the difference.
Decisions confirmed
Token rule: characters / 4, rounded up, the same function in Estimate and Submit job.
What is counted (ES-05, ES-06): only the cleaned turn texts, joined with a line break. Speaker names and voice ids are not counted.
````

### Assumptions awaiting confirmation

````text
max_chars: the total length of all cleaned turn texts together, not per turn.
Unknown model (ES-13): 400 VALIDATION_FAILED. The task map only covers a model that is switched off.
Per-item length: estimated_output_ms is null for Voice Design.
Credits per unit are whole numbers.
Per-minute rule with no ms value (ES-16): an unexpected error (500), because Admin refuses to create such a price.
````

### Decisions confirmed in the Word snapshot

````text
Token rule: characters / 4, rounded up, the same function in Estimate and Submit job.
What is counted (ES-05, ES-06): only the cleaned turn texts, joined with a line break. Speaker names and voice ids are not counted.
Assumptions awaiting confirmation
max_chars: the total length of all cleaned turn texts together, not per turn.
Unknown model (ES-13): 400 VALIDATION_FAILED. The task map only covers a model that is switched off.
Per-item length: estimated_output_ms is null for Voice Design.
Credits per unit are whole numbers.
Per-minute rule with no ms value (ES-16): an unexpected error (500), because Admin refuses to create such a price.
````

## Section 10

**Submit job.** `backend/tests/unit/unit_tests/api/10-submit-job.test.ts`. Assumed modules under `backend/src` `api/handlers/submitJob.ts`. Word §10: 27 cases and 39 runs. Source has 27 declarations and 39 expanded runs. Related dependencies §2–4, §9, §15, §24, wallet/ledger/project/queue.

### Assumed contract and dependencies

````text
Unit: createSubmitJobHandler({ db, jobs, estimator, normalizeInput, hashRequest, assets, projects, catalogFile, queue, clock, logger }) returns an Express handler. computeRequestHash is the real hash function, exported and tested directly in SJ-25.
Input: req.org.id, req.user.id, req.idempotencyKey, req.body = { service, model, project_id?, input, max_authorized_credits }.
jobs.findByIdempotencyKey(orgId, userId, key) resolves { id, status, reserved_credits, request_hash } or null. jobs.countReconciling(orgId) resolves how many of the org's jobs are parked as unknown; it is read after the authorization check and before the transaction.
assets.findActiveVoice(orgId, assetId) and projects.findActive(orgId, projectId) resolve a row or null.
Inside db.transaction, in this order: tx.wallet.hold(orgId, credits) resolves true, or false when available credits are too low; tx.jobs.insert({...}) resolves { id }, rejects with an ActiveJobLimitError when the trigger refuses a fifth active job, and with uniqueViolation when the same key was inserted by another request; tx.ledger.insert({...}).
After the commit: queue.send({ job_id }), then jobs.markDispatched(jobId, now).
Voice kind: a voice_id found in catalogFile.voices is built-in. Any other must be a UUID and is looked up as a designed voice. The kind is saved on each speaker as voice_kind.
Success: 202 with { job_id, status, reserved_credits }. A stored status of RECONCILING is sent as "PROCESSING".
Mocks: standard fake db and tx; every function above is a spy; clock.now() returns NOW; hashRequest returns "hash-1"; normalizeInput returns its input unchanged; catalogFile.voices = [{ id: "kore" }]. Unless a case says otherwise: req.idempotencyKey = KEY1; req.body = { service: "tts", model: "mock-tts", project_id: P1, input: INPUT_REQ, max_authorized_credits: "5" }; findByIdempotencyKey resolves null; jobs.countReconciling resolves 0; estimator.estimate resolves EST = { rule: { id: R1, version: 2 }, normalizedInput: INPUT_REQ, inputTokens: 100, estimatedOutputMs: 55000, credits: 5 }; projects.findActive resolves a row; tx.wallet.hold resolves true; tx.jobs.insert resolves { id: J15 }; queue.send and jobs.markDispatched resolve.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 119 | 1 | SJ-01 submitJob: Ravi presses Generate with defaults -> estimate once, 202 with ACCEPTED body |
| 132 | 1 | SJ-02 submitJob: defaults -> input cleaned and hash built from org, service, model, project, input |
| 149 | 1 | SJ-03 submitJob: defaults -> credits held with (O2, 5) |
| 156 | 1 | SJ-04 submitJob: defaults -> job row saved as ACCEPTED with a 30-minute dispatch deadline |
| 177 | 1 | SJ-05 submitJob: defaults -> RESERVE ledger row with its operation key and USER actor |
| 193 | 1 | SJ-06 submitJob: defaults -> hold, job and ledger row in one committed transaction, in order |
| 205 | 1 | SJ-07 submitJob: defaults -> queue message sent only after the commit |
| 217 | 1 | SJ-08 submitJob: defaults -> send time recorded with (J15, NOW) after queue.send resolved |
| 234 | 1 | SJ-09 submitJob: queue is down -> still 202, markDispatched not called, one warning logged |
| 245 | 1 | SJ-10 submitJob: send worked but recording the time failed -> still 202, next not called |
| 254 | 1 | SJ-11 submitJob: same click sent twice -> 202 with the first job's current status, nothing charged |
| 276 | 1 | SJ-12 submitJob: key reused for a different request -> 409 IDEMPOTENCY_CONFLICT |
| 290 | 1 | SJ-13 submitJob: model switched off -> 409 MODEL_DISABLED, nothing written or sent |
| 301 | 1 | SJ-14 submitJob: script with an active designed voice -> 202, speaker saved as designed |
| 316 | 2 | SJ-15 submitJob: designed voice that cannot be used ($row) -> 400 VALIDATION_FAILED on input.speakers.0.voice_id |
| 333 | 1 | SJ-16 submitJob: built-in voice -> no designed-voice lookup |
| 339 | 1 | SJ-17 submitJob: project missing, archived or in another org -> 400 VALIDATION_FAILED on project_id |
| 350 | 1 | SJ-18 submitJob: no project given -> no project lookup, projectId null in hash and job, 202 |
| 364 | 1 | SJ-19 submitJob: price rose since the estimate -> 409 AUTHORIZATION_TOO_LOW |
| 373 | 3 | SJ-20 submitJob: authorization boundary credits=$credits max=$max -> ok=$ok (compared as numbers) |
| 394 | 1 | SJ-21 submitJob: not enough credits -> 402 INSUFFICIENT_CREDITS, rolled back, nothing sent |
| 405 | 1 | SJ-22 submitJob: org already has 4 active jobs -> 409 ACTIVE_JOB_LIMIT_REACHED, rolled back |
| 415 | 2 | SJ-23 submitJob: same key arrives twice at once ($row) -> re-read answers as a repeat ($status) |
| 443 | 3 | SJ-24 submitJob: $row rejects with dbError -> next(dbError), no response, nothing sent |
| 471 | 5 | SJ-25 computeRequestHash: $row -> same hash: $same; 64-char lower-case hex |
| 511 | 3 | SJ-26 submitJob: org has $count unknown job(s) -> ok=$ok (limit is 2) |
| 533 | 1 | SJ-27 submitJob: repeat of a click whose job is RECONCILING -> 202 shown as PROCESSING |

### Not reachable by unit tests

````text
The conditional wallet update: that it only succeeds when available credits are high enough, and that two submits cannot both spend the last credits.
The trigger jobs_max_active_per_org, its per-org lock, and the rollback that returns the held credits when it refuses.
The unique index on (org, user, Idempotency-Key).
That a job whose queue message was lost is picked up by "Resend waiting jobs".
The real SQS call.
Decisions confirmed
Bad project (SJ-17): 400 VALIDATION_FAILED with a message starting project_id:, whether the project is archived, missing or in another org.
Limit of 2 unknown jobs (SJ-26): 409 UNKNOWN_JOB_LIMIT_REACHED, a new error code for the contract. Nothing is held.
Ledger actor (SJ-05): the RESERVE row carries actorType: "USER" and the user's id.
Unknown jobs (SJ-27): a stored status of RECONCILING is sent to the browser as PROCESSING.
````

### Assumptions awaiting confirmation

````text
Answer to a repeat (SJ-11): 202 with the job's current status, which may no longer be ACCEPTED.
Unknown-job limit under load: the count is read before the transaction, so two submits arriving together could both pass. Closing that gap needs a check in the database, like the trigger for active jobs.
Telling built-in from designed voices: by looking the id up in the catalog file. The request itself does not say which kind a voice is.
Recording the send time fails (SJ-10): still 202. The worst outcome is one extra queue message, which "Claim the job" ignores.
Same key at the same moment (SJ-23): the loser of the race re-reads the job and answers as a repeat.
````

### Decisions confirmed in the Word snapshot

````text
Bad project (SJ-17): 400 VALIDATION_FAILED with a message starting project_id:, whether the project is archived, missing or in another org.
Limit of 2 unknown jobs (SJ-26): 409 UNKNOWN_JOB_LIMIT_REACHED, a new error code for the contract. Nothing is held.
Ledger actor (SJ-05): the RESERVE row carries actorType: "USER" and the user's id.
Unknown jobs (SJ-27): a stored status of RECONCILING is sent to the browser as PROCESSING.
Assumptions awaiting confirmation
Answer to a repeat (SJ-11): 202 with the job's current status, which may no longer be ACCEPTED.
Unknown-job limit under load: the count is read before the transaction, so two submits arriving together could both pass. Closing that gap needs a check in the database, like the trigger for active jobs.
Telling built-in from designed voices: by looking the id up in the catalog file. The request itself does not say which kind a voice is.
Recording the send time fails (SJ-10): still 202. The worst outcome is one extra queue message, which "Claim the job" ignores.
Same key at the same moment (SJ-23): the loser of the race re-reads the job and answers as a repeat.
````

## Section 11

**Job status.** `backend/tests/unit/unit_tests/api/11-job-status.test.ts`. Assumed modules under `backend/src` `api/handlers/jobs.ts`. Word §11: 13 cases and 23 runs. Source has 16 declarations and 23 expanded runs. Related dependencies §2–4, §10, §19–27, job SQL.

### Assumed contract and dependencies

````text
Units: createGetJobHandler({ jobs }) and createListJobsHandler({ jobs }), each returning an Express handler.
jobs.findWithDetails(orgId, jobId) resolves one row or null. A row is { id, service, model, status, project_id, normalized_input, reserved_credits, charged_credits, safe_error_code, internal_error_code, asset_id, created_at, finished_at }; model and asset_id are joined in by the query.
jobs.list(orgId, { status, projectId, before, limit }) resolves rows of the same shape, newest first. before is { createdAt, id } or undefined.
Status sent to the browser: the stored status, except that RECONCILING is sent as "PROCESSING". One job: 200 with { id, service, model, status, project_id, summary, voices, reserved_credits, charged_credits, error_code, asset_id, created_at, finished_at }.
List: 200 with { items: [...], next_cursor }. Each item has the same shape as one job.
Summary: for TTS, <speaker>: <text> of the first turn; for SFX and BGM, the prompt. Cut to 80 characters, ending in "…" when cut.
Cursor: an opaque string that encodes the created_at and id of the last item returned.
Mocks: both jobs functions are spies. req.org.id = O2. ROW3 = { id: J3, service: "tts", model: "mock-tts", status: "FAILED", project_id: P1, normalized_input: { speakers: [{ name: "Speaker 1", voice_id: "kore", voice_kind: "builtin" }], turns: [{ speaker: "Speaker 1", text: "Seed line for job 3." }] }, reserved_credits: 3, charged_credits: null, safe_error_code: "GENERATION_FAILED", internal_error_code: "PROVIDER_REJECTED", asset_id: null, created_at: new Date("2026-12-08T10:00:00Z"), finished_at: new Date("2026-12-08T10:01:00Z") }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 121 | 1 | JS-01 getJob: browser polls a refused job -> 200 with the full safe job shape |
| 129 | 1 | JS-02 getJob: internal reason -> only the safe error code leaves the server |
| 143 | 1 | JS-03 getJob: unknown job -> 404 NOT_FOUND |
| 148 | 1 | JS-04 getJob: finished job -> charge as string, asset id, no error code |
| 164 | 2 | JS-05 getJob: reserved_credits as a $row -> sent as \"3\", nothing charged is null |
| 176 | 5 | JS-06 getJob: stored status $stored -> sent as $sent |
| 190 | 1 | JS-07 getJob: SFX input -> summary is the prompt and voices is empty |
| 198 | 1 | JS-07 getJob: first turn of 200 characters -> summary cut to 80 characters ending in … |
| 207 | 1 | JS-07 getJob: two turns -> summary built from the first turn only |
| 214 | 1 | JS-13 getJob: findWithDetails rejects with dbError -> next(dbError), no body |
| 229 | 1 | JS-08 listJobs: history with filters -> list asked for limit + 1, items in order, no cursor |
| 249 | 1 | JS-09 listJobs: history without filters -> filters undefined, limit + 1 |
| 260 | 1 | JS-10 listJobs: next page -> cursor carries created_at and id of the last item returned |
| 276 | 3 | JS-11 listJobs: unreadable cursor ($row) -> 400 VALIDATION_FAILED on cursor, list not called |
| 297 | 1 | JS-12 listJobs: list items -> same safe keys as one job, no internal code |
| 307 | 1 | JS-13 listJobs: list rejects with dbError -> next(dbError), no body |

### Not reachable by unit tests

````text
The query matching on both the job id and the org id, which is what makes another org's job a 404.
Newest-first ordering, the filters, and paging correctly when two jobs share the same created_at.
The joins that bring in the model name and the asset id.
Decisions confirmed
Unknown jobs (JS-06): RECONCILING is never sent. The browser sees PROCESSING and keeps polling. The same applies to list items.
````

### Assumptions awaiting confirmation

````text
Summary length: 80 characters, with "…" as the last one when cut. The task map shows only a short example.
List response names: items and next_cursor, and each item has the full single-job shape. Take the real names from API contract v0.
Cursor format: opaque. JS-10 only checks that what comes out of one page works as input to the next.
Limit: validated by the route schema; default and maximum are not in the task map.
````

### Decisions confirmed in the Word snapshot

````text
Unknown jobs (JS-06): RECONCILING is never sent. The browser sees PROCESSING and keeps polling. The same applies to list items.
Assumptions awaiting confirmation
Summary length: 80 characters, with "…" as the last one when cut. The task map shows only a short example.
List response names: items and next_cursor, and each item has the full single-job shape. Take the real names from API contract v0.
Cursor format: opaque. JS-10 only checks that what comes out of one page works as input to the next.
Limit: validated by the route schema; default and maximum are not in the task map.
````

## Section 12

**Assets.** `backend/tests/unit/unit_tests/api/12-assets.test.ts`. Assumed modules under `backend/src` `api/handlers/assets.ts`. Word §12: 16 cases and 25 runs. Source has 16 declarations and 25 expanded runs. Related dependencies §2–4, §7, §19, §28, S3 signing.

### Assumed contract and dependencies

````text
Units: createListAssetsHandler({ assets }), createAssetUrlHandler({ assets, signer, clock, config: { urlTtlSeconds } }), createMoveAssetHandler({ assets, projects }), createDeleteAssetHandler({ assets, clock }).
assets.list(orgId, { mediaType, projectId, service, search }) resolves rows { id, job_id, project_id, media_type, mime_type, details, created_at, job_service, job_normalized_input }, deleted assets already left out. projectId is an id, null for "no project", or undefined for no filter.
assets.findInOrg(orgId, assetId) resolves { id, s3_key, deletion_status, project_id, media_type } or null.
signer.signGetUrl(s3Key, expiresInSeconds) returns the signed link. It is a calculation only.
projects.findActive(orgId, projectId) resolves a row or null. assets.move(orgId, assetId, projectId) resolves the updated row, or null when no active asset matches.
assets.markDeletionPending(orgId, assetId, now) changes ACTIVE to DELETION_PENDING and resolves true if a row changed.
Answers: list 200 { items }; link 200 { url, expires_at }; move 200 with the asset; delete 204 with no body.
Clip item: { id, media_type, project_id, service, summary, duration_ms, voices, created_at }. Voice item: { id, media_type, name, language_code, gender, duration_ms, created_at }.
Mocks: every function above is a spy; clock.now() returns NOW; config.urlTtlSeconds = 300; req.org.id = O2; the fake res also has a spy end.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 125 | 1 | AS-01 listAssets: library opens -> clips listed by default, clip item built from details and job |
| 149 | 1 | AS-02 listAssets: designed voices asked for -> voice item without provider id or s3 key |
| 178 | 4 | AS-03 listAssets: query $query -> list filter $filter, the rest undefined |
| 198 | 1 | AS-04 listAssets: nothing in the library -> 200 { items: [] } |
| 216 | 1 | AS-05 assetUrl: Ravi presses Play -> link signed for the file with a 300 s life, expiry returned |
| 231 | 1 | AS-06 assetUrl: factory given no storage client -> still answers 200 (signing is a calculation) |
| 245 | 3 | AS-07 assetUrl: asset $row -> 404 NOT_FOUND, nothing signed |
| 265 | 1 | AS-08 moveAsset: clip into project P5 -> project checked, asset moved, 200 with P5 |
| 277 | 1 | AS-09 moveAsset: clip out of every project -> no project check, moved to null, 200 |
| 288 | 1 | AS-10 moveAsset: target project cannot be used -> 400 VALIDATION_FAILED on project_id, not moved |
| 297 | 1 | AS-11 moveAsset: clip is gone -> 404 NOT_FOUND |
| 309 | 1 | AS-12 deleteAsset: Ravi presses Delete -> marked DELETION_PENDING at NOW, 204 with no body |
| 320 | 1 | AS-13 deleteAsset: delete pressed twice -> 204, no second write |
| 328 | 1 | AS-14 deleteAsset: two deletes at the same moment (no row changed) -> 204 |
| 336 | 2 | AS-15 deleteAsset: asset $row -> 404 NOT_FOUND, not marked |
| 353 | 4 | AS-16 assets: $row rejects with dbError -> next(dbError), no success status |

### Not reachable by unit tests

````text
The list query: that deleted assets are left out, and that the project, service and search filters select the right rows.
That the signed link really works against S3 and really expires.
Every query matching on the org id as well as the asset id.
The worker removing the file later. That is "Delete files".
Decisions confirmed
Bad target project (AS-10): 400 VALIDATION_FAILED with a message starting project_id:, whether the project is archived, missing or in another org.
````

### Assumptions awaiting confirmation

````text
Query names: media_type, project_id (with "none" for no project), service and q. Take the real names from API contract v0.
Item shapes: the field names of clip and voice items are built from what the task map says each carries. The contract may name them differently.
Link life: 300 seconds. The task map says "a few minutes".
Delete answer: 204 with no body, both the first time and for a repeat.
Paging of the list: not mentioned in the task map, so not specified.
Moving a designed voice: the task map only speaks of moving clips. No case covers a voice.
````

### Decisions confirmed in the Word snapshot

````text
Bad target project (AS-10): 400 VALIDATION_FAILED with a message starting project_id:, whether the project is archived, missing or in another org.
Assumptions awaiting confirmation
Query names: media_type, project_id (with "none" for no project), service and q. Take the real names from API contract v0.
Item shapes: the field names of clip and voice items are built from what the task map says each carries. The contract may name them differently.
Link life: 300 seconds. The task map says "a few minutes".
Delete answer: 204 with no body, both the first time and for a repeat.
Paging of the list: not mentioned in the task map, so not specified.
Moving a designed voice: the task map only speaks of moving clips. No case covers a voice.
````

## Section 13

**Admin.** `backend/tests/unit/unit_tests/api/13-admin.test.ts`. Assumed modules under `backend/src` `api/handlers/admin.ts`. Word §13: 22 cases and 39 runs. Source has 24 declarations and 39 expanded runs. Related dependencies §2–4, §8–10, pricing/ledger/audit SQL.

### Assumed contract and dependencies

````text
Units: createRequireAdmin({ admins }) (middleware), createGrantCreditsHandler({ db, wallet }), createNewPriceHandler({ db }), createSetModelEnabledHandler({ db }). Body schemas grantCreditsBody, newPriceBody and setModelEnabledBody are exported.
admins.isActiveAdmin(userId) resolves true or false.
Grant or adjust, inside db.transaction, in this order: tx.ledger.insert({...}) (rejects with uniqueViolation when this key was already used, and with foreignKeyViolation when the org has no wallet), tx.wallet.adjust(orgId, amount) (resolves { available, reserved }, rejects with checkViolation when the balance would go below zero), tx.audit.insert({...}). Outside the transaction, wallet.getAccount(orgId) reads the balance for a repeat.
New price, inside db.transaction: tx.pricing.getRule(ruleId) (resolves { id, service, billing_unit } or null), tx.pricing.getMaxVersion(ruleId) (a number, or null when there is none), tx.pricing.insertVersion({...}), tx.audit.insert({...}).
Switch, inside db.transaction: tx.pricing.setEnabled(ruleId, enabled) (resolves the row or null), tx.audit.insert({...}).
Answers: grant or adjust 200 { available, reserved }; new price 201 with the new version; switch 200 with the rule.
Mocks: standard fake db and tx; every function above is a spy. req.user.id = UA. Grant defaults: req.idempotencyKey = KEY2; req.body = { org_id: O3, kind: "GRANT", amount: "50", reason_code: "BETA_GRANT", reason: "Welcome credits" }; tx.wallet.adjust resolves { available: 50, reserved: 0 }. Price defaults: req.params.ruleId = R1; req.body = { credits_per_unit: "6", output_ms_per_input_token: 550, provider_cost_micro_usd_per_unit: 10000, reason: "Price rise" }; getRule resolves { id: R1, service: "tts", billing_unit: "PER_OUTPUT_MINUTE" }; getMaxVersion resolves 2.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 103 | 1 | AD-01 requireAdmin: active admin -> next() with no arguments |
| 113 | 1 | AD-02 requireAdmin: ordinary user -> 403 FORBIDDEN |
| 124 | 1 | AD-03 grantCredits: 50 credits to Meena's org -> 200 with balance as strings |
| 131 | 1 | AD-04 grantCredits: default grant -> wallet adjusted by (O3, 50) |
| 138 | 1 | AD-05 grantCredits: default grant -> GRANT ledger row with key, admin and reason code |
| 156 | 1 | AD-06 grantCredits: default grant -> audit row says who, what, target and why |
| 172 | 1 | AD-07 grantCredits: default grant -> all three writes in one committed transaction |
| 182 | 1 | AD-08 grantCredits: ADJUST by -20 -> negative change allowed, 200 with new balance |
| 197 | 1 | AD-09 grantCredits: adjustment larger than the balance -> 409 BALANCE_TOO_LOW, rolled back |
| 206 | 1 | AD-10 grantCredits: same key sent twice -> 200 with current balance, nothing moved |
| 218 | 1 | AD-11 grantCredits: no Idempotency-Key -> 400 VALIDATION_FAILED, no transaction |
| 227 | 1 | AD-12 grantCredits: org has no wallet -> 404 NOT_FOUND, rolled back |
| 239 | 1 | AD-13 grantCreditsBody: default body -> succeeds |
| 248 | 8 | AD-13 grantCreditsBody: %s -> fails |
| 264 | 1 | AD-14 newPrice: default price -> version 3 inserted, audited, 201 |
| 285 | 2 | AD-15 newPrice: rule with no price yet (max version %s) -> version 1 |
| 297 | 1 | AD-16 newPrice: default price -> old versions never edited |
| 304 | 3 | AD-17 newPrice: per-minute price with ms value %s -> 400 VALIDATION_FAILED |
| 321 | 1 | AD-18 newPrice: per-item price without ms value -> 201 with outputMsPerInputToken null |
| 336 | 2 | AD-19 setModelEnabled: enabled $enabled -> setEnabled called, $action audited, 200 |
| 356 | 2 | AD-20 admin: $label -> 404 NOT_FOUND, no audit, rolled back |
| 384 | 2 | AD-21 $label: reason removed -> fails |
| 401 | 1 | AD-22 requireAdmin: isActiveAdmin rejects -> next(dbError) |
| 410 | 3 | AD-22 admin $label: audit insert rejects -> next(dbError), rolled back, no success status |

### Not reachable by unit tests

````text
The database refusing a balance below zero, and the unique operation_key refusing a second ledger row.
The rollback: that a failed audit insert really undoes the change.
Two admins adding a price to the same rule at the same moment.
That every admin route really has requireAdmin mounted.
Decisions confirmed
Repeated grant (AD-10): answers 200 with the org's current balance and moves nothing.
````

### Assumptions awaiting confirmation

````text
Routes and shapes: the task map says the admin routes are not in the API contract yet. Every path, body and answer here may change.
Grant versus adjust: chosen by a kind field in the body. A grant must be positive; an adjustment may be negative and must not be zero.
Ledger key: grant:<key> for both kinds, as the task map writes it.
Order of writes in a grant: ledger row first, so a repeat stops before touching the wallet.
Unknown org (AD-12): credit_ledger.org_id is a foreign key to credit_accounts, so with the ledger row written first an unknown org shows up as a foreign-key error. That error is answered with 404.
Names chosen for this spec: BALANCE_TOO_LOW, and the audit actions CREDIT_ADJUST, PRICE_ADDED, MODEL_ENABLED, MODEL_DISABLED. Only CREDIT_GRANT comes from the task map.
````

### Decisions confirmed in the Word snapshot

````text
Repeated grant (AD-10): answers 200 with the org's current balance and moves nothing.
Assumptions awaiting confirmation
Routes and shapes: the task map says the admin routes are not in the API contract yet. Every path, body and answer here may change.
Grant versus adjust: chosen by a kind field in the body. A grant must be positive; an adjustment may be negative and must not be zero.
Ledger key: grant:<key> for both kinds, as the task map writes it.
Order of writes in a grant: ledger row first, so a repeat stops before touching the wallet.
Unknown org (AD-12): credit_ledger.org_id is a foreign key to credit_accounts, so with the ledger row written first an unknown org shows up as a foreign-key error. That error is answered with 404.
Names chosen for this spec: BALANCE_TOO_LOW, and the audit actions CREDIT_ADJUST, PRICE_ADDED, MODEL_ENABLED, MODEL_DISABLED. Only CREDIT_GRANT comes from the task map.
````

## Section 14

**Startup.** `backend/tests/unit/unit_tests/api/14-startup.test.ts`. Assumed modules under `backend/src` `api/bootstrap.ts`. Word §14: 12 cases and 15 runs. Source has 12 declarations and 15 expanded runs. Related dependencies §1–13, SSM, PG, Express, SQS and S3 setup.

### Assumed contract and dependencies

````text
Unit: createBootstrap({ env, ssm, readEnvFile, logger, factories: { createDb, createQueue, createSigner, createApp } }) returns getRuntime(), which resolves { db, queue, signer, app }.
ssm.getParameters(path) resolves an object of the secrets stored under that path, for example { DATABASE_URL }.
readEnvFile(path) returns the settings from a .env file as an object. Used only outside production.
Settings are checked with one Zod schema. A failure rejects with an error whose message names the setting.
In production the secrets come from SSM under CONFIG_PATH. Outside production everything comes from backend/.env and SSM is not called.
Mocks: ssm.getParameters, readEnvFile, logger and the four factories are spies; each factory returns a distinct marker object. Unless a case says otherwise: env = { NODE_ENV: "production", CONFIG_PATH: "/film-assets/prod/api", JOB_QUEUE_URL: "https://sqs.example/jobs", ASSET_BUCKET: "film-assets-prod" }; ssm.getParameters resolves { DATABASE_URL: DB_URL }, where DB_URL = "postgres://<fixture-user>:<fixture-password>@db.example/app".
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 64 | 1 | SU-01 bootstrap: first request -> secrets read from SSM path, runtime of factory markers |
| 75 | 1 | SU-02 bootstrap: defaults -> db, queue, signer and app built from the settings |
| 95 | 1 | SU-03 bootstrap: three calls in sequence -> same runtime, built once |
| 106 | 1 | SU-04 bootstrap: two calls during the cold start -> one shared startup |
| 119 | 1 | SU-05 bootstrap: SSM has no DATABASE_URL -> rejects naming it, nothing created |
| 126 | 2 | SU-06 bootstrap: env without %s -> rejects naming it, nothing created |
| 138 | 2 | SU-07 bootstrap: $label -> rejects naming the setting, nothing created |
| 160 | 1 | SU-08 bootstrap: local run -> settings from backend/.env, SSM never called |
| 183 | 1 | SU-09 bootstrap: production -> .env file never read |
| 189 | 1 | SU-10 bootstrap: SSM is down -> rejects naming the config path, nothing created |
| 196 | 1 | SU-11 bootstrap: fails once then works -> second call retries and resolves |
| 207 | 2 | SU-12 bootstrap: $label -> secret never logged |

### Not reachable by unit tests

````text
The real SSM call and the Lambda's permission to read its own path.
That the database connection really opens, and that there is one per copy of the Lambda.
How long a cold start takes.
That the Lambda entry point passes each API Gateway event to the stored app.
````

### Assumptions awaiting confirmation

````text
Setting names: JOB_QUEUE_URL and ASSET_BUCKET are placeholders. The task map names only NODE_ENV, CONFIG_PATH and DATABASE_URL.
SSM access: one call that returns every secret under CONFIG_PATH.
Failed startup (SU-11): not remembered, so the next request tries again.
Error text (SU-05): only the setting's name is asserted, because the rest of the wording comes from Zod and differs between versions. The task map shows "DATABASE_URL: Required".
What counts as local: any NODE_ENV other than "production".
````

## Section 15

**Claim the job.** `backend/tests/unit/unit_tests/worker/15-claim-job.test.ts`. Assumed modules under `backend/src` `worker/steps/claimJob.ts`. Word §15: 9 cases and 15 runs. Source has 9 declarations and 15 expanded runs. Related dependencies §10, §16, §26, §30, §35, SQS/PG.

### Assumed contract and dependencies

````text
Unit: createClaimJob({ db, clock, newToken, logger, config: { mainQueueArn } }) returns claimJob(record), where record is one SQS record { eventSourceARN, body }.
Resolves { outcome: "CLAIMED", job, attemptId, token } or { outcome: "SKIP", reason }. A resolved result of either kind means the message is deleted.
Rejects only for a wrong event source or a database error, so the message stays on the queue.
tx.jobs.claim(jobId, { token, leaseExpiresAt, now }) runs the single update that only matches a job still ACCEPTED and inside its dispatch deadline. Resolves the job row or null.
tx.attempts.insert(jobId) resolves { id }; the new row has phase PREPARED.
tx.jobs.setCurrentAttempt(jobId, attemptId) points the job at the attempt.
Order inside the transaction: claim, then insert, then setCurrentAttempt.
Mocks: the standard fake db and tx; clock.now() returns NOW; newToken() returns TOK7; config.mainQueueArn = MAIN_ARN. Unless a case says otherwise: record = { eventSourceARN: MAIN_ARN, body: JSON.stringify({ job_id: J7 }) }, claim resolves JOB7, insert resolves { id: AT7 }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 57 | 1 | CJ-01 claimJob: main-queue message for a waiting job -> CLAIMED with job, attempt and token |
| 67 | 1 | CJ-02 claimJob: defaults -> claim carries token, 180 s lease and now |
| 80 | 1 | CJ-03 claimJob: defaults -> attempt opened and linked, in order claim, insert, setCurrentAttempt |
| 94 | 1 | CJ-04 claimJob: defaults -> all writes inside one committed transaction |
| 113 | 1 | CJ-05 claimJob: nothing to claim -> SKIP NOT_CLAIMABLE, no attempt |
| 124 | 1 | CJ-06 claimJob: two runs -> each gets its own token |
| 134 | 2 | CJ-07 claimJob: event from %s -> rejects, no transaction |
| 144 | 4 | CJ-08 claimJob: unreadable body (%s) -> SKIP BAD_MESSAGE, logged once |
| 160 | 3 | CJ-09 claimJob: $failing rejects -> rejects with the same dbError, rolled back |

### Not reachable by unit tests

````text
The update's WHERE clause: that it matches only an ACCEPTED job whose dispatch deadline has not passed.
Two workers racing for the same job. Only a real Postgres can show that exactly one update wins.
The rollback when the attempt insert fails after the claim succeeded.
That SQS really deletes the message after a normal finish and redelivers after a failure.
Decisions confirmed
Unreadable message (CJ-08): logged as an error and deleted.
````

### Assumptions awaiting confirmation

````text
Wrong event source (CJ-07): rejected here even though Startup also routes by source. The task map lists the check in both places.
Skip reasons: "NOT_CLAIMABLE" and "BAD_MESSAGE" are names chosen for this spec.
Three query functions: the task map describes one update plus one insert plus the pointer. If the code folds them into fewer functions, CJ-02 to CJ-04 keep their assertions and CJ-09 loses rows.
````

### Decisions confirmed in the Word snapshot

````text
Unreadable message (CJ-08): logged as an error and deleted.
Assumptions awaiting confirmation
Wrong event source (CJ-07): rejected here even though Startup also routes by source. The task map lists the check in both places.
Skip reasons: "NOT_CLAIMABLE" and "BAD_MESSAGE" are names chosen for this spec.
Three query functions: the task map describes one update plus one insert plus the pointer. If the code folds them into fewer functions, CJ-02 to CJ-04 keep their assertions and CJ-09 loses rows.
````

## Section 16

**Authorize the call.** `backend/tests/unit/unit_tests/worker/16-authorize-call.test.ts`. Assumed modules under `backend/src` `worker/steps/authorizeCall.ts`. Word §16: 17 cases and 23 runs. Source has 17 declarations and 23 expanded runs. Related dependencies §15, §17, §20, §35, provider control/budget.

### Assumed contract and dependencies

````text
Unit: createAuthorizeCall({ db, clock, settings }) returns authorizeCall({ job, attemptId, token }).
Resolves { outcome: "AUTHORIZED", provider, model, input, estimatedCostMicroUsd, budgetMonth }, or { outcome: "REFUSED", internalCode } (go to "Or fail and refund"), or { outcome: "LOST" } (another run owns the job; stop).
tx.jobs.stillOwned(jobId, token, now) resolves true or false.
tx.pricing.getVersion(ruleId, version) resolves { provider, model, enabled, billing_unit, provider_cost_micro_usd_per_unit }.
tx.assets.findActiveVoice(orgId, assetId) resolves { id, details: { provider_voice_id } } or null.
tx.budgets.reserve(month, costMicroUsd) runs the conditional update. Resolves true when a row changed, false when the budget cannot cover the cost or has no row for the month.
tx.attempts.markSubmitting(attemptId, { estimatedCostMicroUsd, budgetMonth, submittedAt }) sets phase SUBMITTING, cost status EXPOSED and the exposure.
Order inside the transaction: stillOwned, getVersion, findActiveVoice per designed voice, reserve, markSubmitting. Every refusal happens before the first write.
Cost: per minute, estimated_output_ms x provider cost / 60000, rounded up to a whole micro-USD. Per item, the provider cost as it is.
input in the result is a copy of the saved input with each designed voice id replaced by the provider's id.
Mocks: standard fake db and tx; clock.now() returns NOW; settings.generationEnabled = true. Unless a case says otherwise: job = JOB7, attemptId = AT7, token = TOK7, stillOwned resolves true, getVersion resolves RULE = { provider: "mock", model: "mock-tts", enabled: true, billing_unit: "PER_OUTPUT_MINUTE", provider_cost_micro_usd_per_unit: 10000 }, reserve resolves true.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 76 | 1 | AC-01 authorizeCall: Ravi's job, 66 s estimate -> AUTHORIZED at 11000 micro-USD for 2026-12 |
| 88 | 1 | AC-02 authorizeCall: defaults -> ownership checked first with token and time |
| 98 | 1 | AC-03 authorizeCall: defaults -> cost held against the current month |
| 105 | 1 | AC-04 authorizeCall: defaults -> attempt marked SUBMITTING after reserve |
| 119 | 1 | AC-05 authorizeCall: defaults -> committed in one transaction before it resolves |
| 142 | 1 | AC-06 authorizeCall: another run owns the job -> LOST, no writes |
| 150 | 1 | AC-07 authorizeCall: model switched off -> REFUSED MODEL_DISABLED, no writes |
| 158 | 1 | AC-08 authorizeCall: live generation switched off -> REFUSED GENERATION_DISABLED, no writes |
| 168 | 1 | AC-09 authorizeCall: budget cannot cover the cost -> REFUSED BUDGET_EXCEEDED, attempt untouched |
| 175 | 1 | AC-10 authorizeCall: per-item service -> flat provider cost |
| 186 | 3 | AC-11 authorizeCall: estimate %i ms at 10000 per minute -> cost rounded up to %i |
| 200 | 1 | AC-12 authorizeCall: provider costs nothing -> AUTHORIZED at 0, still reserved and marked |
| 211 | 2 | AC-13 authorizeCall: now %s -> budget month %s |
| 221 | 1 | AC-14 authorizeCall: designed voice in the script -> swapped for the provider's id |
| 233 | 1 | AC-15 authorizeCall: designed voice in the script -> built-in voice and saved input untouched |
| 242 | 2 | AC-16 authorizeCall: %s -> REFUSED VOICE_UNAVAILABLE, no writes |
| 259 | 3 | AC-17 authorizeCall: %s rejects -> rejects with the same dbError, not committed |

### Not reachable by unit tests

````text
The budget update's condition, and two jobs racing for the last of the budget.
The ownership query: same token and a lease that has not run out.
That a crash after the commit really leaves the attempt as SUBMITTING for the "Expired leases" check to find.
That findActiveVoice only returns active voice assets of the same org.
Decisions confirmed
Rounding of our cost (AC-11): always up to a whole micro-USD. The task map shows 4,583 for one held cost; under this rule that figure is 4,584.
````

### Assumptions awaiting confirmation

````text
Order of steps: designed voices are looked up before the budget is held (the task map lists them after), so a refusal never needs a rollback.
Internal codes: MODEL_DISABLED, GENERATION_DISABLED, BUDGET_EXCEEDED and VOICE_UNAVAILABLE are names chosen for this spec.
No budget row for the month (AC-09): treated the same as a full budget. The task map notes that nothing creates the monthly row yet.
Month: the first day of the current month in UTC, as the date YYYY-MM-01, matching the date columns platform_budgets.month and job_attempts.budget_month.
Saved input shape: each speaker is { name, voice_id, voice_kind } with voice_kind "builtin" or "designed". Per-item unit name: "PER_ITEM". Take both from the migrations and contract.
````

### Decisions confirmed in the Word snapshot

````text
Rounding of our cost (AC-11): always up to a whole micro-USD. The task map shows 4,583 for one held cost; under this rule that figure is 4,584.
Assumptions awaiting confirmation
Order of steps: designed voices are looked up before the budget is held (the task map lists them after), so a refusal never needs a rollback.
Internal codes: MODEL_DISABLED, GENERATION_DISABLED, BUDGET_EXCEEDED and VOICE_UNAVAILABLE are names chosen for this spec.
No budget row for the month (AC-09): treated the same as a full budget. The task map notes that nothing creates the monthly row yet.
Month: the first day of the current month in UTC, as the date YYYY-MM-01, matching the date columns platform_budgets.month and job_attempts.budget_month.
Saved input shape: each speaker is { name, voice_id, voice_kind } with voice_kind "builtin" or "designed". Per-item unit name: "PER_ITEM". Take both from the migrations and contract.
````

## Section 17

**Call the provider.** `backend/tests/unit/unit_tests/worker/17-call-provider.test.ts`. Assumed modules under `backend/src` `worker/steps/callProvider.ts`. Word §17: 12 cases and 20 runs. Source has 12 declarations and 20 expanded runs. Related dependencies §16, §18, §20–21, §34–35.

### Assumed contract and dependencies

````text
Unit: createCallProvider({ providers: { mock, gemini, openrouter }, config: { providerTimeoutMs } }) returns callProvider({ provider, model, input }).
Resolves, never rejects: { outcome: "AUDIO", audio, mimeType, durationMs, providerRequestId, usage }, or { outcome: "REJECTED", failureCode } (go to "Or fail and refund"), or { outcome: "NO_AUDIO", failureCode } (no audio came back: go to "Or fail and refund" with our cost counted as spent).
Adapter: each has generate(request, { signal }). It resolves { audio, mime_type, duration_ms, provider_request_id, usage }, rejects with a ProviderRejectedError for a clear refusal that was not billed, and rejects with anything else for every other failure. Adapters do no retries of their own.
Request for TTS: { model, speakers: [{ name, voice }], turns: [{ speaker, text }] }, where voice is the speaker's voice_id from the input.
Mocks: the three adapters are objects with a spy generate. Timing cases use fake timers and providerTimeoutMs: 1000. Unless a case says otherwise: provider: "mock", model: "mock-tts", input is INPUT2 after the voice swap (Narrator's voice_id is "mock-voice-0001"), and mock.generate resolves AUDIO_OK = { audio: Buffer.from("abc"), mime_type: "audio/wav", duration_ms: 70000, provider_request_id: "mock-req-2", usage: { input_tokens: 100, output_ms: 70000 } }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 54 | 1 | CP-01 callProvider: mock provider answers -> AUDIO with audio, mimeType, durationMs, providerRequestId and usage |
| 70 | 3 | CP-02 callProvider: provider %s -> only that adapter's generate is called, once |
| 83 | 1 | CP-03 callProvider: TTS input -> request is { model, speakers: [{ name, voice }], turns } |
| 98 | 1 | CP-04 callProvider: any call -> generate gets an AbortSignal that is not aborted at the start |
| 113 | 1 | CP-05 callProvider: provider refuses the script -> REJECTED PROVIDER_REJECTED, called once |
| 131 | 1 | CP-06 callProvider: no answer within 1000 ms -> NO_AUDIO PROVIDER_TIMEOUT, signal aborted, called once |
| 144 | 1 | CP-07 callProvider: answer after 999 ms -> AUDIO |
| 155 | 1 | CP-08 callProvider: answer after 1500 ms -> NO_AUDIO PROVIDER_TIMEOUT and it stays so, called once |
| 172 | 4 | CP-09 callProvider: adapter rejects with %s -> NO_AUDIO PROVIDER_ERROR, called once |
| 190 | 2 | CP-10 callProvider: provider %s has no adapter -> REJECTED PROVIDER_NOT_CONFIGURED, no generate called |
| 204 | 3 | CP-11 callProvider: adapter resolves %s -> NO_AUDIO PROVIDER_BAD_RESPONSE, called once |
| 221 | 1 | CP-12 callProvider: adapter throws synchronously -> does not reject; NO_AUDIO PROVIDER_ERROR |

### Not reachable by unit tests

````text
The real HTTP calls. The adapters' own behaviour is specified in section 34.
That the time limit is really shorter than the worker's 150 seconds. That is a setting, checked in Startup.
Whether the provider billed a call that timed out.
Decisions confirmed
No answer in time (CP-06): the job is failed and refunded at once, and our provider cost is counted as spent. It is no longer parked as unknown.
````

### Assumptions awaiting confirmation

````text
Adapter error contract: a clear, unbilled refusal is a ProviderRejectedError; everything else counts as "no audio, may have been billed". Which HTTP answers count as a clear refusal is decided inside each adapter.
Server error and answer without audio (CP-09, CP-11): handled like a timeout, because in all three no audio came back and the provider may still have billed. The decision was made for the timeout; say so if these two should stay as unknown.
No adapter (CP-10): REJECTED, because no call went out and so nothing can have been billed.
Failure codes: PROVIDER_ERROR, PROVIDER_BAD_RESPONSE and PROVIDER_NOT_CONFIGURED are names chosen for this spec. PROVIDER_REJECTED and PROVIDER_TIMEOUT come from the task map.
Request shape for SFX, BGM and Voice Design: not shown in the task map, so only the TTS shape is asserted.
````

### Decisions confirmed in the Word snapshot

````text
No answer in time (CP-06): the job is failed and refunded at once, and our provider cost is counted as spent. It is no longer parked as unknown.
Assumptions awaiting confirmation
Adapter error contract: a clear, unbilled refusal is a ProviderRejectedError; everything else counts as "no audio, may have been billed". Which HTTP answers count as a clear refusal is decided inside each adapter.
Server error and answer without audio (CP-09, CP-11): handled like a timeout, because in all three no audio came back and the provider may still have billed. The decision was made for the timeout; say so if these two should stay as unknown.
No adapter (CP-10): REJECTED, because no call went out and so nothing can have been billed.
Failure codes: PROVIDER_ERROR, PROVIDER_BAD_RESPONSE and PROVIDER_NOT_CONFIGURED are names chosen for this spec. PROVIDER_REJECTED and PROVIDER_TIMEOUT come from the task map.
Request shape for SFX, BGM and Voice Design: not shown in the task map, so only the TTS shape is asserted.
````

## Section 18

**Store the audio.** `backend/tests/unit/unit_tests/worker/18-store-audio.test.ts`. Assumed modules under `backend/src` `worker/steps/storeAudio.ts`. Word §18: 11 cases and 13 runs. Source has 11 declarations and 13 expanded runs. Related dependencies §17, §19, §27, §33, §35, S3.

### Assumed contract and dependencies

````text
Unit: createStoreAudio({ storage, measureDurationMs, sleep, config: { maxAttempts: 3 } }) returns storeAudio({ orgId, jobId, attemptId, audio, mimeType, providerRequestId, usage }).
Resolves, never rejects: { outcome: "STORED", audioKey, manifestKey, bytes, checksumSha256, durationMs, mimeType } or { outcome: "UNKNOWN", failureCode } (go to "Or mark as unknown").
storage.putIfAbsent(key, body, contentType) writes only if the key does not exist. Rejects with an AlreadyExistsError when it does, and with any other error when S3 fails.
measureDurationMs(audio, mimeType) returns the length of the audio in ms.
Keys: org/<orgId>/jobs/<jobId>/attempts/<attemptId>/audio.wav and, in the same folder, manifest.json.
Manifest: { job_id, attempt_id, checksum_sha256, mime_type, bytes, duration_ms, provider_request_id, usage }, written as JSON with content type application/json.
Retry: each write is tried up to maxAttempts times, with sleep between tries.
Mocks: storage.putIfAbsent, measureDurationMs and sleep are spies. Unless a case says otherwise: orgId = O2, jobId = J2, attemptId = AT2, audio = Buffer.from("abc"), mimeType = "audio/wav", providerRequestId = "mock-req-2", usage = { input_tokens: 100, output_ms: 70000 }, measureDurationMs returns 70000, every write resolves. DIR = "org/" + O2 + "/jobs/" + J2 + "/attempts/" + AT2. ABC_SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 63 | 1 | SA-01 storeAudio: clip is saved -> STORED with keys, bytes, checksum, duration and type |
| 79 | 1 | SA-02 storeAudio: provider claims 71000 ms -> length is measured from the audio (70000) |
| 92 | 1 | SA-03 storeAudio: audio write -> first putIfAbsent is (audio key, same Buffer, audio/wav) |
| 103 | 1 | SA-04 storeAudio: manifest write -> second putIfAbsent is the JSON receipt with application/json |
| 123 | 1 | SA-05 storeAudio: audio write still pending -> manifest is written only after it resolves |
| 142 | 2 | SA-06 storeAudio: S3 hiccup ($row) -> STORED after retry with sleep between tries |
| 168 | 1 | SA-07 storeAudio: audio write fails every time -> UNKNOWN STORAGE_FAILED after 3 tries, no manifest |
| 178 | 1 | SA-08 storeAudio: manifest write fails every time -> UNKNOWN STORAGE_FAILED after 3 manifest tries |
| 188 | 2 | SA-09 storeAudio: $row key already exists -> not retried; STORED |
| 210 | 1 | SA-10 storeAudio: two attempts AT2 and AT7 -> different audioKeys, each with its own attempt id |
| 221 | 1 | SA-11 storeAudio: audio cannot be measured -> does not reject; UNKNOWN RESULT_UNREADABLE, nothing written |

### Not reachable by unit tests

````text
That S3 really refuses to overwrite (the conditional write header).
The real duration measurement. measureDurationMs is specified in section 33.
Bucket permissions and encryption.
Decisions confirmed
Key already exists (SA-09): counted as written and never replaced. It is our own earlier write whose reply was lost: one generation, one file.
````

### Assumptions awaiting confirmation

````text
Length: measured from the audio by an injected measureDurationMs, not taken from the provider's answer. The task map says "measure" and its example (3,360,000 bytes for 70,000 ms) fits a 24 kHz 16-bit mono file.
File name: audio.wav for audio/wav. Names for other types are not in the task map, so only WAV is asserted.
Retry count: 3 tries per write. The task map says "a short retry" without a number.
Failure codes: STORAGE_FAILED and RESULT_UNREADABLE are names chosen for this spec.
````

### Decisions confirmed in the Word snapshot

````text
Key already exists (SA-09): counted as written and never replaced. It is our own earlier write whose reply was lost: one generation, one file.
Assumptions awaiting confirmation
Length: measured from the audio by an injected measureDurationMs, not taken from the provider's answer. The task map says "measure" and its example (3,360,000 bytes for 70,000 ms) fits a 24 kHz 16-bit mono file.
File name: audio.wav for audio/wav. Names for other types are not in the task map, so only WAV is asserted.
Retry count: 3 tries per write. The task map says "a short retry" without a number.
Failure codes: STORAGE_FAILED and RESULT_UNREADABLE are names chosen for this spec.
````

## Section 19

**Finish the job.** `backend/tests/unit/unit_tests/worker/19-finish-job.test.ts`. Assumed modules under `backend/src` `worker/steps/finishJob.ts`. Word §19: 17 cases and 32 runs. Source has 17 declarations and 32 expanded runs. Related dependencies §16–18, §27, §35, PG asset/credit/attempt.

### Assumed contract and dependencies

````text
Unit: createFinishJob({ db, clock }) returns finishJob({ jobId, attemptId, token, stored, providerRequestId, usage, voice? }). stored is the STORED result of "Store the audio".
Resolves { outcome: "COMPLETED", assetId, chargedCredits } or { outcome: "LOST" } (another run took over; stop). Rejects on a database error.
tx.jobs.lockOwned(jobId, token) locks and resolves the job row only if it is PROCESSING with this token, else null.
tx.pricing.getVersion(ruleId, version) resolves { billing_unit, credits_per_unit, provider_cost_micro_usd_per_unit }. tx.attempts.get(attemptId) resolves { budget_month, exposure_micro_usd }.
Writes, in this order: tx.attempts.markSucceeded(attemptId, {...}), tx.budgets.settle(month, { releaseMicroUsd, commitMicroUsd }), tx.assets.insert({...}) (resolves { id }), tx.jobs.markCompleted(jobId, {...}), tx.wallet.settle(orgId, { releaseReserved, returnToAvailable }), tx.ledger.insert({...}).
Charge: per minute, durationMs x credits_per_unit / 60000 rounded up to a whole credit, then capped at the hold. Per item, the flat price. Returned = hold minus charge.
Real cost to us: per minute, durationMs x provider cost / 60000 rounded up to a whole micro-USD. Per item, the provider cost as it is.
Credit amounts and micro-USD amounts are numbers, in what the query functions return and in what they are given.
Mocks: standard fake db and tx; clock.now() returns NOW. Unless a case says otherwise: jobId = J1, attemptId = AT1, token = TOK1, providerRequestId = "mock-req-1", usage = { input_tokens: 100, output_ms: 90000 }, stored = { audioKey: KEY, manifestKey: MKEY, bytes: 4320000, checksumSha256: ABC_SHA, durationMs: 90000, mimeType: "audio/wav" }; lockOwned resolves JOB1 = { id: J1, org_id: O2, project_id: P1, service: "tts", reserved_credits: 8, pricing_rule_id: R1, pricing_version: 1, normalized_input: INPUT }; getVersion resolves { billing_unit: "PER_OUTPUT_MINUTE", credits_per_unit: 4, provider_cost_micro_usd_per_unit: 8000 }; attempts.get resolves { budget_month: "2026-12-01", exposure_micro_usd: 14667 }; assets.insert resolves { id: AS1 }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 127 | 1 | FJ-01 finishJob: 90-second clip on an 8-credit hold -> COMPLETED, asset AS1, 6 credits charged |
| 135 | 1 | FJ-02 finishJob: lock and price lookup -> lockOwned(J1, TOK1) first; getVersion(R1, 1) |
| 147 | 1 | FJ-03 finishJob: another run took over -> LOST, no writes |
| 156 | 1 | FJ-04 finishJob: attempt -> markSucceeded with reference, paths, usage, real cost 12000 and NOW |
| 172 | 1 | FJ-05 finishJob: budget -> settle releases 14667 held and commits 12000 real |
| 184 | 1 | FJ-06 finishJob: clip asset -> assets.insert with paths, size, checksum, duration and voices |
| 207 | 1 | FJ-07 finishJob: job -> markCompleted with 6 credits, 90000 ms billed and NOW |
| 220 | 1 | FJ-08 finishJob: wallet and ledger -> release 8, return 2; SETTLE row keyed settle:J1 by SYSTEM |
| 242 | 1 | FJ-09 finishJob: one transaction -> every query on its tx, writes in contract order, committed |
| 255 | 1 | FJ-10 finishJob: audio longer than estimated (5.83 -> 6 on a 5 hold) -> capped at 5, nothing returned |
| 270 | 7 | FJ-11 finishJob: %i ms at 4 credits/min on an 8-credit hold -> charges %i |
| 281 | 7 | FJ-12 finishJob: %i ms -> charged + returned equals the 8-credit hold |
| 307 | 1 | FJ-13 finishJob: Voice Design -> flat 12 credits, nothing returned, real cost 25000 |
| 320 | 1 | FJ-14 finishJob: Voice Design with a voice -> voice asset with provider voice id, name, language, gender |
| 345 | 1 | FJ-15 finishJob: sound effect -> audio asset whose details carry only duration_ms |
| 358 | 1 | FJ-16 finishJob: job filed under no project -> asset with projectId null |
| 366 | 4 | FJ-17 finishJob: %s rejects with dbError -> rejects with it, not committed, no later writes |

### Not reachable by unit tests

````text
The row lock and its condition (PROCESSING, same token), and that a late worker cannot write after "Expired leases" cleared the token.
The rollback: that a failure in step 7 really undoes steps 3 to 6.
The unique operation_key refusing a second SETTLE row for the same job.
That the wallet update and the ledger row agree at the SQL level. "Check balances" exists to catch that.
Clearing the token and the lease, which happens inside markCompleted.
Decisions confirmed
Real cost rounding: always up, the same rule as in "Authorize the call".
Ledger actor: the SETTLE row carries actorType: "SYSTEM" and no user id.
````

### Assumptions awaiting confirmation

````text
Reuse: "Settle unknown jobs" runs the same steps for a RECONCILING job that has no token. This spec covers the token path only; the settle path gets its cases in that section.
Voice fields (FJ-14): the provider's voice id comes from the provider's answer and the name, language and gender from the job input, passed in as voice. The task map lists the fields but not where each comes from.
Amount types: credits are numbers, because schema.ts reads them with mode: "number". Amounts beyond 2^53 would lose digits when the row is read, before this code sees them.
Service and unit names: "voice_design", "sfx" and "PER_ITEM" are placeholders. Take the real values from the migrations.
Details for a clip: the voices list repeats the saved input's speakers with our own voice ids, never the provider's.
````

### Decisions confirmed in the Word snapshot

````text
Real cost rounding: always up, the same rule as in "Authorize the call".
Ledger actor: the SETTLE row carries actorType: "SYSTEM" and no user id.
Assumptions awaiting confirmation
Reuse: "Settle unknown jobs" runs the same steps for a RECONCILING job that has no token. This spec covers the token path only; the settle path gets its cases in that section.
Voice fields (FJ-14): the provider's voice id comes from the provider's answer and the name, language and gender from the job input, passed in as voice. The task map lists the fields but not where each comes from.
Amount types: credits are numbers, because schema.ts reads them with mode: "number". Amounts beyond 2^53 would lose digits when the row is read, before this code sees them.
Service and unit names: "voice_design", "sfx" and "PER_ITEM" are placeholders. Take the real values from the migrations.
Details for a clip: the voices list repeats the saved input's speakers with our own voice ids, never the provider's.
````

## Section 20

**Or fail and refund.** `backend/tests/unit/unit_tests/worker/20-fail-and-refund.test.ts`. Assumed modules under `backend/src` `worker/steps/failAndRefund.ts`. Word §20: 14 cases and 25 runs. Source has 14 declarations and 25 expanded runs. Related dependencies §16–17, §23, §25–26, §35.

### Assumed contract and dependencies

````text
Unit: createFailAndRefund({ db, clock }) returns failAndRefund({ jobId, attemptId, token, internalCode, costUnknown?, providerRequestId? }).
Resolves { outcome: "FAILED" } or { outcome: "LOST" } (another run took over; stop). Rejects on a database error.
tx.jobs.lockOwned(jobId, token) resolves { id, org_id, reserved_credits } or null. tx.attempts.get(attemptId) resolves { phase, budget_month, exposure_micro_usd }.
Attempt was SUBMITTING (the call was authorized): tx.attempts.markRejected(attemptId, { failureCode, providerRequestId, finishedAt }), which sets phase REJECTED, cost status NOT_BILLABLE and exposure 0; then tx.budgets.release(month, amountMicroUsd).
Attempt was SUBMITTING and costUnknown is true (no answer came back): tx.attempts.closeUnknownCost(attemptId, { failureCode, finishedAt }), which sets phase UNKNOWN, cost status UNKNOWN and exposure 0; then tx.budgets.commitHeld(month, amountMicroUsd), which moves the amount from reserved to committed.
Attempt was still PREPARED (refused before any call): tx.attempts.closeWithoutCall(attemptId, { failureCode, finishedAt }), which leaves the phase as PREPARED. No budget function is called.
Then, in both cases: tx.jobs.markFailed(jobId, { safeErrorCode, internalErrorCode, finishedAt }) (also clears the token and lease), tx.wallet.release(orgId, credits), tx.ledger.insert({...}).
Mocks: standard fake db and tx; clock.now() returns NOW. Unless a case says otherwise: jobId = J3, attemptId = AT3, token = TOK3, internalCode = "PROVIDER_REJECTED"; lockOwned resolves { id: J3, org_id: O2, reserved_credits: 3 }; attempts.get resolves { phase: "SUBMITTING", budget_month: "2026-12-01", exposure_micro_usd: 4584 }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 70 | 1 | FR-01 failAndRefund: provider refuses a script holding 3 credits -> FAILED |
| 78 | 1 | FR-02 failAndRefund: lock -> lockOwned(J3, TOK3) before any other query |
| 88 | 1 | FR-03 failAndRefund: another run took over -> LOST, no writes |
| 98 | 1 | FR-04 failAndRefund: SUBMITTING attempt -> markRejected with code, no request id and NOW |
| 112 | 1 | FR-05 failAndRefund: budget -> release(\"2026-12-01\", 4584) |
| 121 | 1 | FR-06 failAndRefund: job -> markFailed with GENERATION_FAILED, PROVIDER_REJECTED and NOW |
| 134 | 1 | FR-07 failAndRefund: wallet and ledger -> release(O2, 3); RELEASE row keyed release:J3 by SYSTEM |
| 156 | 1 | FR-08 failAndRefund: one transaction -> every query on its tx; committed |
| 176 | 4 | FR-09 failAndRefund: refused by Authorize the call (%s) -> attempt stays PREPARED, budget untouched, hold returned |
| 199 | 3 | FR-10 failAndRefund: internal code $code -> user sees GENERATION_FAILED |
| 217 | 3 | FR-11 failAndRefund: hold of %i credits -> whole hold refunded, no SETTLE row |
| 235 | 3 | FR-12 failAndRefund: %s rejects with dbError -> rejects with it, not committed |
| 248 | 1 | FR-13 failAndRefund: provider did not answer in time -> UNKNOWN cost committed, hold returned, FAILED |
| 277 | 3 | FR-14 failAndRefund: no-audio reason %s with costUnknown -> commitHeld, full refund, RELEASE row |

### Not reachable by unit tests

````text
The lock condition (PROCESSING, same token) and the rollback when a later write fails.
The schema rule that allows REJECTED only once a budget month and a submit time exist. FR-09 follows it by leaving the attempt PREPARED.
The unique operation_key refusing a second RELEASE row for the same job.
Decisions confirmed
Timeout and other no-audio failures (FR-13, FR-14): refund the user at once and move our held cost from reserved to committed.
Ledger actor: rows written by the worker carry actorType: "SYSTEM" and no user id.
````

### Assumptions awaiting confirmation

````text
How the two cases are told apart: by the attempt's phase read inside the transaction, not by a flag from the caller.
Two attempt functions: markRejected and closeWithoutCall. If the code uses one function with different arguments, FR-04 and FR-09 keep their assertions on the values.
Internal codes are passed in by the step that failed. Their names are the ones chosen in sections 16 and 17.
````

### Decisions confirmed in the Word snapshot

````text
Timeout and other no-audio failures (FR-13, FR-14): refund the user at once and move our held cost from reserved to committed.
Ledger actor: rows written by the worker carry actorType: "SYSTEM" and no user id.
Assumptions awaiting confirmation
How the two cases are told apart: by the attempt's phase read inside the transaction, not by a flag from the caller.
Two attempt functions: markRejected and closeWithoutCall. If the code uses one function with different arguments, FR-04 and FR-09 keep their assertions on the values.
Internal codes are passed in by the step that failed. Their names are the ones chosen in sections 16 and 17.
````

## Section 21

**Or mark as unknown.** `backend/tests/unit/unit_tests/worker/21-mark-unknown.test.ts`. Assumed modules under `backend/src` `worker/steps/markUnknown.ts`. Word §21: 10 cases and 12 runs. Source has 10 declarations and 12 expanded runs. Related dependencies §17–18, §26–27, §35.

### Assumed contract and dependencies

````text
Unit: createMarkUnknown({ db, clock }) returns markUnknown({ jobId, attemptId, token, failureCode }).
Resolves { outcome: "RECONCILING" } or { outcome: "LOST" }. Rejects on a database error.
tx.jobs.lockOwned(jobId, token) resolves the job row or null.
tx.attempts.markUnknown(attemptId, { failureCode }) sets phase UNKNOWN and cost status UNKNOWN, leaving the exposure as it is.
tx.jobs.markReconciling(jobId, { resolutionDeadline, internalErrorCode }) sets status RECONCILING and clears the token and lease.
Mocks: standard fake db; tx also carries spies for wallet.release, wallet.settle, ledger.insert, budgets.release, budgets.settle, jobs.markFailed and jobs.markCompleted, so "not called" can be asserted. clock.now() returns NOW. Unless a case says otherwise: jobId = J6, attemptId = AT6, token = TOK6, failureCode = "STORAGE_FAILED"; lockOwned resolves { id: J6, org_id: O2, reserved_credits: 2 }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 57 | 1 | MU-01 markUnknown: audio made but S3 could not be written -> RECONCILING |
| 65 | 1 | MU-02 markUnknown: lock -> lockOwned(J6, TOK6) before any other query |
| 75 | 1 | MU-03 markUnknown: another run took over -> LOST, attempt and job untouched |
| 85 | 1 | MU-04 markUnknown: attempt -> markUnknown(AT6, { failureCode: STORAGE_FAILED }) |
| 94 | 1 | MU-05 markUnknown: job -> markReconciling with deadline exactly 15 minutes ahead and the internal code |
| 108 | 1 | MU-06 markUnknown: any unknown -> no wallet, ledger or budget function called |
| 120 | 1 | MU-07 markUnknown: one transaction -> transaction called once; committed |
| 129 | 2 | MU-08 markUnknown: reason %s -> carried to the attempt and the job |
| 144 | 1 | MU-09 markUnknown: job stays open -> no finishedAt or safeErrorCode; not failed or completed |
| 156 | 2 | MU-10 markUnknown: %s rejects with dbError -> rejects with it, not committed |

### Not reachable by unit tests

````text
That "Settle unknown jobs" later finds this job. That needs both checks run against a real database.
That the provider is never called again for this job. The unit has no provider to call; the guarantee belongs to the function that chains the steps.
Decisions confirmed
Scope after the timeout decision: this ending is used only when audio came back and could not be saved or read (STORAGE_FAILED, RESULT_UNREADABLE). A provider timeout, server error or empty answer goes to section 20 instead. The task map example for this section (a timeout) now belongs there.
````

### Assumptions awaiting confirmation

````text
Internal code on the job: the same value as the attempt's failure code, as in the task map example.
````

### Decisions confirmed in the Word snapshot

````text
Scope after the timeout decision: this ending is used only when audio came back and could not be saved or read (STORAGE_FAILED, RESULT_UNREADABLE). A provider timeout, server error or empty answer goes to section 20 instead. The task map example for this section (a timeout) now belongs there.
Assumptions awaiting confirmation
Internal code on the job: the same value as the attempt's failure code, as in the task map example.
````

## Section 22

**Look at the job (dead letter).** `backend/tests/unit/unit_tests/worker/22-look-at-job.test.ts`. Assumed modules under `backend/src` `worker/deadLetter/lookAtJob.ts`. Word §22: 12 cases and 23 runs. Source has 13 declarations and 23 expanded runs. Related dependencies §23, §30, §36, SQS and PG.

### Assumed contract and dependencies

````text
Unit: createLookAtJob({ jobs, clock, logger, config: { dlqArn } }) returns lookAtJob(record).
Resolves { outcome: "LEAVE", reason } or { outcome: "FAIL_AND_REFUND", job, attempt }. Rejects for a wrong event source or a database error.
jobs.findWithAttempt(jobId) resolves { id, status, org_id, reserved_credits, lease_expires_at, current_attempt_id, attempt } or null. attempt is { id, phase, budget_month, exposure_micro_usd } or null. It is the only database function this unit has.
A lease is live while lease_expires_at is later than now.
Mocks: jobs.findWithAttempt and logger are spies; clock.now() returns NOW; config.dlqArn = DLQ_ARN. Unless a case says otherwise: record = { eventSourceARN: DLQ_ARN, body: JSON.stringify({ job_id: J13 }) }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 72 | 1 | LJ-01 lookAtJob: job already FAILED by the scheduler -> LEAVE ALREADY_FINISHED |
| 82 | 1 | LJ-02 lookAtJob: job COMPLETED -> LEAVE ALREADY_FINISHED |
| 90 | 1 | LJ-03 lookAtJob: PROCESSING with lease NOW + 60 s -> LEAVE STILL_RUNNING |
| 98 | 4 | LJ-04 lookAtJob: nobody is looking after it (%s) -> FAIL_AND_REFUND with the read job and attempt |
| 125 | 3 | LJ-05 lookAtJob: PROCESSING with lease_expires_at %s -> %s |
| 140 | 2 | LJ-06 lookAtJob: eventSourceARN is %s -> rejects, nothing read |
| 148 | 1 | LJ-07 lookAtJob: main-queue address with body claiming source dlq -> rejects |
| 162 | 1 | LJ-07 lookAtJob: DLQ address with body claiming source main -> handled normally |
| 172 | 2 | LJ-08 lookAtJob: %s -> logger.warn once with job_id and outcome |
| 186 | 1 | LJ-09 lookAtJob: job does not exist -> LEAVE NOT_FOUND, logged |
| 195 | 4 | LJ-10 lookAtJob: unreadable body (%s) -> LEAVE BAD_MESSAGE, logger.error once |
| 208 | 1 | LJ-11 lookAtJob: jobs has only findWithAttempt -> resolves without error (read-only) |
| 222 | 1 | LJ-12 lookAtJob: findWithAttempt rejects -> rejects with the same dbError |

### Not reachable by unit tests

````text
The alarm on the dead-letter queue. It is separate from this code.
That a message really arrives here only after 5 failed deliveries.
A job changing between this read and the update in "Fail and refund". That update re-checks the state itself (section 23).
````

### Assumptions awaiting confirmation

````text
Lease that ends exactly now (LJ-05): counted as run out.
RECONCILING job (LJ-04): failed and refunded here even if its 15 minutes are not over, as the task map says.
Unknown job and unreadable message (LJ-09, LJ-10): logged and left, so the message is deleted.
Reason names: ALREADY_FINISHED, STILL_RUNNING, NOT_FOUND and BAD_MESSAGE are chosen for this spec.
````

## Section 23

**Fail and refund (dead letter).** `backend/tests/unit/unit_tests/worker/23-dlq-fail-and-refund.test.ts`. Assumed modules under `backend/src` `worker/deadLetter/dlqFailAndRefund.ts`. Word §23: 10 cases and 12 runs. Source has 10 declarations and 12 expanded runs. Related dependencies §20, §22, §36.

### Assumed contract and dependencies

````text
Unit: createDlqFailAndRefund({ db, clock }) returns dlqFailAndRefund({ jobId }). It is given no provider and no queue.
Resolves { outcome: "FAILED" } or { outcome: "SKIP" } (something else settled the job). Rejects on any database error, so the message stays on the queue.
tx.jobs.failIfAbandoned(jobId, { now, safeErrorCode, internalErrorCode }) runs the single update that only matches a job that is ACCEPTED, PROCESSING with a run-out lease, or RECONCILING. It also clears the token. Resolves { id, org_id, reserved_credits, current_attempt_id } or null.
tx.attempts.get(attemptId) resolves { id, phase, budget_month, exposure_micro_usd }.
Attempt SUBMITTING or UNKNOWN (a call may have gone out): tx.attempts.closeUnknownCost(attemptId, { failureCode, finishedAt }), which sets phase UNKNOWN, cost status UNKNOWN and exposure 0 (until this write a SUBMITTING attempt is still SUBMITTING with cost status EXPOSED); then tx.budgets.commitHeld(month, amountMicroUsd), which moves the amount from reserved to committed.
Attempt PREPARED: tx.attempts.closeWithoutCall(attemptId, { failureCode, finishedAt }). No budget function is called. No attempt: nothing.
Then: tx.wallet.release(orgId, credits) and tx.ledger.insert({...}).
Mocks: standard fake db and tx; clock.now() returns NOW. Unless a case says otherwise: jobId = J16; failIfAbandoned resolves { id: J16, org_id: O2, reserved_credits: 2, current_attempt_id: null }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 73 | 1 | DF-01 dlqFailAndRefund: job that never started -> FAILED, no attempt read, no budget call |
| 81 | 1 | DF-02 dlqFailAndRefund: the update -> failIfAbandoned(J16, now, GENERATION_FAILED, DLQ_EXHAUSTED) first |
| 96 | 1 | DF-03 dlqFailAndRefund: wallet and ledger -> release(O2, 2) and one SYSTEM RELEASE row |
| 116 | 1 | DF-04 dlqFailAndRefund: settled by something else -> SKIP, no wallet or ledger write |
| 126 | 2 | DF-05 dlqFailAndRefund: attempt %s (call may have gone out) -> closed UNKNOWN, cost committed, still refunded |
| 145 | 1 | DF-06 dlqFailAndRefund: PREPARED attempt (died before call) -> closeWithoutCall, no budget call |
| 159 | 1 | DF-07 dlqFailAndRefund: defaults -> one transaction, committed |
| 166 | 1 | DF-08 dlqFailAndRefund: factory given only db and clock -> FAILED |
| 172 | 1 | DF-09 dlqFailAndRefund: RELEASE row already exists -> rejects, not committed |
| 180 | 2 | DF-10 dlqFailAndRefund: %s rejects -> rejects with the same dbError, not committed |

### Not reachable by unit tests

````text
The update's condition: ACCEPTED, PROCESSING with a run-out lease, or RECONCILING, and nothing else.
A late worker being unable to write once the token is cleared.
The unique operation_key itself, and the rollback behind DF-09.
Decisions confirmed
Ledger actor: rows written here carry actorType: "SYSTEM" and no user id.
````

### Assumptions awaiting confirmation

````text
"A call may have gone out": the attempt's phase is SUBMITTING or UNKNOWN.
RELEASE row already there (DF-09): treated as an error, so the run fails and the alarm on the queue draws attention to it. The update in step 1 should make this impossible.
Attempt failure code: DLQ_EXHAUSTED, the same as the job's internal code.
````

### Decisions confirmed in the Word snapshot

````text
Ledger actor: rows written here carry actorType: "SYSTEM" and no user id.
Assumptions awaiting confirmation
"A call may have gone out": the attempt's phase is SUBMITTING or UNKNOWN.
RELEASE row already there (DF-09): treated as an error, so the run fails and the alarm on the queue draws attention to it. The update in step 1 should make this impossible.
Attempt failure code: DLQ_EXHAUSTED, the same as the job's internal code.
````

## Section 24

**Resend waiting jobs.** `backend/tests/unit/unit_tests/worker/24-resend-waiting.test.ts`. Assumed modules under `backend/src` `worker/maintenance/resendWaiting.ts`. Word §24: 9 cases and 9 runs. Source has 9 declarations and 9 expanded runs. Related dependencies §10, §15, §25–26, §37.

### Assumed contract and dependencies

````text
Unit: createResendWaiting({ jobs, queue, clock, settings, logger, config: { batchSize, resendCooldownMs } }) returns resendWaiting().
Resolves { found, sent, skipped, failed }. Rejects only when the batch cannot be read.
jobs.listWaiting({ now, sentBefore, limit }) resolves [{ id }]: jobs that are ACCEPTED, inside their dispatch deadline, and never sent or last sent before sentBefore.
jobs.touchDispatch(jobId, now) sets last_dispatch_at only if the job is still ACCEPTED. Resolves true when a row changed.
queue.send({ job_id }) is called after touchDispatch resolved true.
Mocks: all four are spies; clock.now() returns NOW; settings.generationEnabled = true; config = { batchSize: 10, resendCooldownMs: 120000 }. Unless a case says otherwise: listWaiting resolves [{ id: J14 }], touchDispatch resolves true, queue.send resolves.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 33 | 1 | RW-01 resendWaiting: API crashed before sending the message -> dispatch saved, id sent, summary returned |
| 57 | 1 | RW-02 resendWaiting: batch read -> now, cooldown cut-off and batch size |
| 70 | 1 | RW-03 resendWaiting: generation switched off -> nothing read or sent |
| 82 | 1 | RW-04 resendWaiting: job no longer ACCEPTED -> skipped, not sent |
| 92 | 1 | RW-05 resendWaiting: queue refuses one message -> no retry, counted as failed |
| 107 | 1 | RW-06 resendWaiting: nothing waiting -> nothing touched, zero summary |
| 118 | 1 | RW-07 resendWaiting: three waiting jobs -> each touched and sent in the order read |
| 133 | 1 | RW-08 resendWaiting: database error on one job -> the rest still sent, error logged |
| 150 | 1 | RW-09 resendWaiting: batch cannot be read -> rejects with the same error |

### Not reachable by unit tests

````text
The query: ACCEPTED, inside the 30-minute limit, and never sent or sent before the cut-off.
That a job sent twice does no harm. "Claim the job" covers that (CJ-05).
The real SQS call.
````

### Assumptions awaiting confirmation

````text
Cooldown length: the task map says it is not set yet. The tests pass a value in, so they do not depend on it.
"Provider switched off": the task map mentions both the provider and generation being off. Only the single generation switch is specified here, because no per-provider switch is described.
Failed send (RW-05): the send time stays saved, so the job waits one cooldown before the next try.
Batch size: passed in as a setting.
````

## Section 25

**Close overdue jobs.** `backend/tests/unit/unit_tests/worker/25-close-overdue.test.ts`. Assumed modules under `backend/src` `worker/maintenance/closeOverdue.ts`. Word §25: 9 cases and 9 runs. Source has 9 declarations and 9 expanded runs. Related dependencies §20, §24, §26, §37.

### Assumed contract and dependencies

````text
Unit: createCloseOverdue({ db, jobs, clock, logger, config: { batchSize } }) returns closeOverdue().
Resolves { found, closed, skipped, failed }. Rejects only when the batch cannot be read.
jobs.listOverdue({ now, limit }) resolves [{ id }]: ACCEPTED jobs past their dispatch deadline.
Per job, inside its own db.transaction: tx.jobs.failIfAccepted(jobId, { safeErrorCode, internalErrorCode, finishedAt }) (resolves { id, org_id, reserved_credits }, or null if the job is no longer ACCEPTED), then tx.wallet.release(orgId, credits), then tx.ledger.insert({...}).
Mocks: standard fake db and tx, where db.commitCount counts the transactions that committed; tx also carries spies for budgets.release, budgets.commitHeld and attempts.get. clock.now() returns NOW; config.batchSize = 10. Unless a case says otherwise: listOverdue resolves [{ id: J13 }]; failIfAccepted resolves { id: J13, org_id: O2, reserved_credits: 2 }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 46 | 1 | CO-01 closeOverdue: accepted two hours ago, never started -> hold returned with a RELEASE row |
| 69 | 1 | CO-02 closeOverdue: batch read -> now and batch size |
| 78 | 1 | CO-03 closeOverdue: closing the job -> GENERATION_FAILED / DISPATCH_DEADLINE_EXCEEDED at NOW |
| 91 | 1 | CO-04 closeOverdue: a worker claimed it a moment ago -> skipped, no money moves |
| 102 | 1 | CO-05 closeOverdue: three overdue jobs -> three committed transactions |
| 113 | 1 | CO-06 closeOverdue: second of three cannot be closed -> others commit, failure logged |
| 129 | 1 | CO-07 closeOverdue: nothing overdue -> no transaction, zero summary |
| 139 | 1 | CO-08 closeOverdue: job never reached the provider -> no budget or attempt functions used |
| 149 | 1 | CO-09 closeOverdue: batch cannot be read -> rejects with the same error |

### Not reachable by unit tests

````text
The query finding only ACCEPTED jobs past their deadline, and the conditional update racing with "Claim the job".
The rollback that keeps a job ACCEPTED when its refund fails (CO-06).
That closing a job frees one of the org's 4 active-job slots. That is the trigger's count.
Decisions confirmed
Ledger actor: rows written here carry actorType: "SYSTEM" and no user id.
````

### Assumptions awaiting confirmation

````text
Internal code: DISPATCH_DEADLINE_EXCEEDED, as the task map suggests.
Batch size: passed in as a setting.
````

### Decisions confirmed in the Word snapshot

````text
Ledger actor: rows written here carry actorType: "SYSTEM" and no user id.
Assumptions awaiting confirmation
Internal code: DISPATCH_DEADLINE_EXCEEDED, as the task map suggests.
Batch size: passed in as a setting.
````

## Section 26

**Expired leases.** `backend/tests/unit/unit_tests/worker/26-expired-leases.test.ts`. Assumed modules under `backend/src` `worker/maintenance/expiredLeases.ts`. Word §26: 14 cases and 19 runs. Source has 14 declarations and 19 expanded runs. Related dependencies §15, §20–21, §24–27, §37.

### Assumed contract and dependencies

````text
Unit: createExpiredLeases({ db, jobs, clock, logger, config: { batchSize } }) returns expiredLeases(). It is given no provider and no queue.
Resolves { found, requeued, failed, reconciling, skipped, errors }. Rejects only when the batch cannot be read.
jobs.listExpiredLeases({ now, limit }) resolves [{ id }].
Per job, inside its own db.transaction, first: tx.jobs.takeExpired(jobId, now), which clears the token and lease if the job is still PROCESSING with a run-out lease. Resolves { id, org_id, reserved_credits, dispatch_deadline, current_attempt_id } or null. Then tx.attempts.get(attemptId).
PREPARED and the dispatch deadline is later than now: tx.attempts.close(attemptId, { failureCode, finishedAt }), tx.jobs.backToAccepted(jobId).
PREPARED and the deadline has passed: tx.attempts.close(...), tx.jobs.markFailed(jobId, { safeErrorCode, internalErrorCode, finishedAt }), tx.wallet.release(orgId, credits), tx.ledger.insert({...}).
SUBMITTING: tx.attempts.markUnknown(attemptId, { failureCode }), tx.jobs.markReconciling(jobId, { resolutionDeadline, internalErrorCode }).
Mocks: standard fake db (with db.commitCount) and tx, which also carries spies for the budgets functions; clock.now() returns NOW; config.batchSize = 10. STUCK12 = listExpiredLeases resolves [{ id: J12 }], takeExpired resolves { id: J12, org_id: O2, reserved_credits: 2, dispatch_deadline: <NOW + 10 minutes>, current_attempt_id: AT12 }, attempts.get resolves { id: AT12, phase: "PREPARED" }. STUCK11 = the same for J11 and AT11 with phase: "SUBMITTING".
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 87 | 1 | EL-01 expiredLeases: worker died before calling the provider -> attempt closed, job back to ACCEPTED |
| 102 | 1 | EL-02 expiredLeases: worker died during the call -> attempt UNKNOWN, job RECONCILING for 15 minutes |
| 119 | 2 | EL-03 expiredLeases: old worker is locked out first (%s) -> takeExpired is the first query in the transaction |
| 138 | 1 | EL-04 expiredLeases: never called but past its 30 minutes -> failed and refunded |
| 165 | 2 | EL-05 expiredLeases: requeue or unknown (%s) -> no money moves |
| 178 | 1 | EL-06 expiredLeases: factory has no provider and no queue -> resolves without error |
| 191 | 1 | EL-07 expiredLeases: handled in the meantime -> nothing else called, skipped |
| 201 | 3 | EL-08 expiredLeases: deadline boundary at %s -> %s |
| 221 | 1 | EL-09 expiredLeases: second of three fails -> others commit, error counted and logged |
| 241 | 2 | EL-10 expiredLeases: attempt that makes no sense (%s) -> no commit, nothing changed, error logged |
| 260 | 1 | EL-11 expiredLeases: nothing stuck -> no transaction, every count 0 |
| 276 | 1 | EL-12 expiredLeases: one of each -> summary counts each ending |
| 295 | 1 | EL-13 expiredLeases: batch read -> now and batch size |
| 304 | 1 | EL-14 expiredLeases: batch cannot be read -> rejects with the same error |

### Not reachable by unit tests

````text
The query finding PROCESSING jobs whose lease is in the past.
That a late worker really cannot write once the token is cleared. That depends on every worker write checking the token in SQL.
That "Resend waiting jobs" then queues the job that went back to ACCEPTED, and "Settle unknown jobs" handles the other.
Decisions confirmed
Ledger actor: rows written here carry actorType: "SYSTEM" and no user id.
````

### Assumptions awaiting confirmation

````text
Deadline exactly now (EL-08): counted as passed.
Failure code: LEASE_EXPIRED for the attempt and for a job that becomes unknown; DISPATCH_DEADLINE_EXCEEDED for a job that is failed for being too old. Both names are chosen for this spec.
Attempt in an unexpected state (EL-10): logged and left as it was, for a person to look at.
A requeued job keeps its held credits and is not sent to the queue here.
````

### Decisions confirmed in the Word snapshot

````text
Ledger actor: rows written here carry actorType: "SYSTEM" and no user id.
Assumptions awaiting confirmation
Deadline exactly now (EL-08): counted as passed.
Failure code: LEASE_EXPIRED for the attempt and for a job that becomes unknown; DISPATCH_DEADLINE_EXCEEDED for a job that is failed for being too old. Both names are chosen for this spec.
Attempt in an unexpected state (EL-10): logged and left as it was, for a person to look at.
A requeued job keeps its held credits and is not sent to the queue here.
````

## Section 27

**Settle unknown jobs.** `backend/tests/unit/unit_tests/worker/27-settle-unknown.test.ts`. Assumed modules under `backend/src` `worker/maintenance/settleUnknown.ts`. Word §27: 18 cases and 25 runs. Source has 18 declarations and 25 expanded runs. Related dependencies §18–21, §26, §37.

### Assumed contract and dependencies

````text
Unit: createSettleUnknown({ db, jobs, storage, finishJob, clock, logger, config: { batchSize } }) returns settleUnknown(). It is given no provider.
Resolves { found, completed, failed, waiting, errors }. Rejects only when the batch cannot be read.
jobs.listReconciling({ limit }) resolves [{ id, org_id, current_attempt_id, resolution_deadline, reserved_credits }].
storage.getObject(key) resolves a Buffer, or null when the key does not exist. Rejects when S3 fails.
Receipt is trusted when: the manifest parses as JSON, its job_id and attempt_id match, the audio file exists, and the audio's size and SHA-256 equal the manifest's bytes and checksum_sha256.
Trusted receipt: finishJob({ jobId, attemptId, mode: "SETTLE", stored, providerRequestId, usage }), with stored built from the manifest. This is the unit of section 19 running without a token; SK-16 specifies that mode.
No trusted receipt and the deadline has passed, inside a db.transaction: tx.jobs.failIfReconciling(jobId, { safeErrorCode, internalErrorCode, finishedAt }) (resolves the job or null), tx.attempts.get(attemptId), tx.attempts.closeUnknownCost(attemptId, { failureCode, finishedAt }), tx.budgets.commitHeld(month, amountMicroUsd), tx.wallet.release(orgId, credits), tx.ledger.insert({...}).
Mocks: standard fake db (with db.commitCount) and tx, which also carries a spy budgets.release; finishJob is a spy resolving { outcome: "COMPLETED" }; clock.now() returns NOW; config.batchSize = 10. DIR10 = "org/" + O7 + "/jobs/" + J10 + "/attempts/" + AT10. MAN = { job_id: J10, attempt_id: AT10, checksum_sha256: ABC_SHA, mime_type: "audio/wav", bytes: 3, duration_ms: 70000, provider_request_id: "mock-req-10", usage: { input_tokens: 100, output_ms: 70000 } }. Unless a case says otherwise: listReconciling resolves [{ id: J10, org_id: O7, current_attempt_id: AT10, resolution_deadline: <NOW - 60 minutes>, reserved_credits: 3 }]; getObject resolves null for every key; failIfReconciling resolves that job; attempts.get resolves { id: AT10, budget_month: "2026-12-01", exposure_micro_usd: 4584 }. "With a receipt" means getObject resolves the JSON text of MAN for the manifest key and Buffer.from("abc") for the audio key.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 123 | 1 | SK-01 settleUnknown: unknown for over an hour, nothing saved -> failed, all credits returned |
| 146 | 1 | SK-02 settleUnknown: where the receipt is looked for -> manifest path built from the ids |
| 154 | 1 | SK-03 settleUnknown: how the job is closed -> GENERATION_FAILED / RECONCILE_TIMEOUT at NOW |
| 167 | 1 | SK-04 settleUnknown: we may have been billed -> held cost committed, attempt closed with cost unknown |
| 182 | 1 | SK-05 settleUnknown: audio saved before the worker died -> finished from the receipt |
| 207 | 1 | SK-06 settleUnknown: still inside its 15 minutes, no receipt -> left waiting |
| 217 | 3 | SK-07 settleUnknown: deadline boundary at %s -> %s |
| 234 | 3 | SK-08 settleUnknown: files that do not agree (%s) -> not trusted, logged, failed |
| 258 | 3 | SK-09 settleUnknown: receipt that cannot be used (%s) -> not trusted, logged, failed |
| 276 | 1 | SK-10 settleUnknown: receipt turns up after the deadline -> still completed |
| 286 | 1 | SK-11 settleUnknown: S3 is down past the deadline -> job left as it is, counted as error |
| 297 | 1 | SK-12 settleUnknown: settled in the meantime -> no money moves |
| 308 | 1 | SK-13 settleUnknown: factory has no provider adapter -> resolves without error |
| 314 | 1 | SK-14 settleUnknown: second of three fails -> others commit, error logged |
| 329 | 1 | SK-15 settleUnknown: one of each -> summary counts each ending |
| 408 | 2 | SK-16 finishJob: settle mode, %s -> locks with lockReconciling, never lockOwned |
| 482 | 1 | SK-17 settleUnknown: nothing to settle -> read with the batch size, S3 untouched, every count 0 |
| 493 | 1 | SK-18 settleUnknown: batch cannot be read -> rejects with the same error |

### Not reachable by unit tests

````text
Reading real files from S3, and how long a large audio file takes to hash.
The conditional updates racing with the dead-letter run on the same job.
The schema rule that an unknown cost counts as spent. SK-04 follows it.
Decisions confirmed
S3 cannot be reached (SK-11): the job is left for the next round, even past its deadline.
Ledger actor: rows written here carry actorType: "SYSTEM" and no user id.
````

### Assumptions awaiting confirmation

````text
Proof that a receipt is good: size and SHA-256 of the audio both equal the manifest. The task map says "its checksum matches the audio file".
Files that do not agree (SK-08, SK-09): treated as no receipt, and logged.
Receipt after the deadline (SK-10): the receipt wins.
Deadline exactly now (SK-07): counted as passed.
Internal code: RECONCILE_TIMEOUT is a name chosen for this spec.
````

### Decisions confirmed in the Word snapshot

````text
S3 cannot be reached (SK-11): the job is left for the next round, even past its deadline.
Ledger actor: rows written here carry actorType: "SYSTEM" and no user id.
Assumptions awaiting confirmation
Proof that a receipt is good: size and SHA-256 of the audio both equal the manifest. The task map says "its checksum matches the audio file".
Files that do not agree (SK-08, SK-09): treated as no receipt, and logged.
Receipt after the deadline (SK-10): the receipt wins.
Deadline exactly now (SK-07): counted as passed.
Internal code: RECONCILE_TIMEOUT is a name chosen for this spec.
````

## Section 28

**Delete files.** `backend/tests/unit/unit_tests/worker/28-delete-files.test.ts`. Assumed modules under `backend/src` `worker/maintenance/deleteFiles.ts`. Word §28: 14 cases and 14 runs. Source has 14 declarations and 14 expanded runs. Related dependencies §7, §12, §18–19, §37.

### Assumed contract and dependencies

````text
Unit: createDeleteFiles({ assets, storage, voiceProvider, clock, logger, config: { batchSize } }) returns deleteFiles().
Resolves { found, deleted, failed }. Rejects only when the batch cannot be read.
assets.listDeletionPending({ limit }) resolves [{ id, media_type, s3_key, details }].
storage.deleteObject(key) resolves when the file is removed. A NotFoundError counts as success.
voiceProvider.deleteVoice(providerVoiceId) resolves when the voice is removed. A ProviderNotFoundError counts as success.
assets.markDeleted(assetId, now) sets DELETED and deleted_at only if the asset is still pending. Resolves true when a row changed.
Order per asset: S3, then the provider (voices only), then markDeleted.
Mocks: all are spies; assets has no function that removes a row; clock.now() returns NOW; config.batchSize = 10. CLIP = { id: AS2, media_type: "audio", s3_key: "org/x/jobs/y/attempts/z/audio.wav", details: { duration_ms: 70000 } }. VOICE = { id: V1, media_type: "voice", s3_key: "org/x/voices/sample.wav", details: { provider_voice_id: "mock-voice-0001", name: "Narrator" } }. Unless a case says otherwise: listDeletionPending resolves [CLIP]; every deletion resolves; markDeleted resolves true.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 59 | 1 | DL-01 deleteFiles: clip deleted three hours ago -> file removed, then marked DELETED |
| 82 | 1 | DL-02 deleteFiles: batch read -> batch size |
| 91 | 1 | DL-03 deleteFiles: file already gone -> still marked DELETED |
| 101 | 1 | DL-04 deleteFiles: designed voice -> S3 file, then provider voice, then marked DELETED |
| 117 | 1 | DL-05 deleteFiles: voice already gone at the provider -> still marked DELETED |
| 127 | 1 | DL-06 deleteFiles: clip -> provider never touched |
| 135 | 1 | DL-07 deleteFiles: S3 fails -> provider skipped, asset left pending |
| 146 | 1 | DL-08 deleteFiles: provider fails -> asset left pending |
| 156 | 1 | DL-09 deleteFiles: second of three fails -> first and third still deleted |
| 169 | 1 | DL-10 deleteFiles: changed in the meantime -> resolves, not a failure |
| 178 | 1 | DL-11 deleteFiles: voice with no provider id -> file deleted, warning, marked DELETED |
| 189 | 1 | DL-12 deleteFiles: nothing pending -> no deletion, zero summary |
| 200 | 1 | DL-13 deleteFiles: assets offers no row removal -> still resolves with deleted: 1 |
| 209 | 1 | DL-14 deleteFiles: batch cannot be read -> rejects with the same error, nothing deleted |

### Not reachable by unit tests

````text
The real S3 and provider deletions, and what each returns for something already gone.
The query finding only DELETION_PENDING assets, and the conditional update.
That job history and the ledger still read correctly once the file is gone.
````

### Assumptions awaiting confirmation

````text
Which provider holds a voice: one voiceProvider is passed in. The task map's details list has the provider's voice id but not the provider's name.
Manifest file: only the asset's own file (s3_key) is deleted. The task map does not mention the manifest.
Voice with no provider id (DL-11): logged as a warning and still marked DELETED, since there is nothing to delete at the provider.
"Already gone" errors: named NotFoundError and ProviderNotFoundError in this spec.
````

## Section 29

**Check balances.** `backend/tests/unit/unit_tests/worker/29-check-balances.test.ts`. Assumed modules under `backend/src` `worker/maintenance/checkBalances.ts`. Word §29: 7 cases and 9 runs. Source has 7 declarations and 9 expanded runs. Related dependencies §10, §13, §19–20, §23, §25–27, §37.

### Assumed contract and dependencies

````text
Unit: createCheckBalances({ wallet, metrics, logger }) returns checkBalances().
Resolves { checked, mismatches }. Rejects when the read fails.
wallet.listBalanceChecks() resolves one row per wallet: { org_id, available, reserved, ledger_available, ledger_reserved, held_by_jobs }. The three sums are worked out by the query and are null when there is nothing to add up. It is the only database function this unit has.
A wallet agrees when available equals ledger_available, reserved equals ledger_reserved, and reserved equals held_by_jobs. A null sum counts as 0. Amounts are compared as numbers, never as text.
On a difference: logger.error with an object containing code: "BALANCE_MISMATCH" and the org_id, and metrics.count("balance_mismatch", 1).
Mocks: all are spies. GOOD = { org_id: O2, available: "70", reserved: "8", ledger_available: "70", ledger_reserved: "8", held_by_jobs: "8" }. Unless a case says otherwise: listBalanceChecks resolves [GOOD].
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 37 | 1 | CB-01 checkBalances: nightly check of Ravi's wallet -> nothing reported |
| 48 | 3 | CB-02 checkBalances: %s -> error log and metric |
| 66 | 1 | CB-03 checkBalances: wallet has only the read function -> nothing fixed, resolves |
| 73 | 1 | CB-06 checkBalances: org that never had a movement -> null sums count as 0, no mismatch |
| 92 | 1 | CB-07 checkBalances: types differ, amounts agree -> no mismatch |
| 111 | 1 | CB-08 checkBalances: two of three wallets wrong -> each reported |
| 126 | 1 | CB-09 checkBalances: read fails -> rejects with the same error |

### Not reachable by unit tests

````text
The query: that it sums every ledger row of each org, and counts as held only the jobs that are not finished.
That the metric really sets off the alarm, and that a missing "maintenance ran" signal is noticed.
A job changing state while the check reads. The read should be one consistent snapshot.
Decisions confirmed
"Maintenance ran" signal: sent after all six scheduler checks by "Run maintenance" (RM-03, RM-04), not by this check. CB-04 was removed.
````

### Assumptions awaiting confirmation

````text
Amounts beyond 2^53: not tested (CB-05 was removed), for the same reason as in section 6.
Where the sums are made: in one query, so the unit only compares.
Metric name: balance_mismatch is chosen for this spec.
````

### Decisions confirmed in the Word snapshot

````text
"Maintenance ran" signal: sent after all six scheduler checks by "Run maintenance" (RM-03, RM-04), not by this check. CB-04 was removed.
Assumptions awaiting confirmation
Amounts beyond 2^53: not tested (CB-05 was removed), for the same reason as in section 6.
Where the sums are made: in one query, so the unit only compares.
Metric name: balance_mismatch is chosen for this spec.
````

## Section 30

**Startup.** `backend/tests/unit/unit_tests/worker/30-startup.test.ts`. Assumed modules under `backend/src` `worker/bootstrap.ts`, `worker/handler.ts`. Word §30: 15 cases and 24 runs. Source has 15 declarations and 24 expanded runs. Related dependencies §14–15, §34–37, service config.

### Assumed contract and dependencies

````text
Units: createWorkerBootstrap({ env, ssm, readEnvFile, logger, listEnabledProviders, factories: { createDb, createQueue, createStorage, createProviders } }) returns getRuntime(), resolving { db, queue, storage, providers }. createWorkerHandler({ getRuntime, runJob, handleDeadLetter, runMaintenance, config: { mainQueueArn, dlqArn } }) returns handler(event).
Secrets from SSM under CONFIG_PATH: DATABASE_URL is always required. After the database is created, listEnabledProviders(db) resolves the names of the providers that have a switched-on pricing rule. GEMINI_API_KEY is required only if "gemini" is among them, and OPENROUTER_API_KEY only if "openrouter" is. The mock provider needs no key.
Routing: an SQS record whose eventSourceARN is the main queue goes to runJob(record, runtime); one from the dead-letter queue goes to handleDeadLetter(record, runtime); a scheduler event goes to runMaintenance(runtime). Anything else rejects.
Mocks: every function is a spy; each factory returns a distinct marker; createProviders returns { mock, gemini, openrouter }; listEnabledProviders resolves ["mock", "gemini", "openrouter"]. config = { mainQueueArn: MAIN_ARN, dlqArn: DLQ_ARN }. Unless a case says otherwise: env = { NODE_ENV: "production", CONFIG_PATH: "/film-assets/prod/worker", JOB_QUEUE_URL: "https://sqs.example/jobs", ASSET_BUCKET: "film-assets-prod" }; ssm.getParameters resolves { DATABASE_URL: DB_URL, GEMINI_API_KEY: "<fixture-gemini-key>", OPENROUTER_API_KEY: "<fixture-openrouter-key>" } with DB_URL = "postgres://<fixture-user>:<fixture-password>@db.example/app". MAIN_EVENT = { Records: [{ messageId: "m1", eventSourceARN: MAIN_ARN, body: JSON.stringify({ job_id: J7 }) }] }. DLQ_EVENT = the same with DLQ_ARN. TICK = { source: "aws.events", "detail-type": "Scheduled Event" }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 107 | 1 | WS-01 getRuntime: fresh copy started by a message -> secrets read from SSM, runtime built from the factories |
| 126 | 1 | WS-02 getRuntime: shared pieces -> each factory called once with its setting, one adapter per provider |
| 144 | 1 | WS-03 getRuntime: database address missing -> rejects naming DATABASE_URL, no factory called |
| 152 | 1 | WS-12 getRuntime: local run -> settings from the .env file, SSM not called |
| 168 | 4 | WS-15 getRuntime: keys for providers in use (row $row: $enabled without $drop) -> key required only when enabled |
| 197 | 1 | WS-04 handler: message from the job queue -> runJob with the record and runtime |
| 210 | 1 | WS-05 handler: message from the dead-letter queue -> handleDeadLetter with the record and runtime |
| 223 | 1 | WS-06 handler: scheduler tick -> runMaintenance with the runtime |
| 235 | 4 | WS-07 handler: event from anywhere else (%s) -> rejects, no mode runs |
| 249 | 2 | WS-08 handler: message cannot choose its route (%s) -> routed by queue address |
| 263 | 1 | WS-09 handler: second event on the same copy -> runtime built once and shared |
| 276 | 3 | WS-10 handler: %s fails -> handler rejects with that same error |
| 288 | 1 | WS-11 handler: nothing secret is logged or put in a rejection |
| 303 | 1 | WS-13 handler: two records in one event -> runJob called for each, in order |
| 314 | 1 | WS-14 handler: startup fails -> handler rejects, nothing runs |

### Not reachable by unit tests

````text
The real SSM call, and that only the worker's role may read the provider keys.
The event shapes AWS really sends, for SQS and for the scheduler.
That SQS redelivers after a failed invocation and moves the message to the dead-letter queue after 5 tries.
The query behind listEnabledProviders, and a model switched on after the worker started: its missing key is only caught at the next cold start.
Decisions confirmed
Provider keys (WS-15): a key is required for every provider that has a switched-on pricing rule, and for no other. Startup reads the pricing rules once to find out.
````

### Assumptions awaiting confirmation

````text
Scheduler event shape: source: "aws.events". If EventBridge Scheduler is used with its own payload, TICK changes.
Batch size: one record per event is expected. Several records are handled one after another (WS-13), and one failure fails the whole invocation.
Setting names: JOB_QUEUE_URL and ASSET_BUCKET are placeholders, as in section 14.
Shared startup code: settings loading behaves as in section 14 (reuse, retry after a failure, no .env in production), so those cases are not repeated here.
````

### Decisions confirmed in the Word snapshot

````text
Provider keys (WS-15): a key is required for every provider that has a switched-on pricing rule, and for no other. Startup reads the pricing rules once to find out.
Assumptions awaiting confirmation
Scheduler event shape: source: "aws.events". If EventBridge Scheduler is used with its own payload, TICK changes.
Batch size: one record per event is expected. Several records are handled one after another (WS-13), and one failure fails the whole invocation.
Setting names: JOB_QUEUE_URL and ASSET_BUCKET are placeholders, as in section 14.
Shared startup code: settings loading behaves as in section 14 (reuse, retry after a failure, no .env in production), so those cases are not repeated here.
````

## Section 31

**Central error handler.** `backend/tests/unit/unit_tests/api/31-error-handler.test.ts`. Assumed modules under `backend/src` `api/middleware/errorHandler.ts`. Word §31: 9 cases and 14 runs. Source has 9 declarations and 14 expanded runs. Related dependencies all mounted Express middleware and routes.

### Assumed contract and dependencies

````text
Unit: createErrorHandler({ logger }) returns an Express error middleware (err, req, res, next).
An ApiError is answered with its own status, code and message.
Anything else is answered with status 500, error.code "INTERNAL_ERROR" and a fixed, generic message. The real error goes to logger.error only.
A body that is not valid JSON (the error Express raises with type: "entity.parse.failed") is answered with 400 VALIDATION_FAILED.
If the response has already started (res.headersSent is true), it calls next(err) and writes nothing.
Mocks: the standard fake req, res (with headersSent: false) and next; logger with spies error and warn.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 38 | 1 | EH-01 errorHandler: database failure -> 500 INTERNAL_ERROR with request_id |
| 44 | 1 | EH-02 errorHandler: error with secrets in its message -> nothing internal in the body |
| 52 | 1 | EH-03 errorHandler: unexpected error -> logger.error once with request_id and the error |
| 63 | 1 | EH-04 errorHandler: ApiError from a service -> its own status, code and message |
| 76 | 3 | EH-05 errorHandler: ApiError with status %i -> not logged as an error |
| 86 | 1 | EH-06 errorHandler: response already started -> next(err), nothing written |
| 99 | 4 | EH-07 errorHandler: thrown value %j -> 500 INTERNAL_ERROR without throwing |
| 109 | 1 | EH-08 errorHandler: request without an id -> request_id null |
| 119 | 1 | EH-09 errorHandler: body that is not JSON -> 400 VALIDATION_FAILED 'body:', not logged |

### Not reachable by unit tests

````text
That the handler is really mounted last, after every route.
An unknown URL (no route matched). That is a separate "not found" middleware.
Errors thrown outside Express, for example during startup.
````

### Assumptions awaiting confirmation

````text
Code and message for unexpected errors: INTERNAL_ERROR with one fixed sentence. Take the real code from the API contract if it names one.
Request without an id (EH-08): request_id is null.
Malformed JSON (EH-09): 400 VALIDATION_FAILED with a message starting body:.
An ApiError with a 5xx status is not expected; no case covers it.
````

## Section 32

**Token counter.** `backend/tests/unit/unit_tests/api/32-token-counter.test.ts`. Assumed modules under `backend/src` `shared/tokens.ts`. Word §32: 7 cases and 26 runs. Source has 7 declarations and 26 expanded runs. Related dependencies §9 and provider budgeting.

### Assumed contract and dependencies

````text
Unit: countTokens(text), a pure function with no dependencies. Returns a whole number.
Rule: Math.ceil(characters / 4), where characters are Unicode code points ([...text].length).
It does not clean the text. Trimming and collapsing spaces is done by the caller before counting (ES-05).
Anything that is not a string throws a TypeError.
Mocks: none.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 9 | 6 | TK-01 countTokens: %j -> %i |
| 20 | 2 | TK-02 countTokens: white space in %j counts -> %i |
| 27 | 3 | TK-03 countTokens: %s -> %i |
| 36 | 1 | TK-04 countTokens: 20000 characters -> 5000 |
| 40 | 1 | TK-05 countTokens: same text twice -> same count |
| 48 | 4 | TK-06 countTokens: %j -> throws TypeError |
| 52 | 9 | TK-07 countTokens: %i characters -> whole number %i |

### Not reachable by unit tests

````text
How close this comes to what Gemini or OpenRouter really count. It is an estimate by design; the worker charges by the real audio length.
That Estimate and Submit job both import this function and no other. Sections 9 and 10 fake it.
````

### Assumptions awaiting confirmation

````text
What a character is: a Unicode code point, so one emoji counts once. Counting UTF-16 units instead would change TK-03 row 2 from 1 to 2.
Not a string (TK-06): throws. Validation should make this impossible.
````

## Section 33

**Audio length measurement.** `backend/tests/unit/unit_tests/worker/33-measure-duration.test.ts`. Assumed modules under `backend/src` `worker/audio/measureDuration.ts`. Word §33: 8 cases and 18 runs. Source has 8 declarations and 18 expanded runs. Related dependencies §18 and §34, WAV validation.

### Assumed contract and dependencies

````text
Unit: measureDurationMs(audio, mimeType), a pure function. audio is a Buffer. Returns a whole number of milliseconds, or throws when the file cannot be read.
WAV: find the fmt  chunk for the byte rate and the data chunk for the audio bytes. Length = audio bytes / byte rate x 1000, rounded to the nearest millisecond.
Audio bytes are the smaller of the size the data chunk declares and the bytes really present after its header.
Only audio/wav is supported. Any other type throws.
Test helper: makeWav({ sampleRate, channels, bitsPerSample, dataBytes }) builds a 44-byte header followed by dataBytes zero bytes. Unless a case says otherwise the format is 24000 Hz, 1 channel, 16 bits (48000 bytes per second).
Mocks: none.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 70 | 1 | MD-01 measureDurationMs: 3,360,000 bytes at 48000 B/s (70-second clip) -> 70000 |
| 77 | 3 | MD-02 measureDurationMs: %s -> expected length |
| 85 | 3 | MD-03 measureDurationMs: %i data bytes -> %i ms (nearest) |
| 93 | 1 | MD-04 measureDurationMs: 26-byte LIST chunk before data -> 1000 |
| 102 | 2 | MD-05 measureDurationMs: data chunk declares %s but 48000 bytes present -> 1000 |
| 111 | 5 | MD-06 measureDurationMs: %s -> throws |
| 121 | 2 | MD-07 measureDurationMs: valid WAV with type %s -> throws |
| 128 | 1 | MD-08 measureDurationMs: header only (0 data bytes) -> 0 |

### Not reachable by unit tests

````text
Real files from Gemini and OpenRouter. Keep one real sample from each provider as a test file once they are available.
Compressed formats, if a provider ever returns one.
````

### Assumptions awaiting confirmation

````text
Rounding: to the nearest millisecond.
Declared size larger than the file (MD-05): the bytes really present are used, because some encoders write a placeholder size.
Empty audio (MD-08): returns 0 and does not throw. "Call the provider" already refuses an empty answer (CP-11).
Formats: WAV only, since the task map shows only audio.wav.
````

## Section 34

**Provider adapters.** `backend/tests/unit/unit_tests/worker/34-provider-adapters.test.ts`. Assumed modules under `backend/src` `worker/providers/gemini.ts`, `worker/providers/openrouter.ts`, `worker/providers/errors.ts`. Word §34: 12 cases and 47 runs. Source has 13 declarations and 48 expanded runs. Related dependencies §17, §28 and §30, HTTP transport.

### Assumed contract and dependencies

````text
Units: createGeminiAdapter({ http, apiKey }) and createOpenRouterAdapter({ http, apiKey }), each returning { generate(request, { signal }) }. The adapter that serves Voice Design also has deleteVoice(providerVoiceId).
http({ url, method, headers, body, signal }) resolves { status, headers, body } and rejects when the network fails. It is the only way out of the adapter.
generate resolves { audio, mime_type, duration_ms, provider_request_id, usage } where audio is a non-empty Buffer.
generate rejects with a ProviderRejectedError for status 400, 401, 403, 422 and 429: bad input, bad key, or quota, none of which is billed.
generate rejects with any other error for every other failure: 408, any 5xx, a network failure, an abort, or a 2xx answer with no audio in it.
Exactly one http call per generate. No retry, whatever the answer.
Mocks: http is a spy. OK is, for each adapter, a 200 answer in that provider's own format carrying a small audio payload and a request id. REQ = { model: "mock-tts", speakers: [{ name: "Maya", voice: "kore" }], turns: [{ speaker: "Maya", text: "Hello there." }] }. apiKey = "<synthetic-api-key>".
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 137 | 2 | PA-01 ${adapter.name}.generate: provider returns audio -> audio, mime_type, request id, usage |
| 151 | 2 | PA-02 ${adapter.name}.generate: OK answer -> http called exactly once |
| 159 | 6 | PA-03 ${adapter.name}.generate: http gives %s -> rejects, no retry |
| 171 | 10 | PA-04 ${adapter.name}.generate: status %i -> ProviderRejectedError |
| 182 | 10 | PA-05 ${adapter.name}.generate: status %i -> rejects, not a ProviderRejectedError |
| 194 | 4 | PA-06 ${adapter.name}.generate: network failure %s -> rejects, not a ProviderRejectedError |
| 206 | 2 | PA-07 ${adapter.name}.generate: time limit aborts -> same signal reached http, not a ProviderRejectedError |
| 228 | 2 | PA-08 ${adapter.name}.generate: status 401 -> key sent in a header, not the URL, never in the error |
| 240 | 2 | PA-09 ${adapter.name}.generate: OK answer -> body sent carries model, voice and text |
| 252 | 2 | PA-10 ${adapter.name}.generate: 200 with no audio -> rejects, not a ProviderRejectedError |
| 261 | 2 | PA-11 ${adapter.name}.generate: OK without request id -> provider_request_id null |
| 278 | 1 | PA-12 deleteVoice: exactly one adapter serves Voice Design |
| 282 | 3 | PA-12 deleteVoice: status %i -> %s, one http call |

### Not reachable by unit tests

````text
The real providers: their URLs, the exact shape of their requests and answers, and what they really bill.
That the HTTP library's own automatic retries are switched off. PA-03 only proves the adapter makes one call through http.
Rate limits and quotas as they behave in production.
````

### Assumptions awaiting confirmation

````text
Which answers are a clear refusal: 400, 401, 403, 422 and 429, from the task map's "bad input, quota not billed, bad key". Whether each provider really bills nothing for these must be checked against its documentation.
Request and answer formats: not pinned here. PA-09 only checks that the model, voice and text are in the body, and OK is whatever each provider really returns. Fill both in from the provider documentation before coding.
Where the key goes: in a header for both providers.
Which adapter has deleteVoice: not stated in the task map.
SFX, BGM and Voice Design requests: only a TTS request is exercised.
````

## Section 35

**Run a job.** `backend/tests/unit/unit_tests/worker/35-run-job.test.ts`. Assumed modules under `backend/src` `worker/runJob.ts`. Word §35: 15 cases and 38 runs. Source has 15 declarations and 38 expanded runs. Related dependencies §15–21 and §30.

### Assumed contract and dependencies

````text
Unit: createRunJob({ claimJob, authorizeCall, callProvider, storeAudio, finishJob, failAndRefund, markUnknown, logger }) returns runJob(record).
Resolves when the message is dealt with, so it is deleted. Rejects when a step rejects, so the message stays on the queue.
Flow: claimJob: SKIP ends the run. authorizeCall: LOST ends the run; REFUSED goes to failAndRefund. callProvider: REJECTED goes to failAndRefund; NO_AUDIO goes to failAndRefund with costUnknown: true. storeAudio: UNKNOWN goes to markUnknown. Otherwise finishJob.
What is handed on: { job, attemptId, token } from the claim; { provider, model, input } from the authorization; the audio, type, request id and usage from the provider; the STORED result from the store.
Mocks: all seven steps are spies. HAPPY = claimJob resolves { outcome: "CLAIMED", job: JOB7, attemptId: AT7, token: TOK7 }; authorizeCall resolves { outcome: "AUTHORIZED", provider: "mock", model: "mock-tts", input: INPUT }; callProvider resolves { outcome: "AUDIO", audio: Buffer.from("abc"), mimeType: "audio/wav", durationMs: 70000, providerRequestId: "mock-req-7", usage: {} }; storeAudio resolves STORED7 = { outcome: "STORED", audioKey: "k", manifestKey: "m", bytes: 3, checksumSha256: ABC_SHA, durationMs: 70000, mimeType: "audio/wav" }; finishJob resolves { outcome: "COMPLETED", assetId: AS1, chargedCredits: 6 }; failAndRefund resolves { outcome: "FAILED" }; markUnknown resolves { outcome: "RECONCILING" }. Each case starts from HAPPY and changes one step.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 91 | 1 | RJ-01 runJob: everything works -> five steps in order, no other ending |
| 110 | 1 | RJ-02 runJob: hand-over between steps -> each step receives what the one before produced |
| 141 | 1 | RJ-03 runJob: duplicate or unreadable message -> run ends after the claim |
| 151 | 1 | RJ-04 runJob: another run owns the job -> run ends with no ending |
| 163 | 4 | RJ-05 runJob: call not allowed (%s) -> fail and refund, provider not called |
| 179 | 1 | RJ-06 runJob: provider refuses -> fail and refund, nothing billed |
| 194 | 3 | RJ-07 runJob: no audio came back (%s) -> fail and refund with cost counted as spent |
| 213 | 2 | RJ-08 runJob: audio could not be saved (%s) -> mark as unknown |
| 233 | 1 | RJ-09 runJob: taken over at the last step -> resolves, no other ending |
| 243 | 7 | RJ-10 runJob: never a second call (%s) -> provider called exactly once |
| 272 | 4 | RJ-11 runJob: never a call without authorization (%s) -> provider not called |
| 289 | 5 | RJ-12 runJob: a step fails (%s) -> rejects with that same error |
| 315 | 1 | RJ-13 runJob: database fails after the audio is stored -> no refund, no unknown, rejects |
| 325 | 5 | RJ-14 runJob: one ending only (%s) -> exactly one ending, called once |
| 343 | 1 | RJ-15 runJob: provider step rejects -> treated as no audio, called once |

### Not reachable by unit tests

````text
Two deliveries of the same message running at the same moment. Only the database update in "Claim the job" decides which one wins.
The worker dying between two steps. "Expired leases" and "Settle unknown jobs" clean that up.
That the whole run fits inside the Lambda's 150 seconds and the 180-second lease.
````

### Assumptions awaiting confirmation

````text
Finish fails after the audio is saved (RJ-13): the run fails and nothing else is done. The redelivered message is skipped by the claim, the lease runs out, and the scheduler settles the job from its receipt.
Provider step rejects (RJ-15): treated like no audio, since a call may have gone out.
Ending fails (RJ-12): the run fails. The job stays PROCESSING until its lease runs out and the scheduler takes over.
````

## Section 36

**Handle a dead letter.** `backend/tests/unit/unit_tests/worker/36-handle-dead-letter.test.ts`. Assumed modules under `backend/src` `worker/handleDeadLetter.ts`. Word §36: 5 cases and 9 runs. Source has 5 declarations and 9 expanded runs. Related dependencies §22–23 and §30.

### Assumed contract and dependencies

````text
Unit: createHandleDeadLetter({ lookAtJob, dlqFailAndRefund }) returns handleDeadLetter(record). It is given nothing else: no provider, no queue, no claim step.
Resolves when the message is dealt with. Rejects when a step rejects, so the message stays.
Mocks: both steps are spies. Unless a case says otherwise: lookAtJob resolves { outcome: "FAIL_AND_REFUND", job: { id: J16 }, attempt: null }; dlqFailAndRefund resolves { outcome: "FAILED" }.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 24 | 4 | HD-01 handleDeadLetter: leave it (%s) -> no fail and refund, resolves |
| 36 | 1 | HD-02 handleDeadLetter: nobody is looking after the job -> fail and refund by job id |
| 47 | 1 | HD-03 handleDeadLetter: settled in the meantime -> resolves |
| 54 | 2 | HD-04 handleDeadLetter: %s fails -> rejects with that same error |
| 65 | 1 | HD-05 handleDeadLetter: factory receives only the two steps -> resolves without error |

### Not reachable by unit tests

````text
What happens to a dead-letter message that keeps failing. The dead-letter queue has no further queue behind it; the alarm is the only signal.
````

### Assumptions awaiting confirmation

````text
Only the job id is passed on (HD-02). The update in section 23 re-reads the job and re-checks its state, so the job object read in section 22 is not trusted for the write.
````

## Section 37

**Run maintenance.** `backend/tests/unit/unit_tests/worker/37-run-maintenance.test.ts`. Assumed modules under `backend/src` `worker/runMaintenance.ts`. Word §37: 7 cases and 12 runs. Source has 7 declarations and 12 expanded runs. Related dependencies §24–30 and cloud monitoring.

### Assumed contract and dependencies

````text
Unit: createRunMaintenance({ checks, metrics, logger }) returns runMaintenance(). checks is { resendWaiting, closeOverdue, expiredLeases, settleUnknown, deleteFiles, checkBalances }.
Order: as the task map lists them: resend waiting jobs, close overdue jobs, expired leases, settle unknown jobs, delete files, check balances. Each starts only after the one before has settled.
A check that rejects is logged with logger.error (naming the check) and counted with metrics.count("maintenance_check_failed", 1). The remaining checks still run.
At the end, always: metrics.count("maintenance_ran", 1).
Resolves { ran: 6, failed, results }, where results holds each check's own summary or its error. It does not reject because a check failed.
Mocks: the six checks are spies resolving a small summary object each; metrics.count and logger.error are spies.
````
### Authored assertions by declared behavior

Case titles summarize the checks encoded in the test file. Counts expand parameter rows and enclosing adapter suites.

| Source line | Runs | Declared assertion |
|---|---:|---|
| 36 | 1 | RM-01 runMaintenance: ordinary tick -> six checks once each, in order |
| 46 | 1 | RM-02 runMaintenance: no two checks overlap -> second waits for the first to settle |
| 62 | 1 | RM-03 runMaintenance: clean tick -> maintenance_ran once, after the sixth check |
| 74 | 6 | RM-04 runMaintenance: %s fails -> the other five still run, resolves, signal sent once |
| 89 | 1 | RM-05 runMaintenance: a failure is visible -> logged naming the check, counted |
| 104 | 1 | RM-06 runMaintenance: everything fails -> all six called, six errors, signal still sent |
| 116 | 1 | RM-07 runMaintenance: summary -> ran 6, failed 1, each check's own result |

### Not reachable by unit tests

````text
That the six checks together finish within the Lambda's time limit.
Two ticks overlapping, if one run takes longer than 15 minutes.
That a missing "maintenance ran" signal really raises an alarm.
````

### Assumptions awaiting confirmation

````text
Order of the checks: as listed in the task map. With that order, a job that "Expired leases" puts back to waiting is only re-sent on the next tick. Running "Expired leases" and "Close overdue jobs" before "Resend waiting jobs" would save up to 15 minutes; say if you want that.
A failed check does not fail the run. It is logged and counted, and the tick still counts as having run.
Metric names: maintenance_ran and maintenance_check_failed are chosen for this spec.
````

## Shared assumptions and unit author decisions

````text
These apply to every section. They are choices made so the tests have something fixed to target, and are still awaiting confirmation.
Framework: Vitest with TypeScript. Jest needs no changes beyond imports.
Dependencies are passed in. Every middleware and handler is built by a factory that receives its dependencies, so a test can hand it fakes.
Database access goes through named query functions (for example users.findByIssuerSub). Unit tests fake those functions. What the SQL itself does (unique indexes, triggers, conditional updates, filters, ordering) needs a real Postgres, so each section lists it under "not reachable by unit tests".
Standard error body: { error: { code, message, request_id } }. Unless a case gives the text, message is only checked to be a non-empty string.
Unexpected errors are not answered in place. The unit calls next(err) and a central error handler turns that into a 500. That handler is specified in section 31.
ApiError(status, code, message): a function that is not itself a handler (for example the estimator) reports a refusal by rejecting with an ApiError. The handler that called it answers with the standard error body.
Credit amounts are numbers inside the code. schema.ts reads the bigint columns with mode: "number", so query functions return and receive numbers. Only API request and response bodies carry amounts as strings.
Worker steps are plain async functions, each built by a factory. Each resolves a result object with an outcome field that tells the worker which step runs next. The functions that chain the steps are specified in sections 35 to 37.
Transactions: db.transaction(fn) calls fn(tx), where tx carries the named query functions. The commit happens when fn resolves and the rollback when it rejects.
Time and randomness are passed in: clock.now() and newToken(), so tests can fix both.
Decisions confirmed on 9 December 2026
Each of these was an open assumption. The sections named in the last column were changed to match, and each lists the decision under "Decisions confirmed".
# | Question | Decision | Sections and cases
1 | Provider gives no answer in time | Fail and refund at once; count our cost as spent | 17, 20, 21: CP-06, FR-13, FR-14, MU-08
2 | Rounding of our provider cost | Always up to a whole micro-USD | 16, 19, 20, 23, 27: AC-11
3 | S3 unreachable while settling, deadline passed | Leave the job for the next round | 27: SK-11
4 | S3 write refused because our own file is already there | Count as written; never replace | 18: SA-09
5 | Same admin grant sent twice | Answer 200 with the current balance; move nothing | 13: AD-10
6 | Switched-off model in the catalog | Listed, with enabled: false on the model | 8: CT-03, CT-04, CT-05
7 | Job or clip pointed at a project that cannot take it | 400 VALIDATION_FAILED for archived, missing and other-org alike | 10, 12: SJ-17, AS-10
8 | Queue message that cannot be read | Log an error and delete it | 15, 22: CJ-08, LJ-10
9 | How input tokens are counted | Characters / 4, rounded up | 9, 32: TK-01
10 | Which TTS text is counted | Turn texts only, joined with a line break | 9: ES-05, ES-06
11 | Provider keys needed for the worker to start | Only for providers with a switched-on pricing rule | 30: WS-15
12 | actor_type on ledger rows | USER for Submit job; SYSTEM for worker and scheduler | 10, 19, 20, 23, 25, 26, 27
13 | Limit of 2 unknown jobs per org | 409 UNKNOWN_JOB_LIMIT_REACHED, checked before the transaction | 10: SJ-26
14 | "Maintenance ran" signal | Sent after all six scheduler checks | 29, 37: RM-03, RM-04
15 | Status shown for an unknown job | PROCESSING; RECONCILING is never sent | 10, 11: SJ-27, JS-06
16 | Units with no row in the task maps | Seven sections added | 31 to 37
````


### `backend/tests/unit/unit_tests/DECISIONS.md`

Source lines 1–176.

````md
# Unit tests: decisions and conventions

Read this before you add, change or make these tests pass. It lists every choice
made while turning `Unit Test Specifications.docx` into code that the spec does
not settle by itself. The spec is still the source of truth for what each case
expects. This file covers only what the spec left open.

## TL;DR for agents

- **Status:** the tests are written before the code. None of the 37 units exist in `backend/src`
  yet, so every test file fails at import until the module is created. That is expected.
- **Scope:** 37 sections, 460 case IDs, 760 runs. One file per section:
  `api/NN-*.test.ts` and `worker/NN-*.test.ts`, where `NN` is the spec section number.
- **Find a case:** `grep -rn "RC-04" unit_tests/`. Every test name starts with its case ID.
- **Implementing a unit:** create the module at the path in the [module map](README.md#modules-under-test),
  export the named factory, then run that one file:
  `npx vitest run --config unit_tests/vitest.config.ts worker/19-finish-job.test.ts`
- **Do not** loosen an assertion to make code pass. If the code and a test disagree, check
  the spec case first. If the test is wrong, fix it and note it in the [change log](#change-log).
- **Do not** edit `helpers/` for one section's needs. Put section-specific helpers inside
  that test file.

## 1. How the tests are organised

| Decision | Choice | Why |
|---|---|---|
| Framework | Vitest + TypeScript | The spec says so ("Jest needs no changes beyond imports"). |
| Location | `unit_tests/` at the repo root (the folder already existed) | The user created it. See [§6](#6-known-gaps-and-open-items) for the problem this causes with packages. |
| One file per spec section | `NN-kebab-name.test.ts` | Keeps spec and code side by side. `NN` sorts the files in spec order. |
| API or worker folder | Decided by the spec's "Lambda" column | Sections 1–14, 31, 32 are in `api/`. Sections 15–30, 33–37 are in `worker/`. |
| Test names | `<ID> <unit>: <condition> -> <result>` | The spec's naming rule, with the case ID in front so it can be grepped. |
| Row cases | `it.each`, one row per spec row | The spec says "run once per row". A few cases whose rows check *different things* are written as separate `it`s labelled `(row 1)`, `(row 2)`. This applies to FU-13, VI-07, ES-17, JS-07, JS-13, AD-13 and AD-22. |
| Section 34 | `describe.each` over both adapters | The spec says every case runs once per adapter. |
| Header comment | Each file starts with the contract it assumes | So a reader does not need the docx open. |
| Isolation | Fakes are rebuilt per test (`beforeEach` or builder functions). `restoreMocks` and `clearMocks` are on in `vitest.config.ts` | The spec rule says tests are independent. |

## 2. Module paths (chosen, not in the spec)

The spec names the factories (`createReadCaller`, ...) but no files. The full table
is in [README.md](README.md#modules-under-test). The overall pattern:

```
backend/src/
  shared/      errors.ts (ApiError, ActiveJobLimitError), tokens.ts (countTokens)
  api/         middleware/*, handlers/*, services/estimator.ts, bootstrap.ts
  worker/      steps/*, deadLetter/*, maintenance/*, providers/*, storage/errors.ts,
               audio/measureDuration.ts, bootstrap.ts, handler.ts,
               runJob.ts, handleDeadLetter.ts, runMaintenance.ts
```

- Imports use the `.js` suffix (`"../../backend/src/api/middleware/readCaller.js"`), the same as
  the example `foundation.test.ts` and ESM output.
- **Error classes the spec mentions without a home:**

| Class | Module | Used by |
|---|---|---|
| `ApiError(status, code, message)` | `shared/errors.ts` | §6–§13. Assumed to have `.status` and `.code`, and to be checkable with `instanceof`. |
| `ActiveJobLimitError` | `shared/errors.ts` | §10. Built with `new ActiveJobLimitError()` and no arguments. |
| `ProviderRejectedError` | `worker/providers/errors.ts` | §17, §34 |
| `ProviderNotFoundError` | `worker/providers/errors.ts` | §28 (DL-03), §34 (PA-12) |
| `AlreadyExistsError` | `worker/storage/errors.ts` | §18 (SA-09) |
| `NotFoundError` | `worker/storage/errors.ts` | §28 (DL-03) |

If you move a module, update the imports and the README table in the same change.

## 3. Shared helpers (`helpers/`)

| Helper | What it does | Decision |
|---|---|---|
| `fixtures.ts` | Every short name from the spec's fixture lists (`U2`, `O2`, `J7`, `NOW`, `INPUT`, `KEY`, `ABC_SHA`, ...) | `Jn`, `ATn` and `TOKn` come from `jobId(n)`, `attemptId(n)` and `tokenId(n)`. `makeJob7()` returns a **fresh copy** each time, so a test that changes the job cannot affect another test. Postgres errors are factories (`makeUniqueViolation()` and so on), so every test gets its own instance. |
| `http.ts` | The spec's standard `req`, `res` and `next` fakes, `bodyOf(res)`, and `expectErrorResponse(res, status, code, { requestId?, message? })` | `res.status` returns `res`. `res` also has `set`, `setHeader`, `send`, `end` and `sendStatus` (which calls `status` and then `end`), so a handler can use any normal Express style. Error messages are only checked to be non-empty strings, as the spec says. |
| `db.ts` | `makeFakeDb(tx)`, built exactly as the spec describes it (`transaction`, `committed`, `commitCount`); `makeClock(NOW)`; `makeLogger()` | `tx` can be flat (`tx.insertLedger`) or grouped (`tx.ledger.insert`). The section contracts use groups. |

## 4. How common spec phrases are asserted

These patterns repeat across sections. Keep using them so the files stay consistent.

| Spec says | Test does |
|---|---|
| "before any other query", "in contract order", "after X" | Compares `mock.invocationCallOrder` across spies. |
| "after X **resolved**" | X's fake sets a flag after an `await`, and the next spy reads it (e.g. SJ-08, RW-01, DL-01). |
| "inside the transaction", "every query on its tx" | The test wraps `db.transaction` and records the `tx` it passes in, or checks the exact set of tx functions called. |
| "committed" or "rolled back" | `db.committed` and `db.commitCount` from the fake db. |
| "does not throw" / "never rejects" | Awaits the call inside `Promise.resolve().then(...)`, so a synchronous throw fails the test too (CP-12, SA-11, RC-10, VI-12, EH-07). |
| "no success status sent" | `res.status` never called with 200/201/204, **and** `res.json` never called. |
| "resolves" with no value given | `resolves.not.toThrow()`. The return value is not pinned down. |
| "changes nothing" | A frozen deps object, or "not called" checks on every write spy (e.g. LJ-11). |
| "nothing leaks" (secrets, request data) | Every logger argument, error messages and stacks included, is turned into text and checked for the marker (e.g. SU-12 checks for `<fixture-password-marker>`). |
| Timeouts | `vi.useFakeTimers()` inside a nested `describe`, with real timers restored after each test (CP-06 to CP-08). |

## 5. Per-section interpretations

These are places where the spec case left a detail open and the test had to pick one.
If the implementation chooses differently, change the test and log it below.

| Section | Case(s) | Decision |
|---|---|---|
| §1 Read the caller | RC-10 | To remove one layer of the claims path, the test builds the full `apiGateway` object and sets that layer to `undefined`. |
| §3 Check org access | OA-06 | "Org that does not exist" uses a made-up valid id ending in `...0099`. |
| §4 Validate | all | Imports `zod` directly to build the schemas passed to `validate()`. |
| §5 Profile | PF-03 | The team org ids `"o-z"` and `"o-a"` are made up. The spec gives only names. |
| §9 Estimate | ES-03 | The handler passes `req.body` to `estimator.estimate`. |
| | ES-07/08 | Each input is built to cross exactly one limit. |
| | ES-12 | The Voice Design model is `"mock-voice"` with a 200-character limit, and the input is `{ description: "A warm, calm narrator" }`. The spec gives neither. |
| | ES-15 | "Cleaned input" is checked as `turns[0].text === "Hello there."`, not deep-equal, because `normalizeInput` may add fields such as `voice_kind`. |
| §7 Projects | PJ-06/07/08 | The fake `projects.update` returns the existing row merged with the changes. |
| §10 Submit job | SJ-25 | Row 1 reorders the keys in the nested input objects too, not just the top-level ones. |
| §11 Job status | JS-08 to JS-10 | Paging asks `jobs.list` for limit + 1 rows. `before.createdAt` is a `Date`. |
| | JS-11 row 3 | The cursor format is opaque. `stripIdFromCursor` assumes **base64url JSON** with an `id` key, and falls back to a `<created_at><sep><id>` string. **This test breaks if the cursor is encoded any other way.** |
| §12 Assets | AS-12 to AS-14 | A delete answers `204` with no `res.json`. |
| §13 Admin | AD-21 | Before removing the reason, the test checks that the valid body passes, so the failure can only come from the missing reason. |
| §14 API startup | SU-04 | The two calls overlap: the SSM answer is held back until both calls have been made. |
| §15/§16 | CJ-04, AC-05 | Tx use is checked by wrapping `db.transaction`. AC-05 checks `db.committed` inside the `.then` of `authorizeCall`. |
| §18 Store audio | SA-06 | One `sleep` per failed try. |
| §19 Finish job | FJ-09 | The order of the six writes is checked, and that the lock comes first. The order of the three reads is not checked, because the spec gives none. |
| §22 Look at job | LJ-07 row 1 | Also checks that `findWithAttempt` is not called, matching LJ-06. |
| §27 Settle unknown | receipts | `storage.getObject` returns `Buffer.from(JSON.stringify(manifest))`. |
| | SK-16 | Uses the **real** `createFinishJob` from §19 in SETTLE mode, with the §19 defaults and J10/AT10. It expects cost 12000, charge 6, return 2. |
| §30 Worker startup | WS-09/11/14 | The real `createWorkerBootstrap` is plugged into `createWorkerHandler`, to prove that SSM and the factories run once. The factories are called with plain values: `createDb(DB_URL)`, `createQueue(url)`, `createStorage(bucket)`. |
| §31 Error handler | EH-03 | The first argument to `logger.error` contains `request_id: "req_test"`. The error can be in any argument. |
| | EH-05 | The codes for 400, 402 and 409 are `VALIDATION_FAILED`, `INSUFFICIENT_CREDITS` and `MODEL_DISABLED`. |
| | EH-09 | The JSON parse error is an `Error` with `type: "entity.parse.failed"` and `status: 400`, matching Express body-parser. |
| §32 Token counter | TK-03 | Uses the literal characters नमस्ते (6 code points) and 😀🎬🎤🎵. |
| §33 Audio length | all | WAV buffers are built in code by `makeWav()`. There are no binary fixture files. |
| §34 Provider adapters | OK bodies | **The response shapes are made up.** Gemini: `responseId` + `candidates[].content.parts[].inlineData`. OpenRouter: `id` + `choices[].message.audio.data`. Bodies reach `http` as parsed objects. Update them once the real adapters exist. |
| | PA-08 | The key check passes if any header contains the API key. The header name is not checked. |
| | PA-12 | Uses whichever adapter has `deleteVoice`. One extra test, not in the spec's run count, checks that exactly one adapter has it. |

Case numbers that the spec itself removed are left out on purpose: **WL-03**, **CB-04** and **CB-05**.

## 6. Known gaps and open items

1. **Packages are not reachable from `unit_tests/`.** Node looks for packages in parent
   folders, and `backend/node_modules` is not a parent of `unit_tests/`. You need one of:
   - `pnpm add -D vitest zod` at the repo root, **or**
   - moving the folder to `backend/tests/unit/` and changing `../../backend/src/` to `../../src/`
     (the layout the example `foundation.test.ts` assumes).
2. **The tests have not been run.** They have only been type-checked (strict TS, vitest types),
   with no errors other than "cannot find module".
3. **The spec's "Assumptions awaiting confirmation"** (at the end of each section in the docx)
   are still open. The tests follow the assumed answer. If one is decided differently, update
   that section's file.
4. **Not reachable by unit tests:** SQL behaviour (unique indexes, conditional updates,
   triggers), real AWS and provider calls, and adapter wiring. Each section lists these under
   "Not reachable by unit tests". They need integration tests, which are not written here.

## 7. Decisions confirmed in the spec (9 Dec 2026)

These are settled. Do not reopen them in tests.

| # | Topic | Decision | Cases |
|---|---|---|---|
| 1 | Provider times out | Fail and refund at once. Our cost counts as spent. | CP-06, FR-13, FR-14, MU-08 |
| 2 | Rounding provider cost | Always up to a whole micro-USD | AC-11 |
| 3 | S3 unreachable while settling, deadline passed | Leave the job for the next round | SK-11 |
| 4 | S3 write refused because our file is already there | Count it as written. Never replace it. | SA-09 |
| 5 | Same admin grant sent twice | 200 with the current balance. Nothing moves. | AD-10 |
| 6 | Switched-off model | Listed, with `enabled: false` | CT-03 to CT-05 |
| 7 | Job or clip pointed at an unusable project | 400 `VALIDATION_FAILED` (archived, missing or another org's) | SJ-17, AS-10 |
| 8 | Queue message that cannot be read | Log an error and delete the message | CJ-08, LJ-10 |
| 9 | Input tokens | `ceil(characters / 4)` | TK-01 |
| 10 | TTS text counted | Turn texts only, joined with `\n` | ES-05, ES-06 |
| 11 | Provider keys needed for the worker to start | Only for providers with a switched-on pricing rule | WS-15 |
| 12 | `actor_type` on ledger rows | `USER` for Submit job; `SYSTEM` for the worker and scheduler | §10, 19, 20, 23, 25–27 |
| 13 | More than 2 unknown jobs per org | 409 `UNKNOWN_JOB_LIMIT_REACHED`, checked before the transaction | SJ-26 |
| 14 | "Maintenance ran" signal | Sent after all six scheduler checks | RM-03, RM-04 |
| 15 | Status shown for an unknown job | `PROCESSING`. `RECONCILING` is never sent. | SJ-27, JS-06 |
| 16 | Units missing from the task maps | Sections 31–37 added | — |

## Change log

Add a line when you change a decision above. Newest first.

| Date | Change | By |
|---|---|---|
| 2026-12-09 | Initial tests for all 37 sections, written from the spec | Claude Code |
````

### `backend/tests/unit/unit_tests/vitest.config.ts`

Source lines 1–15.

````ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: __dirname,
    include: ["api/**/*.test.ts", "worker/**/*.test.ts"],
    environment: "node",
    restoreMocks: true,
    clearMocks: true,
    coverage: {
      provider: "v8",
      include: ["../backend/src/api/**", "../backend/src/worker/**", "../backend/src/shared/**"],
    },
  },
});
````

### `backend/tests/unit/unit_tests/helpers/db.ts`

Source lines 1–63.

````ts
// Standard fake db and tx from "Worker fixtures":
//   tx is an object of spy query functions. db.transaction(fn) is a spy that
//   awaits fn(tx); if that resolves it sets db.committed = true, adds 1 to
//   db.commitCount and resolves the same value, and if it rejects it leaves
//   db.committed = false and rejects with the same error.
import { vi, type Mock } from "vitest";

/** Flat (tx.insertLedger) or grouped (tx.ledger.insert) spy query functions. */
export type FakeTx = Record<string, Mock | Record<string, Mock>>;

export type FakeDb<T extends FakeTx = FakeTx> = {
  tx: T;
  transaction: Mock;
  committed: boolean;
  commitCount: number;
  [key: string]: any;
};

/**
 * Builds a fake db around the given tx spies. Pass a map of query-function
 * names to spies (or to resolved values, which are wrapped in vi.fn()).
 */
export function makeFakeDb<T extends FakeTx>(
  tx: T,
  extra: Record<string, unknown> = {},
): FakeDb<T> {
  const db = {
    tx,
    committed: false,
    commitCount: 0,
    ...extra,
  } as FakeDb<T>;
  db.transaction = vi.fn(async (fn: (tx: T) => unknown) => {
    const value = await fn(tx); // rejection propagates; committed stays false
    db.committed = true;
    db.commitCount += 1;
    return value;
  });
  return db;
}

/** Shorthand: an object of spies, each resolving the given value. */
export function spies<K extends string>(
  values: Record<K, unknown>,
): Record<K, Mock> {
  const out = {} as Record<K, Mock>;
  for (const k of Object.keys(values) as K[])
    out[k] = vi.fn().mockResolvedValue(values[k]);
  return out;
}

/** A fixed clock: clock.now() returns a copy of the given Date. */
export const makeClock = (now: Date) => ({
  now: vi.fn(() => new Date(now.getTime())),
});

/** A logger with spy methods. */
export const makeLogger = () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
});
````

### `backend/tests/unit/unit_tests/helpers/http.ts`

Source lines 1–110.

````ts
// Standard Express fakes from the spec:
//   req = { id: "req_test", headers: {}, params: {}, query: {}, body: {} }
//   res with spies status (returns res) and json; next as a spy.
// "Body" in a case means the argument given to res.json.
import { expect, vi, type Mock } from "vitest";

export type FakeReq = {
  id?: string;
  headers: Record<string, string | undefined>;
  params: Record<string, unknown>;
  query: Record<string, unknown>;
  body: unknown;
  [key: string]: any;
};

export type FakeRes = {
  status: Mock;
  json: Mock;
  set: Mock;
  setHeader: Mock;
  send: Mock;
  end: Mock;
  sendStatus: Mock;
  headersSent: boolean;
  locals: Record<string, unknown>;
};

export function makeReq(overrides: Partial<FakeReq> = {}): FakeReq {
  return {
    id: "req_test",
    headers: {},
    params: {},
    query: {},
    body: {},
    ...overrides,
  };
}

export function makeRes(): FakeRes {
  const res = {
    headersSent: false,
    locals: {},
  } as FakeRes;
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  res.set = vi.fn(() => res);
  res.setHeader = vi.fn(() => res);
  res.send = vi.fn(() => res);
  res.end = vi.fn(() => res);
  res.sendStatus = vi.fn((code: number) => {
    res.status(code);
    return res.end();
  });
  return res;
}

export const makeNext = () => vi.fn();

/** The argument given to res.json (the response "Body"). */
export const bodyOf = (res: FakeRes) => res.json.mock.calls[0]?.[0];

/** The status code passed to res.status. */
export const statusOf = (res: FakeRes) => res.status.mock.calls[0]?.[0];

/** Runs a middleware or handler and awaits it whether it is sync or async. */
export async function run(
  mw: (req: any, res: any, next: any) => unknown,
  req: FakeReq,
  res: FakeRes = makeRes(),
  next: Mock = makeNext(),
) {
  await mw(req, res, next);
  return { req, res, next };
}

/**
 * Asserts the standard error body { error: { code, message, request_id } }.
 * message is only checked to be a non-empty string unless one is given.
 */
export function expectErrorResponse(
  res: FakeRes,
  status: number,
  code: string,
  opts: { requestId?: string; message?: string } = {},
) {
  expect(res.status).toHaveBeenCalledWith(status);
  const body = bodyOf(res);
  expect(body?.error?.code).toBe(code);
  if (opts.message !== undefined) expect(body.error.message).toBe(opts.message);
  else {
    expect(typeof body?.error?.message).toBe("string");
    expect(body.error.message.length).toBeGreaterThan(0);
  }
  if (opts.requestId !== undefined)
    expect(body.error.request_id).toBe(opts.requestId);
}

/** next() was called exactly once with no arguments. */
export function expectNextCleanly(next: Mock) {
  expect(next).toHaveBeenCalledTimes(1);
  expect(next.mock.calls[0]).toEqual([]);
}

/** next(err) was called exactly once with an Error (optionally this exact one). */
export function expectNextWithError(next: Mock, err?: unknown) {
  expect(next).toHaveBeenCalledTimes(1);
  const passed = next.mock.calls[0][0];
  if (err !== undefined) expect(passed).toBe(err);
  else expect(passed).toBeInstanceOf(Error);
}
````

### `backend/tests/unit/unit_tests/helpers/fixtures.ts`

Source lines 1–125.

````ts
// Shared fixtures from "Unit Test Specifications" → "Fixtures used in the cases"
// and "Worker fixtures". Every test file imports its constants from here so the
// short names used in the spec (U2, O2, J7, NOW, INPUT, ...) mean one thing.

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Builds a seed-style UUID: <prefix>-0000-4000-8000-0000000000nn. */
const seedId = (prefix: string, n: number) =>
  `${prefix}-0000-4000-8000-0000000000${pad2(n)}`;

// ── Identity ────────────────────────────────────────────────────────────────
export const ISS = "https://cognito-idp.ap-southeast-2.amazonaws.com/<pool>";

/** Platform admin. */
export const UA = "10000000-0000-4000-8000-000000000001";
/** Ravi, ravi@example.com. */
export const U2 = "10000000-0000-4000-8000-000000000002";
/** Dev. */
export const U4 = "10000000-0000-4000-8000-000000000004";

/** Ravi's personal org. */
export const O2 = "20000000-0000-4000-8000-000000000002";
/** Meena's personal org. */
export const O3 = "20000000-0000-4000-8000-000000000003";
/** Studio Team. */
export const O7 = "20000000-0000-4000-8000-000000000007";

export const P1 = "30000000-0000-4000-8000-000000000001";
export const P5 = "30000000-0000-4000-8000-000000000005";

/** Pricing rule. */
export const R1 = "40000000-0000-4000-8000-000000000001";

// ── Jobs, attempts, tokens ──────────────────────────────────────────────────
/** Jn = job "50000000-0000-4000-8000-0000000000nn". */
export const jobId = (n: number) => seedId("50000000", n);
/** ATn = attempt "60000000-0000-4000-8000-0000000000nn". */
export const attemptId = (n: number) => seedId("60000000", n);
/** TOKn = token "90000000-0000-4000-8000-0000000000nn". */
export const tokenId = (n: number) => seedId("90000000", n);

export const J1 = jobId(1);
export const J3 = jobId(3);
export const J7 = jobId(7);
export const J15 = jobId(15);
export const AT1 = attemptId(1);
export const TOK1 = tokenId(1);

// ── Assets ──────────────────────────────────────────────────────────────────
export const AS1 = "70000000-0000-4000-8000-000000000001";
export const AS2 = "70000000-0000-4000-8000-000000000002";
/** Designed-voice asset. */
export const V1 = "70000000-0000-4000-8000-000000000006";

// ── Idempotency keys ────────────────────────────────────────────────────────
export const KEY1 = "9c2f0000-0000-4000-8000-000000000001";
export const KEY2 = "4d7a0000-0000-4000-8000-000000000002";

// ── Time and queues ─────────────────────────────────────────────────────────
export const NOW = new Date("2026-12-09T06:00:00.000Z");
export const MAIN_ARN = "arn:aws:sqs:ap-southeast-2:000000000000:jobs";
export const DLQ_ARN = "arn:aws:sqs:ap-southeast-2:000000000000:jobs-dlq";

// ── Storage keys ────────────────────────────────────────────────────────────
export const KEY = `org/${O2}/jobs/${J1}/attempts/${AT1}/audio.wav`;
export const MKEY = `org/${O2}/jobs/${J1}/attempts/${AT1}/manifest.json`;

// ── Inputs ──────────────────────────────────────────────────────────────────
/** A TTS input as the browser sends it. */
export const INPUT_REQ = {
  speakers: [{ name: "Maya", voice_id: "kore" }],
  turns: [{ speaker: "Maya", text: "Hello there." }],
};

/** Normalised TTS input. */
export const INPUT = {
  speakers: [{ name: "Maya", voice_id: "kore", voice_kind: "builtin" }],
  turns: [{ speaker: "Maya", text: "Hello there." }],
};

export const INPUT2 = {
  speakers: [
    { name: "Maya", voice_id: "kore", voice_kind: "builtin" },
    { name: "Narrator", voice_id: V1, voice_kind: "designed" },
  ],
  turns: [
    { speaker: "Maya", text: "Hello there." },
    { speaker: "Narrator", text: "And so it began." },
  ],
};

/** A fresh copy each call, so no test can mutate another test's job. */
export const makeJob7 = () => ({
  id: J7,
  org_id: O2,
  project_id: P1,
  service: "tts",
  status: "PROCESSING",
  reserved_credits: 6,
  pricing_rule_id: R1,
  pricing_version: 2,
  billing_details: { input_tokens: 120, estimated_output_ms: 66000 },
  normalized_input: structuredClone(INPUT),
});
export const JOB7 = makeJob7();

/** SHA-256 of Buffer.from("abc"). */
export const ABC_SHA =
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

// ── Errors ──────────────────────────────────────────────────────────────────
const pgError = (code: string, message: string) =>
  Object.assign(new Error(message), { code });

/** Postgres unique violation (23505). Fresh instance per call. */
export const makeUniqueViolation = () =>
  pgError("23505", "duplicate key value violates unique constraint");
/** Postgres check violation (23514). */
export const makeCheckViolation = () =>
  pgError("23514", "new row violates check constraint");
/** Postgres foreign key violation (23503). */
export const makeForeignKeyViolation = () =>
  pgError("23503", "insert or update violates foreign key constraint");
/** new Error("db down"), with no code. */
export const makeDbError = () => new Error("db down");
````
