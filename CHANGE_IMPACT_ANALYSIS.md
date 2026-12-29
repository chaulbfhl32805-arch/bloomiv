# Change Impact Analysis — BLOOMI AI Upgrade

## 1. Per-File Modification Control

| File | Action | Current Responsibility | Dependent Modules | Justification & Risk |
|---|---|---|---|---|
| `index.html` | Controlled modification | Core UI, CSS, state persistence, Firebase Auth/Sync, Pomodoro, task ranking, garden, admin, Gemini AI | All routes & user data | Fix verified defects D1–D4; load 4 isolated `src/*.js` modules; extend garden UI (7th stage preserving 48 GP cycle), add streak UI on dashboard/analytics, wire AI tutor dialog & guardrails. Risk mitigated via additive fields, unchanged core math, and full E2E/unit regression checks. |
| `README.md` | Controlled modification | Setup guide for Firebase & shared Gemini key | Operators / contributors | Add brief overview of `src/` modules and `node --test tests/` command; preserve existing Firestore Rules & Gemini setup instructions verbatim. |
| `src/streak.js` | New isolated module | Streak calculation, VN timezone, calendar & milestone rendering, cross-device merge | `index.html` (`syncProgress`, `PAGES.dashboard`, `anaHTML`, `mergeState`) | Avoids rewriting existing task engine or Pomodoro logic. |
| `src/garden.js` | New isolated module | Seasons, cosmetic weather, 6-rarity collection, harvest dialog, SVG/HTML scenes | `index.html` (`gardenHTML`, `harvest`, `coll-view`, `syncProgress`) | Avoids altering `gpOf()` or `CAP = 15`. |
| `src/knowledge-base.js` | New isolated module | Curated curriculum knowledge base with 7 metadata fields | `src/learning-ai.js` | Data-only module; easy to audit and extend without touching UI. |
| `src/learning-ai.js` | New isolated module | Domain guardrails, injection detection, KB retrieval & sanitization, output checks | `index.html` (`handleLearningChat`, `runHelpGo`) | Preserves Gemini model config and existing `helpSteps()` offline flow. |
| `tests/*.test.js` | New test files | Automated unit, AI evaluation, and regression verification | CI / local verification | Zero runtime impact (not loaded by `index.html`). |

## 2. Protected Code Justification

Modifications inside protected functions of `index.html` are strictly limited to:
- `boot()`, `startSession()`, `signInGoogle()`, `testConn()`: fixing verified defects D1–D3 (broken listener after password reset, concurrent session race, Google popup fallback & diagnostic truncation).
- `pull()`, `push()`, `attachRealtime()`, reset handler: fixing defect D4 (additive cross-device merge and `online` retry).
- `TH`, `STAGES`, `stageOf()`, `plantSVG()`: inserting stage 6 (`Lúa chín`, 42 GP) and shifting harvest to stage 7 (`Thu hoạch`, 48 GP) so total harvest cycle remains exactly **48 GP**.
- `syncGarden()`, `logSession()`: invoking additive `syncProgress()` without altering `gpOf()`, `CAP`, or `S.sessions` schema.
- `runHelpGo()`, `showHelp()`, `callGemini()`, `buildGeminiChatContents()`: routing chat through `BloomiAI` guardrails without changing `GEMINI_DEFAULT_MODEL`, `GEMINI_MODELS`, or `loadSharedAiConfig()`.

Unmodified protected logic:
- `candidates()`, `generate()`, `autoSuggest()`, `setTaskDone()`, `setAssignDone()`, `removeItem()`, `moveTask()`
- `MODES`, `startTimer()`, `toBreak()`, `phaseEnd()`, `checkin()`
- `checkReminder()`, `makeICS()`, `weekStats()`, `procData()`, `procScoreOf()`
- `FIREBASE_CONFIG`, `ADMIN_EMAILS`, `FB_RULES_SNIPPET`, admin dashboard tables, CSV export.

## 3. Rollback Plan

- **Instant rollback to original production (`4fd6178`):**
  ```bash
  git checkout main
  ```
  (Or restore specifically from immutable backup branch `backup/v1-original`.)
- **Selective rollback of any single upgrade phase:**
  Each phase is committed separately on `upgrade/bloomi-2.1-controlled` (`docs`, `fix(auth)`, `feat(modules)`, `feat(ui)`, `test`), allowing clean `git revert <commit>` per layer.
- **Data backward compatibility:** All new fields (`S.learn`, `S.garden.coll`, `S.garden.season`, `S.resetAt`) are additive and optional; reverting to `4fd6178` reads existing user documents cleanly without data loss.
