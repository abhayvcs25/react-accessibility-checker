# Distributed Assessment Redesign

This plan turns the supplied distributed/containerized assessment design into gated, incremental implementation phases. Work from the `feature/architecture-redesign` branch. Run one phase prompt at a time, review its report and tests, then explicitly begin the next phase. These documents do not authorize a rewrite of the current application in one pass.

## Goal

Keep the current project intake, React index, static HTML projection, IBM checker, evidence extraction, and local AI path working while adding an opt-in distributed execution path. IBM remains artifact-level. AI becomes one job per eligible target, with multiple compatible rules in one model request. The main backend remains the workflow authority and sole SQLite writer; Redis/BullMQ coordinates temporary work.

## Verified current-state notes

- The backend is Express/TypeScript and requires Node `>=24.11.0`. It uses Node's built-in `node:sqlite` in [batchLedger.ts](../../backend/src/ai/batchLedger.ts).
- `POST /api/analyze-project` awaits the entire project analysis and returns a final JSON response. The frontend makes that one request and parses a complete response.
- Project analysis currently builds artifacts, scans each scannable artifact with `runBareIbmScan`, then invokes the contextual scheduler. IBM is serialized within a process by the checker's queue.
- IBM receives native HTML or generated static-projection HTML **per artifact**, not one call per target. JSX projection has a current cap of 20 roots.
- Project indexing and target extraction are already present. The current project AI adapter caps at 20 **target-rule units**; it is not a 20-target cap.
- `BatchLedger` already persists projects, snapshots, batches, model-specific jobs, rule IDs, attempts, leases, and normalized results. `CreateJobInput.ruleIds` is plural, but the live assessment builder currently supplies one rule per job and response validation expects a single `ruleId` result. Multi-rule response completeness is therefore not already implemented.
- The backend has Groq, Cloudflare Workers AI, BlockRun, NVIDIA NIM, Cohere, OpenRouter, SEA-LION, and DreamPrompting adapters with twenty-three configured candidates. Recent candidates remain disabled until account eligibility, limits, and documented strict-schema support are confirmed; NVIDIA NIM and OpenRouter each have a reported capability/routing conflict to reconcile. DreamPrompting routes pin upstreams and validate returned model/provider metadata, but free-tier key type and documented strict-schema support remain unverified. Other providers named in the design remain candidates only; do not assume they are implemented, free, enabled, or verified.
- The backend package currently has no BullMQ or Redis dependency, and the repository has no Docker Compose/worker setup.
- There is no `ASSESSMENT_MODE` switch today. The current report API is synchronous; distributed processing needs an explicit progress/result lifecycle if the request is not held open until all work ends.
- Existing intake bounds include up to 200 accepted files, 4 MB total accepted content, 500 project context records, 20 static JSX projections, and 20 current AI units. A 100–150 target goal must not be confused with artifact count or with a guarantee that every extracted target has enough evidence for AI.

## Non-negotiable invariants

1. Keep `ASSESSMENT_MODE=local` as the safe default and preserve its behavior and existing API response.
2. IBM jobs are created per scannable HTML artifact. Never convert IBM into a per-target checker.
3. Keep IBM findings and AI advice distinct; AI never changes IBM counts or turns advice into an IBM finding.
4. Persist target/rule eligibility and skipped reasons. Static-source limits must remain visible.
5. One active AI attempt per target at a time; no consensus/majority voting. A failover uses a different model and is bounded to three distinct model attempts.
6. A valid `insufficient_context` result is a valid result, not a technical failure that triggers another model.
7. SQLite is owned and written by the backend only. Workers communicate through authenticated internal APIs; they do not mount or open the SQLite database.
8. Redis/BullMQ is execution infrastructure, not permanent result storage.
9. Keep provider credentials out of images, source, queue payloads, logs, fixtures, and committed environment files. Do not make live model calls in tests.
10. Do not claim all extracted targets were assessable. Report extracted, eligible, queued, completed, skipped, insufficient-context, and technically failed work separately.

## Phase sequence and gates

