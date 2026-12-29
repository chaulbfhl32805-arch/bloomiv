# System Architecture — BLOOMI AI Upgrade

## 1. Design Principle

Keep the existing zero-build static architecture (`index.html` on GitHub Pages + Firebase Auth/Cloud Firestore + direct Gemini API) and add new capabilities as isolated, dependency-free JavaScript modules that run both in the browser (global namespace) and in Node.js (CommonJS for automated testing).

## 2. Module Layout

```text
bloomi-ai/
├── index.html                  # Existing app shell, Firebase Auth/Sync, core workflows, UI wiring
├── README.md                   # Setup and test documentation
├── src/
│   ├── streak.js               # Module B: VN timezone dates, qualification, calendar, milestones, merge
│   ├── garden.js               # Module A: 4 seasons, 5 weather states, 6-rarity collection, SVG/HTML scenes
│   ├── knowledge-base.js       # Module C: Curated academic entries with 7 required metadata fields
│   └── learning-ai.js          # Module C: Input guardrails, retrieval, injection sanitization, output guardrails
└── tests/
    ├── streak-garden.test.js   # Unit tests for streak & rice garden modules + anti-tampering checks
    ├── ai-eval.test.js         # 60+ input/retrieval eval cases + output guardrail & metadata checks
    └── auth-sync-regression.test.js # Syntax, baseline invariants, auth/sync defect checks, cleanliness check
```

## 3. Data Flow & State Schema

- Storage keys remain unchanged: `gieo:v1` (guest) and `gieo:v1:<uid>` (signed-in).
- Existing fields in `S` (`profile`, `subjects`, `tests`, `assignments`, `tasks`, `sessions`, `postLog`, `skip`, `remind`, `snooze`, `mode`, `ptask`, `timer`, `autoDay`, `allDay`, `demo`, `garden`, `rev`) remain unchanged in shape and semantics.
- Additive fields only:
  - `S.resetAt`: optional epoch ms timestamp set only on explicit user reset, preventing stale devices from resurrecting intentionally deleted data.
  - `S.learn`: `{ v: 1, days: { "YYYY-MM-DD": { t, s, m } }, seen: { "t<id>": 1, "s<id>": 1 }, best: number, awards: { "<milestone>": iso } }`.
  - `S.garden.season`: current season key (`spring | summer | autumn | winter`).
  - `S.garden.coll`: `{ "<varietyId>": isoUnlockTimestamp }`.
  - Each `S.garden.harvests` entry keeps `{ id, date, cycle }` and adds `{ at, season, weather }`.

## 4. Cross-Device Synchronization (`mergeState`)

Backend cloud uses **Supabase Auth + PostgreSQL** (`yqmdkpqrgzchsiigcpal`):
- `public.bloomi_data` (existing): `user_id` (PK, `auth.users`), `data` (`jsonb` containing state + internal `_meta` login/stats metadata stripped on `normalize()`), `updated_at`.
- `public.bloomi_meta` (optional, created via SQL snippet in `#admin`): `id = 'admin'` (admin email list) and `id = 'ai'` (shared Gemini API key + default model `gemini-3.5-flash-lite`).
- `public.bloomi_visits` (optional, created via SQL snippet in `#admin`): visitor telemetry.

When pulling remote state or reconciling on reconnect/realtime `postgres_changes`:
1. If `target.resetAt > prev.resetAt`, respect the explicit reset and do not merge pre-reset records.
2. Otherwise apply additive merge for append-only data:
   - `BloomiStreak.merge(target, prev)` (max counts per day, union of `seen`, union of `awards`, max `best`).
   - `garden.coll` union (keeping earliest valid unlock timestamp).
   - `garden.harvests` union by `id` (chronological order, updating `cycle`).
   - `garden.awarded` union for existing awarded task IDs.
3. If the merge pulled unpushed local progress into the remote snapshot, bump `S.rev = Date.now()` and enqueue a remote write.
4. On browser `online` event, immediately retry `push()` if dirty or unsynced.

## 5. AI Learning Assistant Pipeline

```text
User message
   │
   ▼
BloomiAI.prepare(message)
   ├── clarify (<2 meaningful chars) ──► Return clarification prompt (no API call)
   ├── injection pattern match ────────► Return rule-protection refusal (no API call)
   ├── out-of-domain match ────────────► Return standard refusal (no API call)
   ├── unverified/fabricated trap ─────► Return insufficient-evidence message (no API call)
   ├── reference request w/ no KB hit ─► Return insufficient-evidence message (no API call)
   └── allow + keyword retrieval (top 3 sanitized KB entries)
         │
         ├── No Gemini key ──► Display verified KB excerpt + source metadata (or evidence msg)
         └── Gemini key set ─► Call Gemini with SYSTEM_RULES + <tai_lieu>
                                   │
                                   ▼
                             BloomiAI.finish(reply, prep)
                               ├── System prompt leak check
                               ├── Strip unverified URLs & inline/list citations
                               └── Return cleaned reply + confidence badge + verified KB sources
```

## 6. Trust Boundary Note

- Because GitHub Pages serves static assets only, `BloomiAI` and client-side `streak`/`garden` checks enforce defense-in-depth in the browser. A backend API proxy (e.g., Cloudflare Worker or Firebase Cloud Functions) is recommended in a future phase to move Gemini API keys and authoritative streak/collection writes server-side.
