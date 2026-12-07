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
credentials and model eligibility are required for inference. A disabled,
blocked, failed, or missing model result is not a negative assessment. IBM
Equal Access remains the rules-based checker for supported HTML input.

Provider setup and verification are documented in [AI provider setup](docs/AI_PROVIDER_SETUP.md),
[the six-model architecture](docs/ai/SIX_MODEL_ARCHITECTURE.md), and
[provider verification](docs/ai/SIX_MODEL_PROVIDER_VERIFICATION.md). Do not
configure legacy model keys or enable billing as a workaround.

## Project analysis lifecycle

Local project analysis remains synchronous. When the backend runs with
`ASSESSMENT_MODE=distributed`, `POST /api/analyze-project` accepts the upload
with `202 Accepted` and returns an `analysisId`, `statusUrl`, and `reportUrl`.
Poll the status URL for persisted IBM and contextual-target progress; fetch the
report URL after the analysis reaches a terminal state. The final report keeps
IBM findings separate from contextual model advice and identifies targets that
were not assessed. `DISTRIBUTED_TARGET_CEILING` optionally caps contextual
targets per analysis (default `100`, maximum `150`).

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
