# Existing Feature Inventory — BLOOMI AI (Baseline `4fd6178`)

All items marked **PROTECTED** must remain functionally intact with zero regressions.

## 1. Navigation & Routes

| Route | Label | Status | Key Functions |
|---|---|---|---|
| `#dashboard` | Tổng quan | PROTECTED | `PAGES.dashboard()`, `planNote()`, `remindCard()` |
| `#profile` | Hồ sơ học tập | PROTECTED | `PAGES.profile()`, `accountHTML()`, `formHTML()`, `listHTML()` |
| `#tasks` | Việc ưu tiên hôm nay | PROTECTED | `PAGES.tasks()`, `taskRow()`, `moveTask()` |
| `#pomodoro` | Pomodoro | PROTECTED | `pomoHTML()`, `startTimer()`, `toBreak()`, `logSession()`, `phaseEnd()`, `checkin()` |
| `#analytics` | Phân tích học tập | PROTECTED | `anaHTML()`, `weekStats()` |
| `#procrastination` | Mức độ trì hoãn | PROTECTED | `procHTML()`, `procData()`, `procScoreOf()` |
| `#garden` | Vườn của tôi | PROTECTED (extended additively) | `gardenHTML()`, `syncGarden()`, `plantSVG()`, `fruitSVG()` |
| `#admin` | Quản trị viên (admin only) | PROTECTED | `adminHTML()`, `loadAdminData()`, `openStudentDetail()`, `exportAdminCSV()` |

## 2. Core Business Logic

| Feature | Status | Details |
|---|---|---|
| Subject / Test / Assignment CRUD | PROTECTED | `ensureSubject()`, `removeItem()`, `setTaskDone()`, `setAssignDone()`, `numField()`, `RANGE` validation |
| Priority Task Scoring | PROTECTED | `candidates()` scores assignments (overdue 55, today 50, tomorrow 40, ≤3d 30, ≤7d 15, else 5 + gap×3), tests (≤1d 45, ≤3d 35, ≤7d 25, ≤14d 10 + gap×3), weak subjects (10 + gap×3). `generate()` fills up to 5 tasks within 90% of remaining daily minutes. |
| Auto-Suggest | PROTECTED | `autoSuggest()` runs once per day on non-profile routes when tasks are empty |
| Smart Pomodoro | PROTECTED | `MODES`: `easy` (10/3), `classic` (25/5), `deep` (40/10); timer persistence across route changes; live `document.title` countdown; check-in dialog on focus completion/early break |
| Reminders & Calendar Export | PROTECTED | `checkReminder()` in-page banner after configured `remind.time`, snooze 30m, browser Notification API opt-in, `.ics` export (`makeICS()`) |
| 7-Day Learning Analytics | PROTECTED | `weekStats()` calculates today mins, weekly mins, completed/total tasks, completion %, Pomodoro count, actual vs planned mins, postpone count, 7-day bar chart |
| Procrastination Score | PROTECTED | `procData()` computes 0–100 score from postpones (max 40), overdue assignments (max 30), missed past tasks when ≥3 past tasks exist (max 30) |
| Rice Garden GP Math | PROTECTED | `gpOf(t) = clamp(round(min/10), 1, 8)`, daily cap `CAP = 15`, full harvest cycle = **48 GP** (`awarded[taskId]` prevents double counting) |
| "Mình bị kẹt" Assistant | PROTECTED (hardened additively) | `helpSteps()`, `openHelp()`, `runHelpGo()`, `showHelp()` with 5 stuck reasons (`start`, `understand`, `partial`, `motivation`, `time`), offline fallback steps, Gemini JSON plan breakdown, teacher question template, follow-up chat |
| Sample Data & Reset | PROTECTED | `demo()` preserves `garden`, `sessions`, `remind`, `mode` (and now `learn`); `reset` clears data with confirmation |
| Light / Dark Theme | PROTECTED | `gieo:theme` persistence + `prefers-color-scheme: dark` |
| Firebase Auth & Admin | PROTECTED (defects D1–D4 fixed) | Email/Password sign-in/up, Google OAuth, password reset, guest mode with migration prompt, Firestore realtime sync, visit tracking, admin role check, CSV export, shared Gemini key management |

## 3. Authorized Upgrade Scope Only

- **Module A (Rice Garden):** 7th stage (`Thu hoạch`) keeping the 48 GP cycle total, 4 seasons, 5 cosmetic weather states, 6 rare rice collectibles (`common` to `mythic`), animated harvest modal, persistent collection timestamps.
- **Module B (Streak):** `Asia/Ho_Chi_Minh` daily qualification (task done or qualifying Pomodoro session), current/longest streak, monthly calendar, 6 milestones (3, 7, 14, 30, 60, 100 days) unlocking garden decorations, duplicate prevention, cross-device additive merge.
- **Module C (Learning AI):** Educational-domain restriction, standardized out-of-domain refusal, curated knowledge base with 7 metadata fields, keyword retrieval (RAG), prompt-injection protection, source verification & output citation/URL guardrails, 60+ case evaluation suite.
- **Module D (Authentication & Sync):** Root-cause fixes for D1–D4 without replacing Firebase Auth or breaking existing user data.
