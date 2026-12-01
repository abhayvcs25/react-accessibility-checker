# Phase 2 Prompt — Persistence and Job Contracts

You are working in `D:\react-accessibility-checker` on `feature/architecture-redesign`. Read the distributed-assessment README and Phase 1 audit/approved decisions first.

## Objective

Define and implement the smallest additive persistence/API-domain contract needed for durable distributed analyses. Preserve the existing local assessment path and AI ledger data. Do not add queues or workers yet.

## Scope

- Reuse the existing SQLite ledger and schema migration conventions. Add analysis, artifact, extracted target, target-rule eligibility, IBM artifact job/finding, AI target job, model-attempt, per-rule result, model-registry metadata, and worker-event persistence only where the audit proves it is needed.
- Keep the backend as the only SQLite owner. No worker service opens the DB.
- Preserve the existing project target ID (`projectId`) as an analysis-scoped identity where safe; add an explicit analysis association rather than inventing unstable process-local IDs.
- Persist source file/location, artifact association, bounded evidence references, eligible rules, skipped rules/reasons, statuses, timestamps, model/provider/worker assignment, attempts, and completion data required by the approved contract.
- Make result writes idempotent and transactional. Enforce at most one active AI attempt for a target and reject late results whose attempt/fencing token is no longer current.
- Add additive, versioned migrations and safe startup behavior. Do not silently replace/reset an existing ledger or lose current entries.
- Keep provider secrets out of the DB. Persist only safe registry metadata and secret references/environment-variable names.

## Multi-rule result contract

The eventual AI job is one target plus a set of eligible rules. Design result storage for independently validated per-rule results and target-level aggregation. The current ledger already records multiple `ruleIds`, but the current validator accepts a single result object with one `ruleId`; do not mistake the former for a complete multi-rule implementation.

Before coding, honor the Phase 1 decision on the wire status vocabulary. Preserve advisory semantics and existing clients or version/map the response explicitly. Store skipped/non-assessable rules separately so a target-level clean result cannot imply that every project rule was checked.

## Tests and verification

- Fresh database initialization, migration from the current schema, unsupported schema rejection, and migration rollback/error behavior.
- Stable target/artifact association and duplicate insert/idempotent result behavior.
- Concurrent/duplicate active attempt rejection and stale/late result rejection.
- Complete per-rule result persistence contract, including absent, duplicate, and unexpected rule results as applicable to the approved schema.
- Existing `backend/__tests__/ai/batchLedger.test.ts` and related validation/scheduler suites.
- Run backend tests and build; report exact commands and results.

## Constraints

- Do not introduce BullMQ, Redis, Docker, provider clients, or frontend changes in this phase.
- Keep migrations backward-compatible and avoid broad schema renames.
- Do not create mock success-shaped results for missing data.
- Report changed tables, invariants, migration path, and remaining gaps. Stop after Phase 2.
