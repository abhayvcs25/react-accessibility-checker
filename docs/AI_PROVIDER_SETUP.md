# AI provider setup status

The legacy Gemini/OpenRouter selected-model pipeline and local Qwen runtime
have been retired. Shared Groq, Cloudflare Workers AI, BlockRun, NVIDIA NIM,
and Cohere candidate metadata and provider-neutral contracts exist. Isolated
adapters are implemented for all five providers. Contextual AI assessment
remains disabled, and the backend makes no provider requests. IBM Equal Access
analysis continues independently.

No model is currently eligible for requests. The six Groq and Cloudflare
candidates remain `blocked_unverified` and operator-disabled. The operator reports that Groq's
Free account allows all three candidates and shows 30 RPM, 1,000 RPD, 8,000 TPM,
and 200,000 TPD per model. The operator also confirmed no payment method,
purchased credits, or auto-recharge; Groq account eligibility is recorded as
zero-cost eligible based on that dashboard report. Runtime compatibility is
untested. The operator reports that all three Groq models support strict and
best-effort structured output and provisionally accepts that for implementation
testing. Groq's public documentation still contradicts itself about Qwen strict
support, so the operator finding is not treated as runtime verification and
all candidates remain blocked.

The operator reports a Cloudflare Workers Free account, no paid plan/payment
method/AI Gateway credits, and 0 Neurons used at verification. Based on that
account evidence and Cloudflare's published billing rules, the three
Cloudflare candidates are recorded as account-level `zero_cost_eligible`
within the shared 10,000-Neuron daily allocation. Their overall model status
remains partially verified. The operator's documentation review reports output
maxima of GLM 4,096, Gemma 8,192, and Nemotron 16,384 tokens; the intended
application limit is 2,048 tokens. Maximum input tokens remain unknown. The
model schemas document `max_tokens`, `max_completion_tokens`, and
`response_format`, but exact-model JSON/JSON Schema behavior is provisional
until tested with the accessibility result schema.
The Cloudflare adapter uses the documented JSON Schema request shape and
rejects non-JSON completions, but this does not prove that the models conform
to the requested schema. Exact-model support and schema compatibility remain
unverified; the adapter has only mocked tests. Nemotron 3 120B is listed for
planned deprecation on 2026-11-20, so it must not be used after that date
without renewed model verification and operator approval.

Eligibility still fails closed unless a candidate is fully verified,
explicitly zero-cost eligible, enabled by the operator, and has a positive
output cap and its configured structured-output capability confirmed. No
candidate has been marked fully verified. No assessment-pipeline integration,
usage-ledger preflight, or runtime provider verification exists. The
Cloudflare adapter treats exhausted free allocation and paid-plan-required
errors as terminal; it does not switch to paid usage or another provider.

