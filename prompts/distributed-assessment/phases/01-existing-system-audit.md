# Phase 1 Prompt — Existing System Audit

You are working in `D:\react-accessibility-checker` on `feature/architecture-redesign`.

## Objective

Produce a verified, read-only audit and decision record for the proposed distributed, containerized assessment architecture. **Do not modify application code, dependencies, configuration, tests, or runtime behavior in this phase.**

## Inspect

- Project intake, index, static projection, target/evidence extraction, current hard limits, and source-location mapping.
- IBM checker initialization, concurrency/serialization behavior, artifact scanning, cache behavior, and shutdown.
- AI assessment construction, current one-rule-per-unit dispatch, provider adapters and eligibility, validation, ledger schema/migrations/leases, retry/failover behavior, report aggregation, and current model configuration.
- Project route/response lifecycle and frontend upload, progress/loading, response validation, report rendering.
- Existing tests and documentation relevant to all of the above.
- Package manifests, Node engine, existing Docker/Compose files, Redis/BullMQ packages, environment templates, and persistence paths. Never read or print populated secret files.

## Required output

1. A concise current-flow diagram from upload through IBM/AI results and frontend report.
2. A table of current identities and cardinalities: analysis, artifact, target, target-rule unit, model job, provider attempt, and result.
3. Verified current limits and the exact code/tests that enforce them.
4. A data ownership and process-boundary map, including the current `node:sqlite` ledger and what prevents workers from safely sharing its file.
5. A provider matrix distinguishing implemented adapters/models from candidates in the design; do not make network calls.
6. Explicit recommendations and unresolved decisions for the seven gates in the distributed-assessment README, especially:
   - synchronous local versus asynchronous distributed API;
   - identical versus capability-specific AI workers and queue routing;
   - advisory status vocabulary (`potential_issue` versus `violation`);
   - IBM/AI ordering;
   - provider verification;
   - target-cap semantics;
   - worker payload/result transport and fencing.
7. A phase dependency diagram, risks, migration/rollback approach, and exact tests/commands suitable for later phases.

## Constraints

- Treat repository code and tests as authoritative over old plans or generic assumptions.
- Identify reusable implementations; do not propose rewriting the project or replacing `BatchLedger` without evidence.
- Note that the ledger already stores plural `job_rules`, while the existing response validator handles one `ruleId` result at a time. Verify the exact gap before recommending schema changes.
- Preserve the current IBM artifact-level contract. Do not recommend per-target IBM requests.
- Separate a model's valid `insufficient_context` result from technical failure.
- Do not select or enable an unverified provider, claim free availability, expose credentials, or call any provider.

## Stop condition

Finish with an audit report and decision list only. Do not begin Phase 2 or make edits. Report each unresolved decision in a way the user can answer before schema or API changes are made.
