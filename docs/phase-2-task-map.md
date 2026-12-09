# Phase 2 task map

This revision applies to the supplied Lambda task map under assets/. See ADR 0003 for lifecycle and changes to the historical design.

| Entry point | Contract |
|---|---|
| API identity | Verify access claims, account and active membership. First access provisions user, personal org, owner membership and zero-credit account atomically. |
| API project | Create explicitly, list with a cursor, rename, archive or unarchive. Trash and restore under the organization lock. Reject trash with a nonterminal original job. |
| API library | Organization-wide authorized reads with an optional project or unfiled filter. Sign the selected asset's original WAV only for an active asset in an active or archived project, or for an active unfiled asset. |
| API recycle bin | Trash, list, restore and request irreversible purge. Keep parent-trash provenance. Future asset movement changes placement within the same org. |
| API generation, Phase 3 | Organization-scoped estimates and admission. Validate the project when supplied. Commit durable job and credit reservation before SQS. Compare versioned HMAC on replay. |
| Worker, Phase 3 onward | Claim with token and leases, check provider controls before paid submission, persist and verify the WAV and its manifest, then settle. The existing scheduler repairs dispatch and reconciles within fixed deadlines. It moves 15-day trash to purge pending and performs idempotent cleanup. The DLQ branch acknowledges only after durable disposition. |
