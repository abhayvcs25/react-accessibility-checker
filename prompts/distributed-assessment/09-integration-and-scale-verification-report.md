# Phase 9 Report — Integration and Scale Verification

**Branch:** `feature/architecture-redesign`  
**Result:** The Phase 9 backend verification suite is green, including the
distributed fake-provider scale matrix and AI worker lease recovery.

The deterministic fake-provider scale matrix and local compatibility checks
passed. The full backend suite, backend build, and diff check passed after
adding bounded AI worker leases, lease renewal, and crash recovery. The recovery
integration test closes and reopens the SQLite ledger across assignment and
recovery boundaries, rejects expired/stale worker submissions, and terminalizes
an abandoned target after three distinct model attempts.

No live provider, paid fallback, or real provider credential was used.

### Current model registry follow-up

The original Phase 9 verification below was recorded with 23 candidate
models. Following live-probe failures, the active registry now contains the
16 retained models listed in `docs/AI_PROVIDER_SETUP.md`; DreamPrompting has
no eligible routes. The existing 4,096-token model limits are unchanged.

## Scope and implementation status

- The Phase 8 lifecycle is implemented: distributed upload acceptance,
  persisted status/report retrieval, IBM and AI progress, and frontend polling.
  Phase 8 implementation files include `backend/src/services/distributedProjectAnalysis.ts`,
  `backend/src/routes/analysisLifecycle.ts`, `backend/src/routes/analyzeProject.ts`,
  `frontend/src/App.tsx`, and `frontend/src/components/AdvisoryReport.tsx`.
- Phase 9 changes in this worktree cover AI attempt assignment, worker result
  handling and lease recovery, a deterministic scale matrix, and Compose
  environment passthrough.
- Phase 6 and Phase 8 report documents were not found. Available reports cover
  Phases 1–5 and 7; their implementation details are not re-certified here.

### Phase 9 worktree files

- `backend/__tests__/services/distributedScale.test.ts` — new 20/60/100/150
  fake-provider matrix.
- `backend/__tests__/runtime/internalRuntime.test.ts` — worker assignment,
  duplicate/late result, and ledger-reopen persistence assertions.
- `backend/__tests__/runtime/aiLeaseRecovery.test.ts` — simulated worker crash,
  lease expiry and renewal, distinct-model reassignment, stale-result fencing,
  and persistence/terminalization across ledger restarts.
- `backend/src/ai/batchLedger.ts` — one-time central-to-worker attempt
  assignment, bounded leases, expiry checks, and atomic requeue or terminal
  state after lease expiry.
- `backend/src/routes/internalRuntime.ts` — validates assignment and result
  ownership; exposes authenticated lease renewal.
- `backend/src/runtime/queueRuntime.ts` — renews leases during provider work
  and aborts work when lease renewal fails; SEA-LION requests use a shared
  Redis sliding-window limiter across the distributed workers.
- `backend/src/ai/config.ts` and `backend/src/ai/providerRegistry.ts` —
  register the 16 remaining operator-attested candidates, filter worker capabilities
  by configured provider credentials, and keep static eligibility distinct
  from runtime readiness.
- `backend/src/ai/nvidiaNimProviderClient.ts` — enforces exact model identity
  for the two remaining NIM routes; the failed Super-VL route and alias
  handling have been removed.
- `backend/__tests__/ai/providerRegistry.test.ts`,
  `backend/__tests__/ai/config.test.ts`,
  `backend/__tests__/ai/nvidiaNimProviderClient.test.ts`, and
  `backend/__tests__/runtime/sharedAiRedisQuota.test.ts` — verify model
  readiness, exact model routing, credential filtering, and the shared
  request limiter without calling a provider.
- `backend/src/services/distributedProjectAnalysis.ts` and
  `backend/src/index.ts` — recover expired attempts using an unused eligible
  model and run the distributed-mode lease reaper every five seconds.
