# Phase 8 Prompt — API Lifecycle and Reporting UI

You are working in `D:\react-accessibility-checker` on `feature/architecture-redesign`. Read the approved Phase 1 API/status decisions and the completed persistence, queue, IBM, and AI contracts.

## Objective

Expose truthful distributed progress and final results while preserving the current local-mode flow. Keep IBM and AI reports distinct.

## Scope

- Preserve `ASSESSMENT_MODE=local` behavior, including the current synchronous project response, unless the approved contract explicitly versions it.
- For distributed mode, implement the approved accepted-analysis response and durable status/final-report retrieval. Prefer simple polling with bounded backoff unless Phase 1 chose and justified another transport.
- Provide progress derived from persisted job states, not worker-local counters or approximate queue length alone. Show artifact-level IBM progress and target-level AI progress separately.
- Expose clear analysis states for intake/indexing, queued/running, partial, completed, and failed work. Include terminal per-job/per-target status and failure reason without exposing secrets or internal stack traces.
- Update frontend upload handling, progress/cancellation/error state as approved, response parsing, and report rendering. Do not mark the analysis complete until required results have persisted.
- Keep IBM findings and their counts separate from AI rule outcomes. Do not double-count correlated findings as one confirmed issue. Show source path/line, artifact or target ID, rules assessed/withheld, model/provider, attempts, and evidence where available.
- Show supported IBM counts only; never invent passed checks. Clearly distinguish `potential_issue`, `no_issue_detected`, `insufficient_context`, `cannot_be_assessed`, and skipped/not-assessed rules according to the approved contract.
- Ensure the UI explains static-analysis limitations and partial coverage.

## Tests and verification

- Local mode endpoint and frontend tests retain their existing contract.
- Distributed lifecycle tests cover accepted response, polling through queued/running/partial/terminal states, backend restart, and malformed/incomplete final response.
- UI tests cover separate IBM/AI sections, progress values, partial results, failed jobs, zero eligible AI targets, and accessible loading/error states.
- Run backend test/build and frontend test/lint/build.

## Constraints

- Do not put provider calls or job state in the browser.
- Do not expose internal worker credentials or raw queue messages.
- Do not report queued work as assessed or missing work as passed.
- Stop after local and distributed UI flows are verified.
