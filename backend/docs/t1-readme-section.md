# Recommendations (Task 1) — README section

Paste under your existing README. Nothing here replaces existing text.

## What it does
Per-profile recommendations: Groq AI ranks a heuristic shortlist, heuristics carry everything when AI is off. Feedback (More like this / Not interested / Already watched) feeds the ranking. Kids profiles are filtered on the server in several layers; the AI can never add a title the server did not already allow.

## Env vars (all optional; defaults shown; see `ENV_ADDITIONS.txt`)
| Var | Default | Meaning |
|---|---|---|
| `GROQ_API_KEY` | empty | Empty = AI off, heuristics only. Free-tier key is fine |
| `GROQ_MODEL` | set yours (`openai/gpt-oss-120b`) | Model name |
| `GROQ_TIMEOUT_MS` | 6000 | Per-call timeout, no SDK retries |
| `GROQ_COOLDOWN_SEC` | 60 | Breaker cooldown (429 uses Retry-After, capped at 300 s) |
| `REC_WEIGHT_AI/SIM/POP/FB` | .35/.30/.15/.20 | Score blend |
| `REC_CANDIDATE_CAP` / `REC_AI_CANDIDATES` / `REC_RESULT_CAP` | 300 / 40 / 100 | Shortlist sizes |
| `REC_CACHE_TTL_SEC` / `REC_CACHE_MAX_ENTRIES` / `REC_AI_CACHE_TTL_SEC` | 600 / 500 / 1800 | Caches |
| `REC_HALF_LIFE_DAYS` | 30 | Recency decay of watch signals |
| `REC_RATE_PER_MIN` / `FEEDBACK_RATE_PER_MIN` | 60 / 60 | Per-user limits |
Frontend: `NEXT_PUBLIC_API_URL`.

## API
All routes need a Bearer token and `profileId` owned by that user. Responses are `no-store`.
- `GET /api/recommendations/home?profileId=` → `{snapshotId, source, generatedAt, rows[{key,title,items}], nextPage}`. `source`: `ai`, `heuristic`, `cold_start`.
- `GET /api/recommendations?profileId=&snapshotId=&page=&limit=` → `{snapshotId, page, items, hasMore}`, or `{reset:true, ...home}` when the snapshot expired. Without `snapshotId` you get page 1 of the live snapshot.
- `GET /api/recommendations/similar/:id?profileId=` → `{seedId, items}`
- `GET /api/recommendations/search?profileId=&q=` → `{query, source:"ai"|"text", items}`
- `POST /api/feedback` `{profileId, contentId, contentType, action}`; `DELETE /api/feedback/:contentId?profileId=&clear=sentiment|watched`; `GET /api/feedback?profileId=` → `{items}`
- Errors: `VALIDATION_ERROR`, `NOT_FOUND`, `CONTENT_RESTRICTED`, `RATE_LIMITED`.
Removed in this release: the old `{movies}` response field on `/recommendations` and `/search` (use `items`).

## Things to know before deploying
- **Cache is per process.** Snapshots, AI results and the breaker live in memory of each Node process. Restart or a second instance = cold cache, and a `snapshotId` from another instance returns `reset:true` (the client handles it). Multi-instance setups need sticky routing or a shared cache (not built).
- **AI fallback.** No key, timeout, 429, bad JSON, or ids not in the shortlist → heuristic ranking, `source:"heuristic"`, search falls back to text. Three failures open the breaker for the cooldown. The page never errors because Groq is down.
- **AI ids are validated** against the server shortlist; if too many are invalid the AI answer is dropped entirely.
- Kids profiles: maturity filter at candidate, AI-output, hydration and feedback layers; `CONTENT_RESTRICTED` on feedback for a title they cannot watch.
- Demo data: `npm run seed:rec` (idempotent, refuses production), `npm run seed:rec -- --reset` removes only what it created.