| Phase | Deliverable | Gate before next phase |
|---|---|---|
| 1. Audit and decisions | Read-only architecture audit and decision record | Resolve API lifecycle, worker/model routing, status schema, IBM/AI sequencing, and provider verification approach |
| 2. Persistence and contracts | Additive SQLite migrations and explicit analysis/artifact/target/job/result contracts | Migration, uniqueness, idempotency, and old-ledger regression tests pass |
| 3. Queue/runtime foundation | Opt-in Compose/Redis/BullMQ runtime, worker skeletons, health and internal transport | Local mode still works; stub jobs can be enqueued, claimed, reported, and recovered |
| 4. IBM artifact workers | Artifact-level IBM jobs processed by three worker instances | IBM results persist once and retain original artifact/source mapping |
| 5. Provider registry/adapters | Verified model registry and normalized provider adapters | Mocked contract tests pass; no unverified provider is enabled by default |
| 6. Multi-rule AI target jobs | One target job with rule-specific, independently validated results | Exact submitted rule set is validated; target aggregation and coverage tests pass |
| 7. AI dispatch/failover | Five AI worker instances, shared quotas, leases/fencing, distinct-model failover | No duplicate active target, no repeated model attempt, and crash recovery tests pass |
| 8. API/report/UI | Distributed progress/result lifecycle and separate IBM/AI reports | Local mode remains compatible; distributed progress is truthful and final reports parse |
| 9. Integration/scale | Docker-backed and failure/load verification at 20/60/100/150 targets | All regressions pass and every job reaches a truthful terminal state |

Phase 4 and Phase 5 may be developed independently after Phase 3, but keep the stated order unless the Phase 1 audit records a better dependency. Phase 6 depends on Phase 2 and Phase 5. Phase 7 depends on Phases 3, 5, and 6. Phase 8 depends on the persisted lifecycle and queue results. Phase 9 depends on all prior phases.

## Decisions that Phase 1 must resolve

1. **API lifecycle:** In distributed mode, use an accepted-analysis ID plus a status/report endpoint (and frontend polling) or another justified mechanism. Do not silently leave a long request open. Local mode keeps the current synchronous contract.
2. **Worker/model routing:** Establish whether all AI workers share the same verified model configuration or have different capabilities. If capabilities differ, dispatch must route only to a worker that supports the assigned model; workers must not silently choose another model.
3. **Rule result status vocabulary:** The proposal uses `violation`, while the existing advisory validator/report uses `potential_issue`, `no_issue_detected`, and `insufficient_context`. Preserve the advisory meaning and explicitly version/map any new wire format; never label model advice as confirmed IBM/WCAG conformance.
4. **IBM-before-AI ordering:** The proposed final flow queues AI after IBM results. Confirm whether this is required to attach mapped IBM issue references, or whether the systems may run in parallel after extraction. Do not change the order without recording the reason.
5. **Provider enablement:** Verify API format, model IDs, free-tier/paid behavior, account-level quotas, limits, and credential requirements for every provider before enabling it. The list in the design is not implementation evidence.
6. **Capacity policy:** Define a configurable per-analysis eligible-target ceiling around the stated 100–150 target goal. Keep target count separate from artifact count and static projection limits. Quotas and evidence eligibility may result in fewer assessed targets.
7. **Queue/result boundary:** Prefer queue payloads containing IDs and fencing tokens; workers fetch bounded job payloads from authenticated backend endpoints and submit results to the backend for validation/persistence. If another transport is chosen, preserve the same trust boundary and idempotency.

## Cross-cutting acceptance

- No application code changes in Phase 1.
- Each implementation phase includes focused tests, existing regression selectors, build/type checks where applicable, exact verification commands, and a concise phase report.
- Run backend tests/build and frontend tests/lint/build when related surfaces change; finish with `git diff --check`.
- Use provider mocks and deterministic fake workers for automated tests. Never require secrets, paid API access, or live inference for the suite.
- Document limits, worker startup, environment variables, recovery behavior, and the local/distributed switch.

## Phase prompts

- [Phase 1 — Existing system audit](phases/01-existing-system-audit.md)
- [Phase 2 — Persistence and job contracts](phases/02-persistence-and-job-contracts.md)
- [Phase 3 — Redis, BullMQ, and Compose foundation](phases/03-queue-runtime-foundation.md)
- [Phase 4 — IBM artifact workers](phases/04-ibm-artifact-workers.md)
- [Phase 5 — Provider registry and adapters](phases/05-provider-registry-and-adapters.md)
- [Phase 6 — Multi-rule AI target jobs](phases/06-multi-rule-ai-target-jobs.md)
- [Phase 7 — AI dispatch, quotas, and failover](phases/07-ai-dispatch-and-failover.md)
- [Phase 8 — API lifecycle and reporting UI](phases/08-api-lifecycle-and-reporting-ui.md)
- [Phase 9 — Integration and scale verification](phases/09-integration-and-scale-verification.md)
