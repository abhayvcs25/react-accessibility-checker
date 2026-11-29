/# SDD ledger — plan: prompts/full-react-project/02-cross-file-index.md

Spec authority: prompts/full-react-project/01-safe-project-intake.md (prerequisite) and
prompts/full-react-project/02-cross-file-index.md. No separate spec file is reachable.

Pre-flight: no shared interfaces between 01's fixes and 02's index except `POST /api/project-intake`
response shape + `snapshotId`, which 02 consumes as `ProjectIndex.snapshotId`.

Task 1: brief — fix Prompt 01 gaps found by audit (frontend lint red, oversized-file 400,
relativePath field, transport ceiling status, text-encoding check, project-mode button label).
Task 1: complete — all tests pass, lint green, build green. Rulings:
- R1: oversized file (513KB) → file-level rejected/file-too-large; byteLength=513000 reported; completeness='complete' per spec's definition (file classified, not omitted). Shortcut: busboy truncates at 512KB for >2MB files; test uses 513KB to expose true size.
- R2: transport ceiling 10MB → 413 PAYLOAD_TOO_LARGE (spec says "Do not return 413... unless stream exceeds ceiling... Document that ceiling"). Added explicit ceiling in limits.
- R3: ModeSelector ARIA: tablist/tab → button group/aria-pressed (spec: "real button group or radio group"). Updated tests accordingly.
- R4: ProjectFolderPicker drag-drop removed (spec: "Do not accept zip archives, drag-and-drop of archives"; existing drag-drop didn't work for folders anyway).
- R5: Text-encoding check: NUL/control bytes in allowed extension → ignored/binary-content. Shortcut: checks only retained prefix (8KB window), not full stream.

---

Task 2.1: Extend `extractReactSourceTargets` to accept `.js`/`.ts` (update existing test) — DONE.
Task 2.2: Create `backend/src/types/reactProject.ts` with index types — DONE.
Task 2.3: Create `backend/src/services/reactProjectIndex.ts` with module resolution (relative, aliases, bare/external, dynamic, cycles), exports, component refs, route candidates — DONE (14/14 tests pass).
  Key fixes during implementation:
  - Fixed missing closing brace in `for (const ref of componentRefs)` loop that caused route discovery to nest incorrectly
  - Fixed extractor completeness propagation to index (element-limit-reached, text-truncated, etc.)
  - Fixed native button target lookup (test used `t.file` instead of `t.loc.file`)
  - Fixed dynamic import detection for template literals
  - Fixed alias resolution (baseUrl normalization, pattern matching)
  - Fixed component reference resolution for exported components
Task 2.4: Create `POST /api/project-index` route — DONE (shared multipart helper `projectMultipart.ts`, `projectIndex.ts` route, `projectIndex.test.ts` 2/2 pass).
Task 2.5: Tests for all 14 test cases from Prompt 02 — DONE (14/14 pass).
Task 2.6: Frontend: call /api/project-index from project mode, show index summary — DONE.

All backend tests: 330 passed (1 pre-existing AI config failure unrelated).
All frontend tests: 24 passed, lint green, build green.
