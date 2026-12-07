# Contextual AI provider setup

Contextual assessments are disabled by default. Distributed project and
single-file React contextual work requires `RAC_CONTEXTUAL_AI_ENABLED=true`,
an eligible registry entry, and credentials for that model's provider in the
backend and AI worker environments. Without all three, no model request is
scheduled. IBM Equal Access analysis remains independent.

The registry contains 23 operator-attested candidates across eight providers.
The operator confirmed the listed routes, structured-output behavior, and
account billing/quota status, and explicitly approved paid usage when the
contextual opt-in and credentials are present. This is not a live check by
the application, a guarantee of current provider availability, or a guarantee
of zero cost. Automated tests use fake credentials and mock responses only.

## Eligible provider/model entries

| Provider | Eligible model IDs |
|---|---|
| Groq | `openai/gpt-oss-120b`; `openai/gpt-oss-20b`; `qwen/qwen3.8-27b` |
| Cloudflare Workers AI | `@cf/zai-org/glm-4.7-flash`; `@cf/google/gemma-4-26b-a4b-it`; `@cf/ibm-granite/granite-4.0-h-micro` |
| OpenRouter | `nvidia/nemotron-3.5-lightning:free`; `nvidia/nemotron-3.5-super-vl:free`; `baidu/ernie-5.5-flash-preview:free` |
| DreamPrompting | `groq/qwen/qwen3.6-27b`; `google/gemini-3.1-flash-lite`; `mistral/mistral-small-latest` |
| SEA-LION | `aisingapore/Qwen-SEA-LION-v4-32B-IT`; `aisingapore/Gemma-SEA-LION-v4-27B-IT` |
| NVIDIA NIM | `nvidia/nemotron-3.5-lightning-30b-a3b`; `nvidia/nemotron-3.5-bolt-e4b`; `nvidia/nemotron-3.5-super-vl-120b-a12b` |
| Cohere | `command-a-plus-05-2026`; `command-a-03-2025`; `command-r-plus-08-2024` |
| BlockRun | `nvidia/nemotron-3.5-bolt`; `nvidia/nemotron-3-ultra-550b`; `nvidia/nemotron-3-super-120b` |

## Credentials

Set provider credentials only in the ignored `backend/.env`; Compose loads
that file into the backend and AI worker containers. Keep real credentials out
of source control and test output.

| Provider | Required variable(s) |
|---|---|
| Groq | `GROQ_API_KEY` |
| Cloudflare Workers AI | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` |
| OpenRouter | `OPENROUTER_API_KEY` |
| DreamPrompting | `DREAMPROMPTING_API_KEY` |
| SEA-LION | `SEA_LION_API_KEY` |
| NVIDIA NIM | `NVIDIA_API_KEY` |
| Cohere | `COHERE_API_KEY` |
| BlockRun | `BLOCKRUN_API_KEY` |

`backend/.env.example` contains blank placeholders. Set
`RAC_CONTEXTUAL_AI_ENABLED=true` in the same environment only when you intend
to permit contextual provider requests. `RAC_AI_ENABLED`, `RAC_AI_MODEL`,
`GEMINI_API_KEY`, and the legacy `RAC_AI_*` quota settings do not enable or
select these distributed models. `RAC_AI_LIVE_TEST_ENABLED` remains a
separate, disabled-by-default live-test gate.

## Runtime safeguards and verification limits

- The backend filters candidates by configured credentials before scheduling;
  AI workers advertise only credential-ready models unless
  `AI_WORKER_MODEL_IDS` explicitly narrows the list. Runtime readiness checks
  still reject assignments when credentials are missing.
- Both SEA-LION models share one Redis-backed sliding-window limit of 10
  requests per minute across distributed AI workers.
- The NVIDIA NIM Super-VL public model may return
  `private/nvidia/nemotron-3.5-super-120b-a12b`. The adapter accepts that alias
  only when the JSON response's `modelId` equals the requested public model ID;
  other model mismatches remain errors.
- NIM candidates use an application context cap of 32,000 tokens and a
  2,048-token output cap because the provider-specific limits were not
  established in the registry. SEA-LION uses a 2,048-token output cap. These
  are application bounds, not claims about provider maximums.
- Provider registry tests verify all 23 `{providerId, modelId}` pairs with
  mock credentials. Provider client and distributed-worker tests use mocked
  fetch/Redis behavior; they do not call live providers or establish current
  account quotas.

The detailed architecture and historical evidence documents under `docs/ai/`
describe the earlier six-model migration; this file is the current registry
and setup reference.
