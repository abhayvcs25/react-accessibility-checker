# Phase 9 Prompt — Integration and Scale Verification

You are working in `D:\react-accessibility-checker` on `feature/architecture-redesign`. Read all phase reports and the final approved architecture decisions before testing.

## Objective

Prove local-mode compatibility and distributed end-to-end correctness under representative target counts, provider errors, worker failures, and restarts. Do not make live model calls.

## Test matrix

- Project sizes with 20, 60, 100, and 150 extracted targets, recording separately:
  - extracted targets;
  - eligible targets/rules;
  - queued/completed target jobs;
  - IBM scannable artifacts and artifact results;
  - withheld rules and reasons;
  - valid `insufficient_context`;
  - technical failures and `cannot_be_assessed`.
- Multiple IBM artifacts processed by three worker instances.
- Multi-rule AI jobs processed by five AI worker instances with verified fake providers.
- Duplicate queue delivery, malformed response, 429/cooldown, provider 5xx, timeout/unknown outcome, worker crash at each persistence boundary, backend restart, Redis restart where supported, and late/duplicate result submission.
- Existing project, HTML, and single-file React workflows in local mode.

## Acceptance requirements

- Each scannable IBM artifact is persisted exactly once; IBM summary values match the existing checker.
- No IBM per-target jobs, no AI modification of IBM counts, and no invented IBM pass counts.
- Every eligible target job reaches one truthful terminal state. Each target has at most one active attempt and no more than three distinct model attempts; successful/valid results are not repeated after recovery.
- Every accepted AI response has exactly one validated result per submitted rule, with no unexpected IDs and only evidence references sent for that rule.
- Every omitted/non-assessable rule has a visible reason. Partial static coverage never becomes an unqualified clean result.
- SQLite migration/restart retains results; workers never access its file. Redis/BullMQ can recover pending work without losing persisted outcomes.
- Provider tests use mocks. The suite does not need secrets or free-tier quota.
- Measure throughput, queue latency, memory, CPU, and provider-limit behavior; report measurements rather than promising linear speedup.

## Verification

Run the relevant existing and new backend tests/build, frontend tests/lint/build, Compose checks, integration tests, and `git diff --check`. Include exact commands and results. If Docker is unavailable, state that explicitly and run all deterministic tests that do not require Docker; do not claim Docker verification passed.

## Final report

Summarize implemented phases, files, schema migrations, local/distributed startup, environment configuration, worker topology, provider verification status, test results, measured capacity, known limits, and rollback procedure. Do not claim all 150 targets are assessed if eligibility, project bounds, projection omissions, provider quotas, or failures prevented it.

## Constraints

- Do not weaken existing regression assertions to make the new architecture pass.
- Do not enable live provider calls, paid fallbacks, or real credentials during verification.
- Fix regressions before declaring completion; otherwise report blockers precisely.
