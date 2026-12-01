# Phase 5 Prompt — Provider Registry and Adapters

You are working in `D:\react-accessibility-checker` on `feature/architecture-redesign`. Read the approved provider decisions from Phase 1 and the queue/runtime/persistence contracts.

## Objective

Create a maintainable, configurable model registry and normalize only verified provider integrations. Automated tests must use mocks; no live inference is permitted.

## Scope

- Audit and reuse the current provider/model configuration and Groq/Cloudflare adapters. Do not replace working adapters with a generic client if their actual APIs differ.
- Define a typed adapter contract for request construction, authentication lookup, timeout/cancellation, response parsing, normalized errors, request IDs, usage, and rate-limit/retry-after metadata.
- Keep provider/model IDs, enabled status, free/paid status, limits, context/output limits, and capability evidence configurable and auditable. Never hardcode unverified quotas or silently enable paid models.
- Verify official/current provider API formats, model IDs, account-specific free-tier behavior, quota scope, structured-output support, and authentication requirements before enabling each candidate. Use documentation evidence; do not send live requests.
- Implement only providers approved and verified in Phase 1. Missing credentials disable that candidate with a clear status; they do not cause a success-shaped fallback.
- Keep secrets in worker runtime environment/secret injection, never in the SQLite registry, queue payload, logs, source control, or test fixtures.
- Ensure workers can execute only model assignments present in their configured capability set. Follow the approved worker-topology/routing decision.

## Tests and verification

- Contract tests for each implemented adapter: normalized success, malformed envelope, empty result, timeout, cancellation, rate-limit headers, server error, and usage extraction.
- Eligibility/configuration tests for absent credentials, disabled/unverified models, and model-worker capability mismatch.
- Tests use fake HTTP adapters or mocked fetch; no external provider endpoint is contacted.
- Existing AI config/provider/scheduler tests and backend build pass.

## Constraints

- Do not add provider names from the design as if they were already verified.
- Do not add paid fallback or change model IDs merely to increase throughput.
- Do not put quota counters in worker-local memory; global enforcement belongs to Phase 7.
- Stop after verified adapter contracts are in place.
