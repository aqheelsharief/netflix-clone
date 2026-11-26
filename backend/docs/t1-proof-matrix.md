# Task 1 proof matrix

Automated = in `npm test` (321 tests). Manual = run `docs/t1-test-log.md`. Frontend logic was checked in a throwaway harness outside the repo (10 logic + 19 hook tests, all green) and is NOT in `npm test`; the repo has no frontend test runner.

| Requirement | Implemented in | Evidence |
|---|---|---|
| Per-profile home rows, stable contract | `recommendationService.js`, `presenter.js` | Automated: `rows.test.js`, `responseShape.test.js`, `recommendationService.test.js` |
| Heuristic scoring, recency decay, taste profile | `scoring.js`, `tasteProfile.js` | Automated: `scoring.test.js`, `tasteProfile.test.js` |
| Candidates exclude watched / not-interested | `candidates.js` | Automated: `candidates.test.js` |
| Groq re-rank, ids validated, drop on too many invalid | `aiRanker.js` | Automated: `aiRanker.test.js` |
| Breaker, 429 Retry-After cap, no SDK retries | `aiRanker.js`, `config/groq.js` | Automated: `aiRanker.test.js`, `groqConfig.test.js` |
| Works with no Groq key | `getGroq()` null path | Automated + log check 9 |
| Snapshot cache: TTL, LRU, in-flight sharing, invalidation | `snapshotCache.js`, `invalidation.js` | Automated: `snapshotCache.test.js`, `recommendationGuards.test.js` |
| Paging with snapshotId, reset on expiry | `getPage` | Automated: `recommendation.controller.test.js`, `responseShape.test.js`. Manual: log check 4 |
| Similar titles | service `getSimilar` | Automated: `similarity.test.js` |
| Search AI + text fallback | service `search` | Automated: `search.controller.test.js`. Manual: log check 8 |
| Feedback set / clear / list, idempotent | `feedback.controller.js`, feedback service | Automated: `feedbackController.test.js`, `feedbackService.test.js` |
| Kids safety (all layers) | candidates, AI output, hydration, feedback | Automated: `kidsSafety.test.js`. Manual: log check 6 |
| Profile ownership on every route | `withOwnedProfile` | Automated: `recommendation.routes.test.js`. Manual: log check 2 |
| Rate limits, validation errors | `recommendationLimiter`, zod schemas | Automated + log check 3 |
| Config defaults and bounds | `config/recommendation.js` | Automated: `recConfig.test.js` |
| Temporary aliases removed | `recommendation.controller.js` | Automated: `responseShape.test.js`, `recommendation.controller.test.js` |
| Frontend: profile switch never shows old rows, stale responses ignored | `useRecommendationHome.ts` | Harness (not in repo). Manual: browser check 2 |
| Optimistic feedback, rollback, Undo, in-flight guard | `useFeedback.ts`, `FeedbackMenu.tsx` | Harness. Manual: browser checks 3-4 |
| Load more, dedupe, reset replaces rows | `useRecommendationHome.ts` | Harness. Manual: browser check 6 |
| Error / retry / empty / skeleton states | `MovieRow.tsx`, `browse/page.tsx` | Manual: browser checks 7-8 |
| Search hardening | `search/page.tsx` | Manual: browser check 9 |
| Keyboard menu, phone-width modal | `FeedbackMenu.tsx`, `MovieDetailModal.tsx` | Manual only: browser checks 10-11 |
| Continue Watching unchanged | `browse/page.tsx` | Manual: browser check 12 |
| TypeScript | all frontend | `npx next typegen && npx tsc --noEmit` clean |
| NOT verified by me | real MongoDB, real Groq, real browser, `next build` (sandbox cannot fetch Google Fonts) | You run the log |
