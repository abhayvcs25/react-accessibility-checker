# Phase 5 - Provider Registry and Adapters Report

**Status:** implemented for the current three providers; assessment execution remains disabled

**Scope:** provider/model registry, fail-closed eligibility, credential readiness, and verified adapter contracts. No live provider request is enabled.

## Implementation

- Preserved the existing Groq and Cloudflare Workers AI adapters because their native request and response formats differ; added a separate OpenAI-compatible BlockRun adapter.
- Added `providerRegistry.ts` for runtime adapter lookup, credential/eligibility status, and worker-model capability enforcement.
- Added exact `AI_WORKER_MODEL_IDS` capability parsing for AI workers.
- Kept every provider credential in runtime environment variables only.
- Kept the six existing Groq and Cloudflare candidates `blocked_unverified` / operator-disabled.
- Added the three operator-reported BlockRun model IDs with context/output limits and free token pricing. They remain blocked because the key's request-fee behavior and account quotas are unknown.
- BlockRun requires the provider response envelope's resolved `model` to exactly match the assigned ID; generated JSON metadata is not accepted as routing evidence.
- The version-4 ledger migration removes the hard-coded two-provider SQL constraint while preserving existing jobs and foreign-key relationships.
- Tests use injected fetch mocks only; no live inference or provider probe is run.

## Adapter coverage

Provider adapter suites cover:

- normalized success and usage extraction
- malformed and empty response envelopes
- caller cancellation and timeout
- HTTP rate limits and retry-after
- provider server errors and transient failures
- authentication and missing credentials
- quota, billing, and deprecated-model failures
- unsupported models and application output limits
- request IDs and secret redaction
- BlockRun's assigned-model routing check and strict JSON Schema request

## Eligibility and routing

- Catalog eligibility is independent of credential presence.
- Missing credentials return `missing_credentials` and are never converted into a successful fallback.
- Disabled, unverified, or paid-only models return a clear disabled status.
- An AI worker must explicitly include an assigned model in `AI_WORKER_MODEL_IDS`.
- Unknown model IDs are rejected at worker startup.

## Verification

```powershell
Set-Location D:\react-accessibility-checker\backend
npm test -- __tests__/ai/config.test.ts __tests__/ai/providerRegistry.test.ts __tests__/ai/groqProviderClient.test.ts __tests__/ai/cloudflareProviderClient.test.ts __tests__/ai/blockrunProviderClient.test.ts __tests__/ai/batchLedger.test.ts
npm run build

Set-Location D:\react-accessibility-checker
git diff --check
```

Run the focused tests and backend build above after this integration.

## Remaining gaps

- BlockRun runtime verification is operator-reported; account-level cost and quota evidence is still required before enabling those candidates.
- Phase 6 will consume the registry for multi-rule target assignments.
- Phase 7 will route real AI jobs and enforce shared quotas/fencing.
