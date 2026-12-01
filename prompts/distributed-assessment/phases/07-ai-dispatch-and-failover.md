# Phase 7 Prompt — AI Dispatch, Quotas, and Failover

You are working in `D:\react-accessibility-checker` on `feature/architecture-redesign`. Read approved routing decisions, Phases 2–3 persistence/queue contracts, Phase 5 adapters, and Phase 6 multi-rule jobs.

## Objective

Dispatch individual target jobs across five AI worker instances under shared provider/model quotas. Guarantee one active model attempt per target and bounded failover to at most three distinct models.

## Scope

- Queue individual target jobs, not fixed batches of 20. Add a configurable per-analysis target ceiling aligned with the approved 100–150 capacity goal; keep project target count, artifact count, eligible target count, and rule coverage as separate metrics.
- Select/record a verified eligible model centrally before an attempt. Route only to a worker capable of that model. Do not let the worker silently pick a different model.
- Limit each target to one active attempt. Persist attempt number, attempt ID, model/provider, worker, lease/fencing token, start/end timestamps, request/response status, normalized error, usage, and final rule results.
- Enforce a maximum of three **distinct model IDs** per target. Never perform ordinary parallel model assessment, majority voting, or a second model while the previous attempt remains active.
- Apply provider/account/model rate limits in shared Redis coordination, not independent per-container counters. Respect rate-limit reset/Retry-After data and cooldown scope. Configuration must come from verified provider/account information, not guessed constants.
- Distinguish BullMQ delivery/stalled-job recovery from provider/model attempts. Queue redelivery must not accidentally call the same model again. Use idempotency keys and fenced result acceptance so late results from expired attempts cannot complete a newer assignment.
- Classify malformed/partial model output, empty output, 429, server errors, timeout/unknown outcome, cancellation, and worker crash. Only a valid response completes assessment; valid `insufficient_context` is accepted and does not trigger failover.
- For a definitively failed technical attempt, assign the next eligible distinct model within the three-model cap. If all attempts fail technically, persist `cannot_be_assessed` and its reason.
- Configure conservative worker concurrency. Treat the proposed six concurrent requests per container as an upper-bound starting value only; clamp by verified global provider limits and local resource tests.

## Tests and verification

- Many target jobs are dynamically distributed and no fixed batch ownership blocks another worker.
- Test shared provider quota across workers, cooldown/Retry-After, worker capability routing, target lease uniqueness, three different model IDs maximum, no same-model failover, and no parallel attempts.
- Simulate worker death before request, during request, after provider response, and after backend persistence but before queue acknowledgement.
- Verify idempotent result submission, late-result rejection, recovery of unfinished targets only, and preservation of completed targets.
- Use deterministic provider mocks; never call a live provider. Run scheduler/ledger tests and backend build.

## Constraints

- SQLite remains backend-owned; workers use authenticated APIs.
- Do not make Redis the only record of target assignment, results, or attempts.
- Do not treat unknown timeout outcomes as proof that the provider did nothing.
- Stop after all failure/recovery tests pass.
