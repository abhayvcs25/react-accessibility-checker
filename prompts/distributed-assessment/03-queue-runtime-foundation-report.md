# Phase 3 — Queue and Runtime Foundation Report

**Status:** implemented

**Scope:** Redis/BullMQ foundation, Docker Compose runtime, authenticated internal stub transport, and worker skeletons. Real IBM scans and live model calls are not enabled.

## Added runtime

- Added BullMQ and ioredis backend dependencies and lockfile updates.
- Added `ASSESSMENT_MODE=local|distributed`, defaulting to `local`.
- Added distributed startup validation for `REDIS_URL` and a 32-character `INTERNAL_WORKER_TOKEN`.
- Added BullMQ queues:
  - `rac-ibm-stub`
  - `rac-ai-stub`
- Added bounded queue payloads containing kind, job ID, attempt ID, and fencing token.
- Added lock duration, stalled-job interval, maximum stalled count, and configurable concurrency.
- Added IBM and AI worker skeleton scripts using identical worker software.
- Added authenticated backend work-fetch and result-submit endpoints.
- Added duplicate/late stub result rejection using persisted worker events.

## Docker runtime

- Added `backend/Dockerfile`.
- Added `docker-compose.yml` with:
  - Redis 7 with persistence
  - one backend
  - three IBM worker replicas
  - five AI worker replicas
  - a SQLite ledger volume owned by the backend
- Worker containers do not mount the ledger volume.
- The backend and workers use the repository-supported Node 24 image line.
- IBM workers preserve the backend `.achecker.yml` working configuration in the image.

## Stub behavior

The stub transport proves:

1. Backend enqueue
2. BullMQ delivery
3. Authenticated worker work fetch
4. Backend result acceptance
5. Worker event persistence
6. BullMQ completion
7. Duplicate result rejection

No real IBM compliance call or external provider API call occurs in this phase.

## Local-mode compatibility

Local mode:

- Defaults to `ASSESSMENT_MODE=local`
- Does not require Redis
- Does not require an internal worker token
- Retains the existing synchronous HTTP behavior
- Exposes runtime health as distributed-disabled

## Verification

```powershell
Set-Location D:\react-accessibility-checker\backend
npm run build
npm test -- __tests__/runtime/assessmentMode.test.ts __tests__/runtime/internalRuntime.test.ts
npm test -- __tests__/ai/usage.test.ts
npm test -- __tests__/routes/analyzeProject.test.ts

Set-Location D:\react-accessibility-checker
$env:INTERNAL_WORKER_TOKEN='phase3-validation-token-32-characters'
docker compose config
docker compose build
docker compose up -d
docker compose ps
docker compose logs --tail=20 ibm-worker ai-worker
docker compose exec -T redis redis-cli keys '*:completed*'
docker compose down -v

git diff --check
```

Verification results:

- Phase 3 runtime unit tests: 5 passed.
- Backend build passed.
- Compose configuration validation passed.
- Docker images for backend and both worker roles built successfully.
- Compose smoke stack started with Redis, backend, three IBM workers, and five AI workers.
- Backend runtime health was healthy in distributed mode.
- BullMQ contained both `bull:rac-ibm-stub:completed` and `bull:rac-ai-stub:completed`.
- Worker auth and duplicate-result tests passed.
- Local mode was started without Redis and reported queues disabled.
- Individual usage and project-analysis suites passed when rerun after two broad-suite environment-sensitive failures.
- The final broad backend rerun passed 362 of 363 tests; the remaining real IBM route test exceeded its existing 5-second Vitest timeout under the full suite and passed individually in 2.6 seconds.

## Remaining gaps

- The stub worker does not run IBM or call a model.
- Backend analysis/job lifecycle endpoints are not implemented.
- Workers do not yet fetch real Phase 2 analysis payloads.
- Provider-specific and global distributed rate limiting are not implemented.
- Staggering and provider dispatch belong to later AI phases.
- Crash recovery of real IBM/AI jobs belongs to Phases 4 and 7.
- A worker crashes after claiming but before submitting is recovered only through BullMQ/stalled locks and later Phase 2 attempt recovery.
