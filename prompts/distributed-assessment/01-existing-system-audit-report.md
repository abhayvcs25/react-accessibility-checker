# Phase 1 — Existing System Audit and Decision Record

**Branch:** `feature/architecture-redesign`

**Scope:** read-only audit of the current implementation. No application code, dependencies, configuration, tests, runtime behavior, or migrations were changed.

## 1. Verified current flow

```text
Browser folder upload
  -> POST /api/analyze-project multipart request
  -> project multipart parser
  -> accepted-file intake and manifest
  -> React project index
  -> static HTML projection (native HTML and generated route/manifest roots)
  -> for each scannable artifact:
       runBareIbmScan(artifact HTML)
       -> shared serialized IBM queue
       -> IBM artifact summary/findings
       -> source-location mapping for React targets
  -> adapt project index plus IBM issue references
  -> 20-unit target-rule scheduling budget
  -> for each current unit: one model request for one target-rule pair
  -> model/provider adapters, strict JSON validation, ledger, retries/failover
  -> normalize advisory findings
  -> aggregate separate IBM/advisory report
  -> final project JSON response
  -> frontend validates complete response and renders ProjectReport
```

The project route awaits the complete analysis and returns HTTP 200 with a final JSON body: [analyzeProject.ts](../../backend/src/routes/analyzeProject.ts), [projectAnalyzer.ts](../../backend/src/services/projectAnalyzer.ts). The frontend sends one multipart `fetch` to `/api/analyze-project`, has an AbortController/loading state, and parses the complete response: [App.tsx](../../frontend/src/App.tsx), [projectResponse.ts](../../frontend/src/projectResponse.ts).

IBM project artifacts are scanned serially in a shared process queue, and cache entries are disabled in tests or can be disabled with `RAC_DISABLE_CACHE`: [checker.ts](../../backend/src/services/checker.ts). `runBareIbmScan` is artifact-level and does not accept a target. Source locations are matched back to React targets after IBM scanning.

## 2. Identity and cardinality

| Identity | Current cardinality | Evidence |
|---|---|---|
| Analysis | One accepted project request; one manifest and snapshot | Project route and `analyzeProject()` |
| Artifact | One native/generated HTML unit produced by static projection | `ProjectIbmArtifact` and `buildStaticProjectionResult()` |
| Target | One React project index target (image, button, link, form control, or other supported kind) | [reactProjectIndex.ts](../../backend/src/services/reactProjectIndex.ts), [reactProjectAdapter.ts](../../backend/src/services/reactProjectAdapter.ts) |
| Target-rule unit | One applicable rule for one target; at most 20 scheduled units per project request | `MAX_PROJECT_SCHEDULED_UNITS = 20`; loop in `adaptReactProjectIndex()` |
| Model job | One local contextual job per target-rule unit; model-specific | `CreateJobInput.ruleIds`, `job_rules`, scheduler |
| Provider attempt | One active attempt per job; up to three distinct model attempts per target in the contextual failover policy | Ledger unique active-attempt index; `MAX_MODEL_ATTEMPTS_PER_TARGET = 3` |
| Result | One normalized single-rule assessment object per successful attempt | `assessment_results.normalized_result_json` and `ruleId` validator |

The 20-unit limit is not a 20-target limit. A target may generate several units if multiple rules apply. [reactProjectAdapter.ts](../../backend/src/services/reactProjectAdapter.ts) records both scheduled and not-assessed counts and marks excess units `request-budget`.

## 3. Verified limits and enforcement