- `backend/__tests__/services/reactSourceAdapter.test.ts`,
  `backend/src/routes/analyzeProject.ts`, and
  `backend/__tests__/routes/analyzeProject.test.ts` — align multi-rule
  assertions with the adapter contract and isolate route tests from repeated
  real IBM checker scans.
- `docker-compose.yml`, `backend/.env.example`, and `README.md` — distributed
  environment passthrough and startup guidance.

## Scale matrix

The test temporarily enables an existing registry candidate in memory and
supplies deterministic completions through the authenticated internal API. The
registry state is restored after the tests. These are fake worker identities
and provider responses in one test process, not five AI or three IBM OS
processes, Redis queue throughput, or a production-capacity benchmark. IBM
scans use the real checker but are serialized by the shared in-process checker.
Latency is measured from test enqueue to the internal work request; RAM is
process RSS delta, and CPU is process user/system time.

| Targets extracted | Eligible targets / rule assessments | AI jobs queued / completed | IBM artifacts / results | Withheld rule assessments | Valid `insufficient_context` rule results | Technical failures / `cannot_be_assessed` targets | Throughput (targets/s) | AI queue latency mean / p50 / p95 / max (ms) | IBM queue latency mean / p95 (ms) | RSS delta (bytes) | CPU user / system (ms) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 20 | 20 / 40 | 20 / 20 | 3 / 3 | 100 | 4 | 0 / 0 | 9.62 | 29.81 / 28.43 / 46.09 / 48.87 | 9.53 / 12.95 | 35,995,648 | 781 / 250 |
| 60 | 60 / 120 | 60 / 60 | 3 / 3 | 300 | 12 | 0 / 0 | 37.56 | 211.09 / 209.55 / 313.72 / 319.44 | 4.21 / 4.49 | 49,295,360 | 1,032 / 187 |
| 100 | 100 / 200 | 100 / 100 | 3 / 3 | 500 | 20 | 0 / 0 | 70.86 | 86.66 / 85.20 / 144.53 / 151.66 | 2.49 / 2.62 | 19,988,480 | 1,062 / 218 |
| 150 | 150 / 300 | 150 / 150 | 3 / 3 | 750 | 30 | 0 / 0 | 89.53 | 115.05 / 109.74 / 201.23 / 211.67 | 3.70 / 4.01 | 73,953,280 | 1,344 / 375 |

Every fixture used all three IBM and five AI worker identities. Each target
had two eligible rules (`BUTTON-PURPOSE-CLARITY`,
`BUTTON-NAME-AMBIGUITY`), one AI job, one model attempt, and exactly one
persisted result per submitted rule. Duplicate AI result submission returned
HTTP 409. The test recorded three scannable native HTML artifacts and three
persisted IBM results in every fixture.

Five other rules per target remained explicitly withheld:

- `BUTTON-ACTION-CONSISTENCY` — no explicit static action/type evidence.
- `ARIA-NAME-CLARITY` and `ARIA-NAME-CONFLICT` — browser-computed accessible
  name/precedence is unavailable.
- `ARIA-NAMING-CONSISTENCY` — cross-file component equivalence is unavailable.
- `CONTENT-TERM-CONSISTENCY` — concept equivalence and omitted/unscanned file
  scope are unavailable.

All fixture reports were `partial`, not clean. `source-excerpt-truncated`
limited coverage at every size; `text-truncated` also appeared at 60, 100, and
150 targets. Thus, 150 targets were extracted and their eligible rules were
completed, but **750 rule assessments were withheld**.

## Recovery and failure-injection findings

The focused provider, validator, ledger, scheduler, and internal-runtime tests
passed (command and totals below). Mock tests exercise malformed responses,
429/cooldown handling, provider 5xx, timeouts/unknown outcomes, quota controls,
lease behavior, result validation, and duplicate/late submissions. They make
no network calls to model providers.

- Duplicate assignment to a second worker is rejected, and a completed or
  duplicate result cannot be persisted again. The ledger enforces at most one
  active AI attempt; attempt history is capped at three distinct model
  attempts.
