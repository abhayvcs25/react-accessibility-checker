# SDD ledger — plan: prompts/full-react-project/03-static-html-projection-and-ibm.md

Spec authority: prompts/full-react-project/03-static-html-projection-and-ibm.md. Prerequisites: 01 and 02 done and tests passing.

Task 1: Create `backend/src/services/reactStaticProjection.ts` (static HTML projection, HTML/attr escaping, pure component inlining depth<=3 + cycle guard, page roots + ambiguous guard, user-html mount shell vs generated lang="und" shell, 1:1 DOM XPath sourceMapping) — DONE (13/13 tests pass).
Task 2: Add `runBareIbmScan` in `backend/src/services/checker.ts` (reuses `ensureConfiguration`, `enqueue`, `aChecker.getCompliance`, `normalizeIssue` without `analyzeHtml` or model scheduling) — DONE.
Task 3: Create `backend/src/services/projectAnalyzer.ts` (`analyzeProject`) and `POST /api/analyze-project` route in `backend/src/routes/analyzeProject.ts` — DONE.
Task 4: Tests in `backend/__tests__/routes/analyzeProject.test.ts` (real `accessibility-checker` scan on native HTML + static projection, `runContextualAssessmentJobs` not called, raw JSX never passed to IBM, per-artifact error isolation) — DONE (2/2 tests pass).