| Limit | Current value | Code/test evidence |
|---|---|---|
| Accepted files | 200 | [bounds.ts](../../backend/src/config/bounds.ts), [projectIntake.ts](../../backend/src/services/projectIntake.ts), [projectIntake.test.ts](../../backend/__tests__/routes/projectIntake.test.ts) |
| Inspected files | 500 | [bounds.ts](../../backend/src/config/bounds.ts), [projectIntake.ts](../../backend/src/services/projectIntake.ts) |
| Maximum file size | 512,000 bytes | [bounds.ts](../../backend/src/config/bounds.ts), [projectIntake.ts](../../backend/src/services/projectIntake.ts) |
| Maximum config file size | 100,000 bytes | [bounds.ts](../../backend/src/config/bounds.ts) |
| Maximum accepted content | 4,000,000 bytes | [bounds.ts](../../backend/src/config/bounds.ts), [projectIntake.ts](../../backend/src/services/projectIntake.ts) |
| Multipart transport ceiling | 10,000,000 bytes | [bounds.ts](../../backend/src/config/bounds.ts), [projectMultipart.ts](../../backend/src/routes/projectMultipart.ts), transport-ceiling test |
| Project context records | 500 | [bounds.ts](../../backend/src/config/bounds.ts) |
| Static JSX projections | 20 roots | [reactStaticProjection.ts](../../backend/src/services/reactStaticProjection.ts), [reactStaticProjection.test.ts](../../backend/__tests__/services/reactStaticProjection.test.ts) |
| Project target-rule units | 20 scheduled units | [reactProjectAdapter.ts](../../backend/src/services/reactProjectAdapter.ts), [reactProjectScheduling.test.ts](../../backend/__tests__/services/reactProjectScheduling.test.ts) |
| IBM LRU cache | 50 entries, 1-hour lifetime | [checker.ts](../../backend/src/services/checker.ts) |
| Assessment response | 64 KiB | [assessmentValidation.ts](../../backend/src/ai/assessmentValidation.ts), [assessmentValidation.test.ts](../../backend/__tests__/ai/assessmentValidation.test.ts) |
| Explanation | 2,000 characters | [assessmentValidation.ts](../../backend/src/ai/assessmentValidation.ts) |
| Ledger normalized result | 1,000,000 bytes | [batchLedger.ts](../../backend/src/ai/batchLedger.ts), [batchLedger.test.ts](../../backend/__tests__/ai/batchLedger.test.ts) |
| Attempt lease | 120 seconds by default | [batchLedger.ts](../../backend/src/ai/batchLedger.ts) |
| Ledger retention | 7 days by default | [batchLedger.ts](../../backend/src/ai/batchLedger.ts), retention test |
| AI target failover | 3 distinct model attempts | [contextualAssessmentScheduler.ts](../../backend/src/services/contextualAssessmentScheduler.ts), [contextualAssessmentScheduler.test.ts](../../backend/__tests__/services/contextualAssessmentScheduler.test.ts) |

## 4. Data ownership and process boundaries

### Current owners

- **Express backend:** owns the analysis lifecycle, `node:sqlite` ledger, IBM orchestration, local AI scheduler, validation, aggregation, and HTTP response.
- **`BatchLedger`:** owns projects, snapshots, batches, model jobs, `job_rules`, evidence references, attempts, leases, and normalized results in a local SQLite file.
- **IBM checker:** is a shared in-process service guarded by a promise queue. It serializes compliance calls within one Node process.
- **Frontend:** is a renderer and submitter; it does not own analysis state.

### Ledger evidence

The ledger default path is under `LOCALAPPDATA/ReactAccessibilityChecker` or `~/.react-accessibility-checker`, or `RAC_AI_BATCH_LEDGER_FILE`. It uses `DatabaseSync`, foreign keys, immediate transactions, and a 5-second busy timeout: [batchLedger.ts](../../backend/src/ai/batchLedger.ts).

The schema already contains:

- `projects`, `snapshots`, `batches`
- model-specific `jobs`
- plural `job_rules`
- `job_evidence_refs`
- `attempts` with owner process/host/instance and lease expiry
- `assessment_results`
- unique one-active-attempt-per-job enforcement

The ledger is not a distributed database. It is process-local persistent storage. Competing ledger instances have tests for instance/process fencing, but separate containers or hosts cannot safely share the file as a common truth store. No container volume or network database owns it today.

### Critical multi-rule gap

`CreateJobInput.ruleIds` is plural and `job_rules` stores all rule IDs. However:

1. The live project adapter creates a unit per target-rule pair and creates/schedules one model job for that unit.
2. `ASSESSMENT_SCHEMA` requires one `ruleId`.
3. `validateAssessment()` validates exactly one `ruleId` against `allowedRuleIds`.
4. `assessment_results.normalized_result_json` stores one normalized object.

Therefore, ledger storage already anticipates plural rule IDs, but the live dispatch and response contract do not implement a multi-rule result. Phase 2 must decide how to add a target-level identity and per-rule result array, or preserve each target-rule job if the design changes.

### Reusable implementations

- Preserve `BatchLedger`; it already has useful idempotency, ledger states, leases, retries, retention, and process fencing.
- Reuse the unique active-attempt, process-owner, lease, and idempotency patterns when adding backend ownership and queue fencing.
- Do not replace SQLite or rewrite the ledger without a migration/invariant failure.

## 5. Provider matrix

No provider network calls were made.

