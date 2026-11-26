## Task 1 — Recommendations

### Added
- Recommendation engine: heuristic candidates + scoring + Groq re-rank, per profile (`services/recommendation/*`).
- Snapshot cache (TTL, LRU, shared in-flight requests, version invalidation on watch/progress/feedback/profile changes).
- Endpoints: `GET /api/recommendations/home`, paged `GET /api/recommendations`, `/similar/:id`, `/search`.
- Feedback: `POST/DELETE/GET /api/feedback` (More like this, Not interested, Already watched, Undo).
- Kids-profile safety layers; rate limits; `no-store` headers.
- Frontend: recommendation rows, per-card feedback menu, Undo toast, real "More Like This" in the modal, Load more, skeleton/error/empty states, hardened Search (debounce, abort, retry).
- `npm run seed:rec` demo data.
- Env vars in `ENV_ADDITIONS.txt`.

### Changed
- `/api/recommendations` and `/api/recommendations/search` return `items`; the temporary `movies` alias is gone.
- Browse page no longer calls the old recommendations endpoint; rows come from `/home`.
- `components/ui/Toast.tsx`: optional action button (Undo); existing calls unchanged.

### Removed
- Old Groq compatibility shim in `config/groq.js` (use `getGroq()`).
- `movies` alias on recommendation and search responses.

### Known limits
- Cache and breaker are per process.
- Undo after a silent focus refetch restores the title on the next refresh.