- Active AI worker assignments have a bounded lease (default 120 seconds).
  Workers renew it over the authenticated backend API at approximately
  one-third of the TTL; failed renewal aborts the provider request.
- The distributed-mode backend reaps expired leases every five seconds.
  Recovery atomically fences the dead attempt and requeues the job on an
  eligible, previously untried model. After three distinct attempts, or when
  no eligible unused model exists, the job is terminalized as
  `cannot_be_assessed`.
- The focused recovery test simulates a worker crash after assignment,
  exercises lease renewal and expiry, reopens SQLite between backend
  lifecycles, recovers work onto two distinct models, and verifies that the
  expired lease and previous worker attempts receive HTTP 409. It verifies
  three distinct attempts, one active attempt at a time, no repeat enqueue
  after terminalization, and persistent `cannot_be_assessed` status.
- The test simulates process boundaries by closing and reopening the ledger
  and HTTP runtime; it does not forcibly kill OS processes at every SQLite
  transaction boundary.
- `docker compose -p rac-accessibility restart redis` was exercised with a
  queued AOF-backed stub job. The job remained `waiting`; backend health
  returned HTTP 200 with both queues available. This verifies Redis service
  reconnection and waiting-stub retention, **not** recovery of an in-flight
  provider request or an AI worker's persisted assignment.
- Worker containers have no SQLite volume mounts. Worker source paths use the
  authenticated backend HTTP API and do not open the ledger file directly.

Successful matrix jobs ended with one attempt and no active attempt. Under the
tested worker-loss path, each eligible AI target is recovered or receives the
explicit terminal status `cannot_be_assessed`; no live provider call was made.

## Startup, topology, and configuration

### Local mode

`ASSESSMENT_MODE=local` is the default and does not require Redis or workers.
Run the backend from `backend/` with `npm run dev` and the frontend from
`frontend/` with `npm run dev`. Local project analysis remains synchronous.
Project, raw HTML, and single-file React route compatibility passed.

### Distributed Docker mode

From the repository root, the verified stack was started with:

```powershell
docker compose -p rac-accessibility up --build -d
docker compose -p rac-accessibility ps
```

The stack has one backend, Redis, three IBM artifact workers, and five AI target
workers. The backend owns the ledger volume; workers have no ledger mount. The
Vite frontend can run on the host and calls the published backend port 3001.
The Compose stack was still running and healthy after Redis restart; its
internal runtime health endpoint returned HTTP 200 with both queues available.

Compose sets `ASSESSMENT_MODE=distributed`, uses Redis at
`redis://redis:6379`, and passes the same `INTERNAL_WORKER_TOKEN` to the backend
and workers. Keep that value in the ignored repository-root `.env`; provider
credentials, when intentionally enabling contextual AI, belong in ignored
`backend/.env`.
The Compose topology configures `IBM_WORKER_CONCURRENCY=1` and
`AI_WORKER_CONCURRENCY=1` per worker instance.

The supplied `RAC_AI_ENABLED`, `RAC_AI_MODEL`, and `RAC_AI_*` settings do not
enable distributed contextual assessment. That path uses
`RAC_CONTEXTUAL_AI_ENABLED`, `AI_WORKER_CONCURRENCY`, provider credentials,
and the registry. The registry contained 23 operator-attested candidates
during the original Phase 9 verification; it now contains 16 after removing
models that failed live probes. Only credential-ready candidates are
scheduled, and no work is sent while contextual AI opt-in is false. The
current eligible routes use `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` plus
`CLOUDFLARE_API_TOKEN`, `OPENROUTER_API_KEY`, `SEA_LION_API_KEY`,
`NVIDIA_API_KEY`, `COHERE_API_KEY`, and `BLOCKRUN_API_KEY`. DreamPrompting
remains registered but has no eligible route. Tests use mock values only; no
live provider or paid fallback was called.

## Ledger migrations

The backend-owned SQLite ledger is at schema version 5. Migration 4→5 adds the
`distributed_analysis_reports` table; the migration chain upgrades supported
older versions through the prior distributed schema. The report and AI result
data survived the tested ledger close/reopen. There is no automatic downgrade
migration.