| Provider / model | Repository adapter | Candidate status | Structured output | Default enablement |
|---|---|---|---|---|
| Groq | Implemented adapter | Provider implementation | OpenAI-compatible chat completions | Credentials required |
| `openai/gpt-oss-120b` | Groq adapter | Partially verified; operator enabled in candidate registry | Strict schema required/documented | Eligible by current code, but no distributed enablement proof |
| `openai/gpt-oss-20b` | Groq adapter | Partially verified; operator enabled | Strict schema required/documented | Eligible by current code, but no distributed enablement proof |
| `qwen/qwen3.8-27b` | Groq adapter | Partially verified; documentation conflicts unresolved | Strict schema required | Not safe to call a special capability verified |
| Cloudflare Workers AI | Implemented adapter | Native AI run endpoint | JSON schema support | Credentials required |
| `@cf/zai-org/glm-4.7-flash` | Cloudflare adapter | Partially verified; vision/batch unconfirmed | Strict schema required | Eligible by current code, but no distributed enablement proof |
| `@cf/google/gemma-4-26b-a4b-it` | Cloudflare adapter | Partially verified; vision/batch documented | Strict schema required | Eligible by current code, but no distributed enablement proof |
| `@cf/ibm-granite/granite-4.0-h-micro` | Cloudflare adapter | Partially verified; strict JSON support documented | Strict/schema status documented | Eligible by current code, but no distributed enablement proof |
| Additional providers named only in design documents | No implementation evidence found | Candidates only | Unknown | Never enable |

Credential variables are `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`. They must remain outside source, images, queue payloads, logs, fixtures, and committed environment files.

The code/tests describe operator-reported account and model verification. They do not establish paid/free availability for every deployment account. Provider matrix entries must be refreshed through the verification workflow before distributed enablement.

## 6. Gate recommendations and decisions

### Gate 1 — API lifecycle

**Recommendation:** retain `ASSESSMENT_MODE=local` as the default and retain the existing synchronous `/api/analyze-project` response. In distributed mode, accept the request and return `202` with an opaque `analysisId`, then expose status and report endpoints. Poll status/report endpoints until terminal.

**Implementation contract to decide:** exact status names, terminal-state semantics, polling interval, cancellation behavior, report retention, HTTP 404/409 behavior, and idempotency key for repeated uploads.

**Required answer before Phase 2:**

> Should distributed mode use separate `GET /api/analyses/:analysisId/status` and `/report` endpoints, or are there endpoint names/response shapes already agreed for the UI?

### Gate 2 — AI worker/model routing

**Recommendation:** start with identical workers that receive model assignments from the backend and do not silently substitute a model. If capability-specific workers are introduced, route by explicit model/provider capability; worker capability mismatches must be rejected before execution.

**Unresolved:** whether to launch capability-specific pools now or use a common pool for all verified models.

**Required answer before Phase 3/5:**

> Are all five AI workers identical and dynamically assigned verified models, or will named workers be pinned to provider/model capability groups?

### Gate 3 — advisory status vocabulary

**Recommendation:** preserve `potential_issue`, `no_issue_detected`, and `insufficient_context` as the live advisory vocabulary. Do not expose model advice as IBM `violation`. If an external wire format uses `violation`, version and map it in an explicit adapter and retain the advisory meaning.

**Unresolved:** whether the status vocabulary is updated in place or receives a versioned wire schema in distributed mode.

**Required answer before Phase 2/6:**

> Should the distributed persisted/wire schema remain `schema-v1` with the current three advisory statuses, or should it add a versioned status mapping for proposal `violation`?

### Gate 4 — IBM/AI ordering

**Recommendation:** keep IBM before AI for project analysis. This preserves the existing mapped IBM issue references and lets the adapter attach `artifactId:ruleId` evidence to relevant targets.

IBM and AI may be scheduled independently after extraction only if source mapping and issue references are not required; that behavior is not present today and would change semantics.

**Required answer before Phase 2/4:**

> Is mapped IBM issue evidence required for every distributed AI target, or may AI begin in parallel and add mapped references only where IBM has completed?

### Gate 5 — provider enablement

**Recommendation:** retain the current candidate registry as data, but gate each provider/model with a verification record covering API format, exact model ID, account quota, credential requirements, strict-schema behavior, and runtime result accuracy. Do not enable providers solely because a design document names them or because account-level data is operator-reported.

**Unresolved:** the meaning of “fully verified” for a model, because the current code distinguishes account/runtime verification but still labels model accuracy as unverified.

**Required answer before Phase 5:**

> Which verification evidence is required for operator enablement: strict-schema extraction only, or also a bounded accessibility assessment benchmark?

### Gate 6 — target capacity

**Recommendation:** make the distributed eligible-target ceiling configurable, default locally to 20 units for compatibility and allow a later distributed default in the 100–150 target range. Track `extracted`, `eligible`, `queued`, `completed`, `skipped`, `insufficient_context`, and `technically_failed` separately.

The ceiling must count eligible targets, not artifacts or static projections. The 20-unit budget must not be re-described as a 20-target budget.

**Required answer before Phase 2/9:**

> What exact initial distributed ceiling should be configurable (100, 120, 150, or another value), and should it limit targets or target-rule jobs?

### Gate 7 — queue/result boundary

