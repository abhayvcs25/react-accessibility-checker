# Phase 6 Prompt — Multi-Rule AI Target Jobs

You are working in `D:\react-accessibility-checker` on `feature/architecture-redesign`. Read the approved status/schema decisions, Phase 2 persistence contracts, and Phase 5 provider/model contract.

## Objective

Replace the current one-target/one-rule assessment payload with one AI job per eligible target containing its compatible, assessable rules. Keep each rule's judgment independent and evidence-bounded.

## Scope

- Adapt the existing project rule map and evidence builder; do not re-extract source or weaken static-evidence requirements.
- For each target, persist all applicable rules, which are assessable, which are withheld, and a specific reason for every withheld rule.
- Create one target job only when it has at least one eligible rule. Include only eligible rules and their rule-specific evidence requirements. Never send the full project or whole source files as a substitute for bounded evidence.
- Keep stable target ID, analysis ID, source path/line/column, artifact association, completeness, and allowed evidence IDs in the job contract.
- Define a versioned response containing the matching target ID and exactly one result for every submitted rule: no missing, duplicate, or unexpected rule IDs. Validate target, rule, status, required fields, and evidence references. Treat any malformed/incomplete multi-rule response atomically as an invalid attempt; do not accept partial JSON as a complete target result.
- Persist individual rule results and derive target status deterministically:
  - any rule `potential_issue` → target `potential_issue`;
  - all submitted rules `no_issue_detected` → target `no_issue_detected`;
  - otherwise a valid unresolved rule → target `insufficient_context`;
  - no valid result after the bounded technical failover budget → target `cannot_be_assessed`.
- Preserve excluded/not-assessed rule coverage separately. A target result must not imply unsubmitted rules were checked.
- Use the status vocabulary approved in Phase 1. Preserve the existing advisory meaning; do not turn AI output into confirmed IBM findings or a definitive conformance claim.
- Keep one model assigned to a target attempt. This phase defines the payload/validator/storage behavior; distributed scheduling and failover belong to Phase 7.

## Tests and verification

- One target with multiple eligible rules returns and stores all individual results.
- Reject wrong target IDs, missing/extra/duplicate rule results, invalid statuses, malformed evidence references, and oversized output.
- Test mixed rule outcomes, target aggregation precedence, all-pass versus partial coverage, and valid `insufficient_context` (not a technical failure).
- Confirm unassessable rules remain withheld and appear with reasons.
- Keep existing single-file and HTML response schemas compatible or version the change explicitly; run related backend/frontend parser tests and builds.

## Constraints

- Do not bundle every global rule into every target job.
- Do not use a model's overall target status as a substitute for per-rule results.
- Do not retry another model merely because a valid rule result is `insufficient_context`.
- Stop after the multi-rule contract is validated locally with mock outcomes.
