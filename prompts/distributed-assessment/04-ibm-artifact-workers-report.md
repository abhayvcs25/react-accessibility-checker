# Phase 4 — IBM Artifact Workers Report

**Status:** implemented

**Scope:** distribute real IBM artifact scans across three worker instances. No AI model execution or per-target IBM scanning was added.

## Implementation

- Added artifact HTML payload and payload hash to `analysis_artifacts`.
- Added IBM job summary JSON and finding count fields.
- Added ledger methods to:
  - persist artifact payloads
  - claim IBM jobs with a fencing token
  - fetch bounded IBM artifact payloads
  - persist findings and summaries
  - reject stale or duplicate terminal results
- Added the `rac-ibm-artifacts` BullMQ queue.
- Changed IBM workers to use `runBareIbmScan()` instead of the Phase 3 stub processor.
- Kept AI containers on the Phase 3 stub processor; they do not call providers in Phase 4.
- Added authenticated backend endpoints for:
  - IBM artifact enqueue
  - IBM artifact payload fetch
  - IBM result/failure submission
- Added a container-only `.achecker.container.yml` with:
  - the existing IBM policy and report levels
  - container Chromium `--no-sandbox` launch arguments
- Changed the shared Node image from Alpine to Debian slim and installed Chromium for Puppeteer.

## Artifact contract

Each queue item contains only:

- IBM job ID
- analysis ID
- artifact ID
- fencing token

Workers fetch the artifact HTML and source metadata from the authenticated backend endpoint. They do not receive whole uploads or open SQLite.

The worker submits:

- exact IBM summary categories
- issue rule ID, level, message, DOM path, snippet
- worker and fence identity
- success or failure status

The backend persists findings and summary, updates the artifact status, and acknowledges the result.

## Container behavior

- IBM workers: 3 replicas
- AI workers: 5 replicas
- The AI containers remain identical stub containers in Phase 4.
- The IBM containers execute the same real checker code used locally.
- The backend remains the only SQLite writer.
- Redis remains transient delivery infrastructure.

## Verification

```powershell
Set-Location D:\react-accessibility-checker\backend
npm test -- __tests__/ai/batchLedger.test.ts __tests__/runtime/internalRuntime.test.ts __tests__/services/checker.test.ts
npm run build

Set-Location D:\react-accessibility-checker
$env:INTERNAL_WORKER_TOKEN='phase4-validation-token-32-characters'
docker compose build
docker compose up -d
docker compose ps
docker compose logs --tail=50 ibm-worker
docker compose exec -T redis redis-cli keys 'bull:rac-ibm-artifacts:*'
docker compose down -v

git diff --check
```

Results:

- 35 focused ledger/runtime/checker tests passed.
- Backend build passed.
- Docker images rebuilt with Debian slim and Chromium.
- One real native-HTML artifact was enqueued and processed by the IBM worker pool.
- BullMQ reported `bull:rac-ibm-artifacts:completed`.
- Three IBM workers started and exposed distinct container/worker IDs.
- No live model call or provider call was made.

## Remaining gaps

- Distributed project orchestration does not yet create all artifact jobs from a project upload.
- AI target jobs are not scheduled after IBM completion.
- There is no status/report API for IBM progress.
- Worker crash recovery should be exercised with real ledger lease recovery and real stalled BullMQ jobs.
- Source-location mapping for persisted findings will be completed in the distributed project orchestration/report layer.
