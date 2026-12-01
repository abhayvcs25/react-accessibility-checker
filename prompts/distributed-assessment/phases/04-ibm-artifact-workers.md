# Phase 4 Prompt — IBM Artifact Workers

You are working in `D:\react-accessibility-checker` on `feature/architecture-redesign`. Read the approved audit, persistence contracts, and queue/runtime foundation first.

## Objective

Move IBM execution to three independent worker instances while preserving the existing checker and artifact-level semantics.

## Scope

- Create exactly one IBM queue job for each scannable native-HTML or static-projection artifact. Never create an IBM job per extracted target.
- Persist the artifact payload/reference and source mapping before enqueue. Workers fetch the artifact from the backend using the approved authenticated internal API.
- Reuse the current `runBareIbmScan` behavior/configuration inside the IBM worker image. Verify how `.achecker.yml`, Node runtime, and checker shutdown are handled in a container.
- Submit full IBM result categories, issues, and execution metadata to the backend. The backend validates artifact/job/attempt identity, persists the result idempotently, then acknowledges successful completion.
- Record failed, skipped, and incomplete artifacts honestly. Do not invent pass counts that the IBM response does not supply.
- Preserve source mapping where available. Do not filter an AI target merely because an IBM issue maps to it.
- Follow the approved IBM/AI sequencing decision. If AI waits for IBM, enqueue eligible target jobs only after the backend has persisted all terminal IBM artifact outcomes; if Phase 1 approved parallel execution, keep the separate result stores and correlation semantics.

## Tests and verification

- Mocked IBM worker result, error, retry/delivery duplicate, stale result, and worker crash/recovery.
- Several artifact jobs are consumed by multiple worker instances without duplicate persisted findings.
- Native HTML, projected HTML, empty/not-scanned artifact, source mapping, and partial project cases.
- Existing checker and project analyzer tests remain unchanged in intent and pass.
- Verify IBM summary values are exactly those returned by the existing checker.

## Constraints

- Preserve the current local-mode IBM path.
- Do not rewrite or upgrade the checker without evidence from the audit.
- Do not let IBM workers access SQLite or receive the whole React upload unnecessarily.
- Do not report IBM and AI findings as one authoritative violation count.
- Stop after IBM artifact distribution is verified.