## Exact validation commands and results

Commands below were run in their respective package directories unless shown
otherwise.

| Command | Result |
|---|---|
| `npm test -- __tests__/ai/config.test.ts __tests__/ai/providerRegistry.test.ts __tests__/ai/nvidiaNimProviderClient.test.ts __tests__/runtime/sharedAiRedisQuota.test.ts` (`backend/`) | Historical pre-pruning run: 4 files, 39 tests; at that time it confirmed 23 models, credential readiness, NIM alias validation, and shared SEA-LION limiter behavior using mocks. |
| `npm test -- __tests__/services/distributedScale.test.ts` (`backend/`) | Pass: 1 file, 4 fixtures; exact isolated metrics are shown above. |
| `npx tsx -e "import { getEligibleModels, getConfiguredEligibleModels } from './src/ai/config.ts'; console.log(JSON.stringify({ eligible: getEligibleModels().map(({ providerId, modelId }) => ({ providerId, modelId })), configured: getConfiguredEligibleModels().length }, null, 2));"` (`backend/`; contextual opt-in true and required credentials for all eight providers set to mock strings) | Historical pre-pruning run: prints all 23 exact `{providerId, modelId}` pairs; configured count 23. No provider request is made. |
| `npm test -- __tests__/routes/analyze.test.ts __tests__/routes/analyzeSource.test.ts __tests__/routes/analyzeProject.test.ts` (`backend/`) | Pass: 3 files, 14 tests. |
| `npm test -- __tests__/services/reactSourceAdapter.test.ts __tests__/routes/analyzeProject.test.ts __tests__/runtime/internalRuntime.test.ts` (`backend/`) | Pass: 3 files, 9 tests. |
| `npm test -- __tests__/runtime/aiLeaseRecovery.test.ts` (`backend/`) | Pass: 1 file, 1 integration test; covers lease renewal/expiry, recovery, stale-result rejection, three distinct attempts, and ledger restart persistence. |
| `npm test` (`backend/`; contextual opt-in false and provider credentials blank in the test shell) | Original pre-pruning run: 47 files, 416 tests in 28.68s. No provider credentials or live provider calls were used. |
| `npm run build` (`backend/`) | Pass: TypeScript build. |
| `npm test` (`frontend/`) | Pass: 30 tests. |
| `npm run lint` (`frontend/`) | Pass. |
| `npm run build` (`frontend/`) | Pass. |
| `git diff --check` (repository root) | Pass after changes; Git emitted only LF-to-CRLF working-copy notices. |

## Known limits and verification boundaries

1. Hard worker crashes at every OS/process and SQLite transaction boundary
   were not exhaustively fault-injected. The integration test simulates backend
   lifecycle boundaries by closing/reopening the ledger and HTTP runtime.
2. The periodic lease reaper is process-local to the backend instance. A
   deployment should run one backend reaper owner per shared ledger, as in the
   verified Compose topology.
3. Matrix throughput, latency, RSS, and CPU are single-process fake-worker
   measurements. They do not predict horizontal scaling, live-provider
   latency, Redis/BullMQ throughput, aggregate container resources, or quota
   capacity. The shared SEA-LION sliding-window script is unit tested through a
   mocked Redis client; a multi-container Redis load test was not run. Provider
   limits were checked with mocks only.
4. Static coverage is partial at every matrix size. At 150 targets, 750 rules
   are explicitly withheld. The target cap is 150.
5. NIM uses a 32,000-token application context cap and NIM/SEA-LION use
    2,048-token application output caps where provider maxima are unknown.
    These safeguards are application limits, not provider limit claims.

## Rollback

To stop the Compose services while retaining data, run
`docker compose -p rac-accessibility down` from the repository root; **do not
add `-v`**. Local development can continue with `ASSESSMENT_MODE=local`.
Preserve the ledger volume and take a backup before changing versions. Because
there is no schema downgrade, do not point an older backend binary at a
schema-v5 ledger; restore a compatible pre-upgrade ledger backup if rolling
back to a binary that cannot read v5.

