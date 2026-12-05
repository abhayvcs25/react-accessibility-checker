# Phase 5 - Provider Registry and Adapters Report

**Status:** implemented for eight providers; assessment execution remains disabled

**Scope:** provider/model registry, fail-closed eligibility, credential readiness, and verified adapter contracts. No live provider request is enabled.

## Implementation

- Preserved the existing Groq and Cloudflare Workers AI adapters because their native request and response formats differ; added OpenAI-compatible BlockRun, NVIDIA NIM, OpenRouter, and SEA-LION adapters and a native Cohere v2 adapter.
- Added `providerRegistry.ts` for runtime adapter lookup, credential/eligibility status, and worker-model capability enforcement.
- Added exact `AI_WORKER_MODEL_IDS` capability parsing for AI workers.
- Kept every provider credential in runtime environment variables only.
- Kept the six existing Groq and Cloudflare candidates `blocked_unverified` / operator-disabled.
- Added the three operator-reported BlockRun model IDs with context/output limits and free token pricing. They remain blocked because the key's request-fee behavior and account quotas are unknown.
- Added three NVIDIA NIM IDs confirmed by [NVIDIA's public model listing](https://integrate.api.nvidia.com/v1/models). Account eligibility and context/output limits are not configured. The reported Super-VL model metadata differs from its requested ID, so the adapter rejects it and the candidate remains partially verified.
- Added three Cohere IDs. Cohere documents JSON Schema responses for these models and trial-key limits of 20 requests/minute per model and 1,000 calls/month ([structured outputs](https://docs.cohere.com/v2/docs/structured-outputs), [rate limits](https://docs.cohere.com/docs/rate-limits), [pricing](https://docs.cohere.com/v2/docs/how-does-cohere-pricing-work)). Trial keys are free; production keys are billed. The configured key type and account eligibility remain unknown, so all three stay blocked.
- Cohere's documented v2 response does not include a resolved model field. The adapter sends the exact model ID and rejects a different `model` field if one is returned; the response cannot independently prove upstream model routing.
- Added three OpenRouter `:free` model IDs. The live public catalog reports zero token prices, context/output limits, and one upstream endpoint per ID. Requests constrain routing to that upstream provider with fallbacks disabled. The Lightning endpoint metadata does not list `response_format`, contradicting the operator's reported schema test; this and unknown account limits keep all three disabled.
- Added two SEA-LION models through AI Singapore's documented OpenAI-compatible API. Official model cards show 128K context windows; the operator reports a free POC key, 10 RPM, exact routing, and strict-schema responses. Daily quota and API output-token limits are unknown, so both candidates remain blocked.
- Added three DreamPrompting routes through its documented OpenAI-compatible endpoint. Requests set `allow_fallback: false`, then validate the resolved model, upstream `provider`, and `X-Served-By` header. The adapter reserves its documented 100 requests/minute per-IP and shared rolling daily request/token budgets across the provider; external account usage is not included. The operator reports strict-schema success, but the documentation does not describe JSON Schema support and the configured key's free-tier versus BYOK status is unknown; all candidates remain blocked.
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
- NVIDIA NIM's exact response-model check, including the reported private-model alias
- Cohere v2's JSON Schema request shape, response parsing, and trial rate-limit handling
- OpenRouter provider-pinned routing, free model IDs, schema request, and resolved-model validation
- SEA-LION OpenAI-compatible request, schema handling, and resolved-model validation
- DreamPrompting pinned routes, strict-schema request shape, and resolved model/provider/header validation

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
npm test -- __tests__/ai/nvidiaNimProviderClient.test.ts __tests__/ai/cohereProviderClient.test.ts
npm test -- __tests__/ai/openAiCompatibleAdditionalProviderClient.test.ts
npm run build

Set-Location D:\react-accessibility-checker
git diff --check
```

Run the focused tests and backend build above after this integration.

## Remaining gaps

- BlockRun, NVIDIA NIM, Cohere, OpenRouter, SEA-LION, and DreamPrompting account eligibility require operator confirmation before enabling candidates. NVIDIA and SEA-LION output limits remain unverified; OpenRouter Lightning and DreamPrompting strict-schema support are not documented.
- Phase 6 will consume the registry for multi-rule target assignments.
- Phase 7 will route real AI jobs and enforce shared quotas/fencing.
