# Phase 2 — Persistence and Job Contracts Report

**Status:** implemented

**Scope:** additive SQLite contracts and versioned migration only. No queues, workers, Docker, Redis, provider calls, or frontend changes were added.

## Changed implementation

- Advanced `BatchLedger` schema from version 2 to version 3.
- Added distributed analysis and target-contract tables:
  - `distributed_analyses`
  - `analysis_artifacts`
  - `analysis_targets`
  - `target_rule_eligibility`
  - `ibm_artifact_jobs`
  - `ibm_findings`
  - `ai_target_jobs`
  - `target_rule_results`
  - `model_registry`
  - `worker_events`
- Added `fencing_token` to ledger attempts.
- Added public ledger methods for creating analyses, artifacts, targets, target-rule eligibility, IBM jobs/findings, AI target jobs, model registry entries, worker events, AI target claims, per-rule results, and terminal target status.
- Added a `schema-v2` multi-rule validator that requires every eligible rule exactly once, rejects duplicates and unexpected rules, preserves existing `schema-v1` single-rule validation, and retains advisory statuses.
- Added account-limit metadata validation to model eligibility so candidates without explicit account limit metadata are not eligible.

## Migration behavior

- Fresh databases initialize the existing schema and migrate it directly to schema version 3.
- Existing schema-v1 databases receive the owner/lease columns and the Phase 2 contract.
- Existing schema-v2 databases receive only the missing Phase 2 additions.
- Unsupported future schema versions continue to be rejected.
- Phase 2 schema additions are transactional and set `PRAGMA user_version = 3` only after table/index creation succeeds.
- Existing project, snapshot, batch, job, `job_rules`, attempt, result, and usage data remain preserved.
- Credential values are not persisted; model registry entries store credential environment-variable names only.

## Invariants

- An analysis uses one configurable target ceiling without changing the existing local mode.
- Target identity remains analysis-scoped and uses the existing React `projectId` where available.
- IBM work is modeled at artifact level.
- AI work is modeled once per eligible target.
- Eligible and skipped rules are separate records.
- One target may have at most one active AI assignment.
- AI target jobs expose a maximum attempt count of three.
- Stale or duplicate target-rule submissions are rejected by active attempt ID and fencing token.
- Per-rule results require exactly every eligible rule exactly once.
- `cannot_be_assessed` is represented as a target-job terminal status after technical failure.
- Valid `insufficient_context` remains a normal rule result and is not a technical failure.
- Redis/BullMQ are not introduced in this phase.

## Verification

```powershell
Set-Location D:\react-accessibility-checker\backend
npm test -- __tests__/ai/config.test.ts __tests__/ai/batchLedger.test.ts __tests__/ai/assessmentValidation.test.ts
npm run build

Set-Location D:\react-accessibility-checker
git diff --check
git --no-pager status --short --branch
```

Results:

- 59 provider/ledger/validator tests passed.
- Backend TypeScript build passed.
- `git diff --check` passed.

A complete backend run also passed 356 of 358 tests. The project route timeout passed when rerun alone. The separate model-config failure was identified and fixed by requiring account-limit metadata for eligibility; the provider/config suite now passes.

## Remaining gaps

- HTTP 202 analysis lifecycle and status/report endpoints are not implemented; those belong to the API/report phase.
- Redis/BullMQ claim queues and worker services are not implemented.
- Worker HTTP authentication/claim APIs are not implemented.
- The existing live scheduler still uses single-rule `schema-v1` jobs; `schema-v2` persistence validation is available but distributed dispatch remains for later phases.
- External provider verification/fresh quota/error contracts remain an operator/Phase 5 prerequisite.
- Migration tests should be expanded in later phases to cover schema-v2-to-v3 on real ledger copies and rollback failure injection.