**Acceptance decision:** The previously reported test and worker-lease
blockers are resolved and the backend verification gates pass. Static
eligibility now covers 16 operator-attested candidates; runtime inference
still requires contextual opt-in and provider credentials. Production
capacity and live-provider reliability remain unverified; no live provider
request was made for this verification.

## Post-pruning verification

| Command/check | Result |
|---|---|
| `npm test` (`backend/`) | Pass: 47 files, 428 tests in 40.42s. Provider clients use mocks; no live provider calls. |
| `npm run build` (`backend/`) | Pass: TypeScript build. |
| `npx tsx -e "import { getEligibleModels } from './src/ai/config.ts'; console.log(JSON.stringify(getEligibleModels().map(({ providerId, modelId }) => ({ providerId, modelId })), null, 2));"` (`backend/`) | Pass: prints exactly 16 eligible `{providerId, modelId}` pairs. |
| `docker compose -p rac-accessibility up --build -d --scale ibm-worker=3 --scale ai-worker=5` (repository root) | Pass: backend, Redis, 3 IBM workers, and 5 AI workers started healthy/running. There were no queued or active BullMQ jobs before restart. |
| `GET http://localhost:3001/api/ai/readiness` | HTTP 200: 8 providers, 16 models, all 16 marked `eligible`; `providerConnectivityChecked=false`. The running stack reports contextual AI opt-in enabled. No scan or provider request was made. |
| `git diff --check` (repository root) | Pass; only Git LF-to-CRLF working-copy notices. |

## AI-worker adapter, compact schema, and result-submission follow-up

The follow-up fixes provider rejection diagnostics to include sanitized HTTP
status and upstream error details; uses Groq-compatible JSON modes and reasoning
controls; accepts Cohere text content blocks with a 120-second minimum adapter
timeout; and normalizes `<think>` blocks and Markdown-fenced JSON before
validation. The LLM schema now requires only `results` at the root and
`targetId`, `ruleId`, and `result` per item; short message/reason and evidence
references are optional. The parser maps `violation`/`pass`/`incomplete` to
existing downstream statuses and injects provider/model identity from the
assigned route. A pass or violation without both a rationale and evidence
references is conservatively normalized to `insufficient_context`.

Reasoning is disabled for Cohere Command A, BlockRun Nemotron, OpenRouter
Nemotron, and SEA-LION Qwen requests where supported; NIM and Cloudflare keep
their existing disabled-thinking flags, while Groq keeps its model-specific
reasoning controls. The scheduler output ceiling is 4,096 tokens, still bounded
by each model's configured application cap. Empty-completion errors include
the provider, model, and finish reason. Workers wait through a held shared
model-quota lease instead of failing the job. Duplicate, already-completed,
and stale-assignment result submissions return explicit conflict codes that
the worker acknowledges as no-ops; unrecognized HTTP 409 responses remain
errors.

| Command/check | Result |
|---|---|
| `npm test` (`backend/`) | Pass: 47 files, 428 tests in 40.42s. Includes compact-schema normalization and identity injection, Cohere block content, reasoning/fenced JSON normalization, quota lease contention, and stale/duplicate-result handling. |
| `npm run build` (`backend/`) | Pass: TypeScript build. |
| `docker compose -p rac-accessibility up --build -d --scale ibm-worker=3 --scale ai-worker=5` (repository root) | Pass: rebuilt; 3 IBM and 5 AI workers running, backend and Redis healthy. Before restart, waiting, active, delayed, paused, prioritized, and waiting-children counts were zero for both worker queues. |
| `GET http://localhost:3001/api/ai/readiness` | HTTP 200: 16 eligible models; `contextualAiOptIn=enabled`, `liveTestOptIn=disabled`, and `providerConnectivityChecked=false`. Readiness does not verify provider connectivity, and no provider request or scan was made. |
| `git diff --check` (repository root) | Pass; only Git LF-to-CRLF working-copy notices. |
