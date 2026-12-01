# Phase 3 Prompt — Queue and Runtime Foundation

You are working in `D:\react-accessibility-checker` on `feature/architecture-redesign`. Read the approved Phase 1 decisions and Phase 2 contracts/migrations first.

## Objective

Add an opt-in Redis/BullMQ and Docker Compose runtime with worker skeletons and a safe internal transport. Do not yet move real IBM scans or live model requests into workers.

## Scope

- Add only the required Redis/BullMQ dependencies and lockfile updates.
- Add Dockerfiles and Compose configuration for one backend, one Redis service, three IBM worker instances, and five AI worker instances, using shared worker images where appropriate. Keep frontend development separate unless the audit demonstrates a concrete Compose need.
- Use the repository's supported Node engine in every Node image; preserve IBM checker config and required working directory.
- Add `ASSESSMENT_MODE=local|distributed`, defaulting to `local`. Reject invalid values clearly. Local mode must not require Redis or change the current synchronous API.
- Add graceful startup/shutdown, service health/readiness checks, bounded queue settings, worker identity, and configurable concurrency. Start conservatively; provider quotas may impose lower limits.
- Use BullMQ for transient delivery, locks, stalled-job detection, and queue state. Use persisted backend records as the authoritative analysis/job/attempt/result state.
- Keep queue payloads minimal (analysis/artifact/target/job identifiers and an attempt/fencing token). Workers retrieve bounded work via authenticated internal backend endpoints and submit outcomes to authenticated result endpoints. If Phase 1 approved another transport, enforce equivalent authentication, idempotency, and payload bounds.
- Make only the backend connect to the persistent SQLite volume. Never mount its DB file into workers.
- Add stub IBM and AI processors that prove enqueue → claim → backend accept/persist → queue completion, without running IBM or calling a model.

## Tests and verification

- Local mode startup succeeds without Redis and retains existing endpoint behavior.
- Distributed mode fails explicitly if required Redis/configuration is unavailable.
- Compose validates and starts healthy services; an internal stub job reaches a terminal state.
- Worker authentication, payload bounds, duplicate submission, graceful stop, and stalled-job/recovery behavior are covered with deterministic tests.
- Run relevant backend tests/build and Compose configuration checks. Do not run live provider calls.

## Constraints

- Do not make Redis the permanent result store.
- Do not allow workers to write SQLite or log job source/credentials.
- Do not implement per-target IBM scanning.
- Do not silently retry provider/model calls as a queue-delivery retry.
- Stop after the runtime foundation is verified.
