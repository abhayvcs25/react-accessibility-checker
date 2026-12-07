# Phase 7 Report — AI Dispatch, Quotas, and Failover

## Status

Implemented as an incremental backend/runtime extension. Live provider workers,
authenticated internal transport, target leases, and distinct-model failover
are now available behind `ASSESSMENT_MODE=distributed`.

## Implemented

- Added a dedicated BullMQ `rac-ai-targets` queue with individual target,
  attempt, model, provider, and fencing-token payloads.
- Replaced the AI stub worker with a live provider worker that fetches the
  assigned bounded request from the backend and calls the verified provider
  registry adapter for the centrally selected model.
- Added authenticated internal AI target work, result, enqueue, and failover
  endpoints.
- Added target attempt model tracking to the SQLite ledger and a
  `failoverAiTargetJob` operation that rejects reuse of a model.
- Added lease renewal support for distributed AI target assignments.
- Added fenced, idempotent result acceptance and late-result rejection through
  the existing worker-event and target-result ledger operations.
- Added a shared Redis model-lease coordinator for one active provider/model
  attempt across AI worker replicas.
- Added distinct-model failover support to the bounded local scheduler while
  preserving three-attempt maximum behavior.

## Remaining boundaries

- Redis currently enforces an active model/provider lease; verified account
  RPM/RPD/TPM/TPD windows still require provider-specific deployment
  configuration and Redis quota tests.
- Distributed execution remains opt-in and no live provider calls are made by
  tests.
- Unknown timeout outcomes are persisted as uncertainty and are not treated as
  provider success.