Retired `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, and `RAC_AI_MODEL` settings are
not used. The three BlockRun catalog IDs are `nvidia/nemotron-3.5-bolt`,
`nvidia/nemotron-3-ultra-550b`, and `nvidia/nemotron-3-super-120b`. The operator
reports verified exact routing, connectivity, response generation, and strict
JSON Schema responses. Their token prices are listed as free, but BlockRun
documents a possible per-request settlement fee and account-specific limits
are unknown. They remain `blocked_unverified` and operator-disabled until the
key's billing mode and limits are confirmed. The BlockRun adapter checks the
provider response's resolved model ID; a model ID in generated JSON is not
routing evidence.

NVIDIA NIM entries are `nvidia/nemotron-3.5-lightning-30b-a3b`,
`nvidia/nemotron-3.5-bolt-e4b`, and
`nvidia/nemotron-3.5-super-vl-120b-a12b`. The public NIM model listing
confirms these IDs, while account quotas and model context/output limits remain
unverified. The operator reports that the Super-VL call returned
`private/nvidia/nemotron-3.5-super-120b-a12b` in provider response metadata.
The adapter rejects a response unless its resolved model exactly matches the
assignment; that candidate is therefore partially verified and blocked.
The [NVIDIA NIM model listing](https://integrate.api.nvidia.com/v1/models)
confirms the three requested public model IDs.

Cohere entries are `command-a-plus-05-2026`, `command-a-03-2025`, and
`command-r-plus-08-2024`. Cohere documents JSON Schema responses for these
models. Trial keys are free and rate-limited (20 requests/minute per model
and 1,000 calls/month); production keys are billed. The key type and account
eligibility for this deployment are not verified, so Cohere scheduling remains
disabled. See Cohere's [structured output](https://docs.cohere.com/v2/docs/structured-outputs),
[rate limit](https://docs.cohere.com/docs/rate-limits), and
[pricing](https://docs.cohere.com/v2/docs/how-does-cohere-pricing-work)
documentation.
Cohere's documented v2 response does not include a resolved model field; the
adapter uses the assigned request model and rejects a mismatch if the provider
returns such a field.

OpenRouter entries are `nvidia/nemotron-3.5-lightning:free`,
`nvidia/nemotron-3.5-super-vl:free`, and
`baidu/ernie-5.5-flash-preview:free`. OpenRouter's public catalog currently
lists all three at zero token price and publishes context/output limits. Its
endpoint metadata does not list `response_format` among the first model's
supported parameters, despite the operator's reported strict-schema test; that
conflict and unknown account-level limits keep all three blocked. Requests pin
the upstream provider and disable fallbacks. See the [OpenRouter API
reference](https://openrouter.ai/docs/api_reference/overview.md) and each
[model endpoint listing](https://openrouter.ai/api/v1/models).

SEA-LION entries are `aisingapore/Qwen-SEA-LION-v4-32B-IT` and
`aisingapore/Gemma-SEA-LION-v4-27B-IT`. AI Singapore documents its
OpenAI-compatible `/v1/chat/completions` API and 128K contexts for both model
families. The operator reports a free POC key limited to 10 requests/minute and
successful strict-schema calls. Daily account quotas and API output limits
remain unknown, so both candidates stay blocked. See the [SEA-LION API
guide](https://docs.sea-lion.ai/guides/inferencing/api.md), [Qwen model
card](https://docs.sea-lion.ai/models/sea-lion-v4/qwen-sea-lion-v4-32b.md),
and [Gemma model
card](https://docs.sea-lion.ai/models/sea-lion-v4/gemma-sea-lion-v4-27b.md).

DreamPrompting entries are `groq/qwen/qwen3.6-27b`,
`google/gemini-3.1-flash-lite`, and `mistral/mistral-small-latest`. Its
[API documentation](https://dreamprompting.com/api-docs) describes a free API
key, an OpenAI-compatible chat-completions endpoint, 100 requests/minute per
IP, and rolling account quotas of 5,000 requests and 500,000 tokens per day;
it caps inputs at 32,000 tokens and outputs at 8,192. Requests explicitly set
`allow_fallback: false`; the adapter checks the resolved model, `provider`, and
`X-Served-By` against the requested upstream. The operator reports successful
strict-schema tests, but schema support is not documented, and the configured
key has not been verified to use DreamPrompting's free quota rather than
bring-your-own-provider credentials. Local quota reservations do not include
DreamPrompting usage from outside this application. All three candidates
remain blocked.

Backend-only credential names are `GROQ_API_KEY`,
`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `BLOCKRUN_API_KEY`,
`NVIDIA_API_KEY`, `COHERE_API_KEY`, `OPENROUTER_API_KEY`, and
`SEA_LION_API_KEY`, and `DREAMPROMPTING_API_KEY`;
setting them does not enable any candidate. Adapters read credentials only
when invoked.
No credentials are needed or consumed in this phase.

Exact model evidence and unknowns are listed in
[provider verification](ai/SIX_MODEL_PROVIDER_VERIFICATION.md). The approved
target design and migration gates are in
[the six-model architecture](ai/SIX_MODEL_ARCHITECTURE.md). There is no
provider/model fallback or live connection check during this transition.

The `/api/ai/health` endpoint reports `migration_pending`. The
`/api/ai/usage` endpoint is read-only and exposes historical JSON-ledger data;
it does not indicate current provider eligibility, current usage, or a
zero-cost guarantee.

The durable batch/job ledger uses Node.js built-in `node:sqlite` and requires
Node.js 24.11.0 or later. SQLite is experimental in this Node release.
Terminal jobs, attempts, and normalized results are retained for seven days
from job completion by default (`USAGE_LEDGER_RETENTION_DAYS`). Expired job
cleanup runs when the ledger opens or on an explicit cleanup call; batches,
snapshots, and projects are not automatically removed. The existing JSON usage
ledger and `/api/ai/usage` data remain unchanged and are not imported, migrated,
modified, or deleted. Raw provider response bodies are not stored.

Attempts have per-ledger process ownership and renewable leases. Recovery is an
explicit operation: it only recovers expired work when its recorded owner is
confirmed absent on the same host. Ownerless legacy attempts and unknown-host
owners are left untouched. Recovery is not enabled at startup and is not
integrated with a scheduler.

Prompt 10 adds a bounded scheduler module with mocked tests, but it is not
connected to an API route or the IBM assessment flow. It requires prebuilt,
context-bounded requests and reserves configured rate/token budgets before
dispatch. Cloudflare Neuron reservations use the shared 10,000-Neuron daily
limit and recent SQLite attempt usage; they do not include provider usage from
outside this application. All twenty-three configured models remain blocked and
operator-disabled, so the scheduler currently reports blocked models and makes
no provider calls. No API credentials, live requests, or runtime checks are
required for its tests.