**Recommendation:** queue `analysisId`, `jobId`, `attemptId`, and a fencing token rather than credentials or full evidence. Workers fetch bounded payloads from authenticated backend endpoints and submit normalized provider envelopes back to the backend. The backend validates, fences, and persists results. Redis/BullMQ remains temporary execution infrastructure.

**Unresolved:** transport authentication mechanism and whether fence tokens are single-use or lease-renewable.

**Required answer before Phase 3:**

> Which internal authentication mechanism should workers use, and what endpoint contract and lease/fencing lifetime should both sides implement?

## 7. Phase dependency and rollback

```text
Phase 1 audit
  -> Phase 2 additive persistence/contracts
       -> Phase 3 Redis/BullMQ/Compose
            -> Phase 4 IBM workers
            -> Phase 5 provider registry/adapters
       -> Phase 6 multi-rule target jobs
            (requires Phase 2 + Phase 5)
       -> Phase 7 AI dispatch/failover
            (requires Phase 3 + Phase 5 + Phase 6)
       -> Phase 8 progress/report/UI
            (requires Phase 2 lifecycle + Phase 3/4/7)
       -> Phase 9 integration/scale verification
```

Phases 4 and 5 may proceed independently after Phase 3 only if their gate reports preserve a backend-owned ledger and artifact/target boundaries.

### Migration/rollback principles

- Additive SQLite migrations only; never rewrite or replace `BatchLedger` based on a non-evidenced requirement.
- Preserve local mode and current synchronous API behavior.
- Use a feature switch that is defaulted off.
- Phase 2 migrations must be backward-compatible or have tested rollback SQL.
- Queue state must be recreated from backend persisted state after Redis loss.
- IBM or AI workers must not become permanent result owners.
- Rollback distributed mode by disabling the distributed switch and retaining the original local path.

## 8. Risk register

| Risk | Evidence | Mitigation |
|---|---|---|
| SQLite mounted into workers | Ledger uses local file and process/host ownership fields | Workers receive no file path; backend is sole writer |
| Worker duplicates provider call | Two workers could claim the same target | Backend claim/token and unique active attempt; renewal and expiry fencing |
| Stale worker overwrites result | Lease expires and another owner claims work | Verify attempt owner/instance/lease atomically before completion |
| Target counts are confused with units/artifacts | Current project ceiling is 20 target-rule units | Separate all cardinalities in schemas and reports |
| Model advice becomes confirmed finding | `violation` is proposal vocabulary | Preserve three advisory statuses and explicit version mapping |
| `insufficient_context` triggers failover | It is a valid abstention, not a provider failure | Terminal valid result; no technical retry |
| Live provider call in tests | Existing probe scripts/adapters exist | Mocks and deterministic fake workers only |
| Multi-rule schema gap | Ledger has `job_rules`, validator expects `ruleId` | Additive contract design and exact rule-completeness tests |
| Provider candidate misrepresented | Six candidates are only partially verified | Enable only with verification record and mocked contract tests |
| Redis loss loses work state | Redis/BullMQ is transient infrastructure | Backend persists jobs/results/leases; queue state is recoverable |

## 9. Exact verification for later phases

All commands should be run from the repository root unless a working directory is stated.

```powershell
Set-Location D:\react-accessibility-checker

# Phase 1/2 backend baseline
Set-Location backend
npm test -- --runInBand
npm run build

# Current ledger, validation, scheduler and concurrency selectors
npm test -- __tests__/ai/batchLedger.test.ts
npm test -- __tests__/ai/assessmentValidation.test.ts
npm test -- __tests__/ai/scheduler.test.ts
npm test -- __tests__/ai/config.test.ts
npm test -- __tests__/services/contextualAssessmentScheduler.test.ts

# Project flow, intake, projection and route selectors
npm test -- __tests__/routes/analyzeProject.test.ts
npm test -- __tests__/routes/projectIntake.test.ts
npm test -- __tests__/services/reactProjectScheduling.test.ts
npm test -- __tests__/services/reactStaticProjection.test.ts
npm test -- __tests__/services/checker.test.ts

# Frontend baseline
Set-Location ..\frontend
npm test
npm run lint
npm run build

# Repository verification
Set-Location ..
git diff --check
git --no-pager status --short --branch
```

Vitest may require normal selectors instead of `--runInBand`; use each file path directly as a Vitest filter if `--runInBand` is unsupported.

Later phase gates should add focused tests for migrations, queue claim/report, IBM source mapping, provider mocks, multi-rule completeness, failover/fencing, API progress/report, Docker scale, Redis recovery, and cancellation/rollback.

## 10. Phase 1 stop result

Phase 1 is complete as an audit and decision record. It must not proceed into Phase 2 implementation until the user answers the gate questions listed above.
