# React Accessibility Checker

React Accessibility Checker provides HTML, single-file React source, and React
project-folder analysis. HTML uploads are checked by IBM Equal Access.
Single-file React analysis extracts bounded static source evidence and does not
run IBM. Project analysis safely indexes selected files, creates static HTML
projections where supported, and reports IBM results separately from model
advice and coverage gaps. The application does not modify uploaded projects.

## Technology stack

- React
- TypeScript
- Vite
- npm

## Prerequisites

- Node.js `^20.19.0` or `>=22.12.0`
- npm (included with Node.js)

## Contextual model assessments

Contextual model assessments use bounded evidence and are kept separate from
IBM findings. They are disabled by default; set
`RAC_CONTEXTUAL_AI_ENABLED=true` in the backend environment to opt in. Provider
credentials are also required; the registry contains 16 operator-attested
candidate models across seven model-bearing providers. DreamPrompting remains
registered but currently has no eligible model routes. Only credential-ready
models are scheduled. A disabled, failed, or missing model result is not a
negative assessment. IBM Equal Access remains the rules-based checker for
supported HTML input.

See [current provider setup](docs/AI_PROVIDER_SETUP.md) for eligible models,
credentials, application limits, and runtime safeguards. The linked six-model
architecture and provider-verification documents describe the earlier
migration and are retained as historical design records.

## Project analysis lifecycle

Project analysis runs in Docker distributed mode (`ASSESSMENT_MODE=distributed`).
`POST /api/analyze-project` accepts the upload with `202 Accepted` and returns
an `analysisId`, `statusUrl`, and `reportUrl`. Poll the status URL for
persisted IBM and contextual-target progress; fetch the report URL after the
analysis reaches a terminal state. The final report keeps IBM findings separate
from contextual model advice and identifies targets that were not assessed.
`DISTRIBUTED_TARGET_CEILING` optionally caps contextual targets per analysis
(default `100`, maximum `150`).

### Run the distributed Docker stack

The Compose stack runs the backend and Redis in Docker, with three IBM artifact
workers and five AI target workers. The browser app can still run through Vite
on the host; it sends requests to `http://localhost:3001`, which Docker publishes
from the backend container.

Copy `backend/.env.example` to `backend/.env` if needed. Keep provider keys in
that ignored file; Compose passes it to the backend and AI workers. Set
`RAC_CONTEXTUAL_AI_ENABLED=true` there only when you intend to opt in to model
assessments. The Compose project also needs `INTERNAL_WORKER_TOKEN` in the
repository-root `.env`; generate a local value without printing it with:

```powershell
if (-not (Test-Path .env)) { New-Item -ItemType File -Path .env | Out-Null }
if (-not (Select-String -Path .env -Pattern '^INTERNAL_WORKER_TOKEN=' -Quiet)) {
  $token = node -p "require('node:crypto').randomBytes(32).toString('hex')"
  Add-Content -Path .env -Value "INTERNAL_WORKER_TOKEN=$token"
}
```

From the repository root, start the services and the Vite frontend:

```powershell
docker compose -p rac-accessibility up --build -d
docker compose -p rac-accessibility ps
Set-Location frontend
npm run dev
```

Open the URL Vite prints. Stop the containers with
`docker compose -p rac-accessibility down`; omit `-v` to retain Redis and ledger
data. Do not also run the host backend on port `3001` while the Compose backend
is running.

`RAC_AI_ENABLED`, `RAC_AI_MODEL`, and the `RAC_AI_*` quota/concurrency settings
are not the distributed runtime controls. Distributed contextual work uses
`RAC_CONTEXTUAL_AI_ENABLED`, eligible registry entries, provider credentials,
and `AI_WORKER_CONCURRENCY`. The contextual opt-in and credentials must be
available to both backend and AI workers. `GEMINI_API_KEY` and
`RAC_AI_MODEL=gemini-3.6-flash` do not select a supported model. The registry
and provider credentials do not trigger inference by themselves; leave the
contextual opt-in false to run only IBM analysis.

From the `backend` directory, run `npm run dev`. Optional analysis logs can
include snippets from the submitted HTML; set
`$env:RAC_LOG_ANALYSIS = "0"` before startup to disable them.

## Local development

For current migration status, see [AI provider setup](docs/AI_PROVIDER_SETUP.md).

Run these commands from the project root:

```sh
cd frontend
npm install
npm run dev
```

Vite prints the local development URL after the server starts. To type-check
and build the frontend, run:

```sh
npm run build
```

To run the frontend linter:

```sh
npm run lint
```
