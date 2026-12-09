# Phase 2 foundations

Implement the §18 Phase 2 database, identity and private API gate against isolated PostgreSQL 17.7. ADR 0003 supersedes mandatory projects, multi-file output, immediate deletion and storage accounting. Phase 3 owns durable execution, automatic purge and settlement. Frontend MP3 conversion stays in Phase 5.

```mermaid
erDiagram
  ORGANIZATION ||--o{ MEMBERSHIP : has
  USER ||--o{ MEMBERSHIP : holds
  ORGANIZATION ||--|| CREDIT_ACCOUNT : owns
  ORGANIZATION ||--o{ PROJECT : owns
  ORGANIZATION ||--o{ JOB : owns
  ORGANIZATION ||--o{ ASSET : owns
  PROJECT o|--o{ JOB : original
  PROJECT o|--o{ ASSET : placement
  JOB ||--o{ JOB_ATTEMPT : executes
  JOB ||--o| ASSET : produces
  JOB_ATTEMPT ||--o| ASSET : provides
```

1. Reconcile the spec, lifecycle and task map. Retain tenant FKs, financial checks, immutable pricing and ledgers, with corrected column order. Drop the explicit bigint identity maximum and opt into exact bigint runtime handling. Use default operator classes. Restore SQL-only guards via custom migrations and prove the whole history on a disposable DB.
2. Wire transactional first login and membership checks using verified claims. Use an org-first row lock for project lifecycle and asset mutations. Project trash checks nonterminal original jobs while holding the same lock future admission must take. Keep external requests outside transactions.
3. Add private reads and lifecycle commands with bounded keyset pagination and consistent errors. Test authorization, competing logins and bigint API serialization. Reconcile the gateway event inputs and OpenAPI.
4. Adapt fixtures to the exact isolated target. Keep the supplied cases as regression inputs where applicable. Validate job and ledger consistency. Verify reset ownership independently of loopback addressing.
5. Record actual results. Phase 3 follow-up includes idempotent removal and erasure, durable credit reservation and settlement, lease fencing and 15-day automatic purge.

## Verified and deferred

Fresh PostgreSQL 17.7 applied the generated base and custom integrity migrations. The marked Phase 1B database also used the Drizzle migrator and the separate runtime role. The source seed was adapted without its broad truncate step. Its credit/attempt totals, open-credit and voice ownership checks remain. An occupied database now requires the separately verified Compose reset. Pricing figures and disabled service rows are fixture data only.

The local application verifies eight competing first logins, membership and admin authorization, exact bigint balances, archive/trash/restore and irreversible purge requests. The signed gateway forwarded request body and pagination query. The original WAV signer returned a verified local range read. Live authentication, Neon connections and IAM remain deployment acceptance items.

## Phase 3 proposal for review

1. Implement versioned HMAC replay and the transactional credit-reservation path under the organization lock. Keep optional ACTIVE project checks, one active job and the separate reconciliation limit.
2. Add durable dispatch, provider pause and expense exposure and conditional execution fencing. Exercise duplicate delivery, lost dispatch and unknown outcomes locally.
3. Add the existing Worker maintenance purge scan using stored 15-day deadlines and bounded batches. Fence irreversible transitions, preserve independently trashed and moved assets, verify S3 cleanup before erasure and leave financial and replay evidence. Test restore racing expiry and repeated or partial cleanup.
4. Complete the mocked WAV and manifest settlement path and DLQ reconciliation. Keep provider usage mocked and submit a separate Phase 4 validation plan.
