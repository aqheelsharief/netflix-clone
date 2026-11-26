# Task 1 manual test log

Fill in the result under each check.
```
API=http://localhost:5000/api
TOKEN=<login JWT>
ADULT=<adult profile id>
KIDS=<kids profile id>
OTHER=<profile id of ANOTHER user>
ADULT_MOVIE=<published 18+ movie id>
KIDS_MOVIE=<published kids-safe movie id>
H="Authorization: Bearer $TOKEN"
```
Setup: `npm run seed:rec` (prints a demo login once), start backend and frontend.

## Backend (curl)
1. Home: `curl -s "$API/recommendations/home?profileId=$ADULT" -H "$H"` → 200, `snapshotId`, `rows`, `source`. Result: 
2. Foreign profile: same with `$OTHER` → 404. Result: 
3. Bad input: `...home?profileId=nope` → 400 `VALIDATION_ERROR`. Hammer >60/min → 429 `RATE_LIMITED`. Result: 
4. Paging: take `snapshotId` + `nextPage` from 1, call `/recommendations?profileId=$ADULT&snapshotId=<id>&page=<n>` → `{items, hasMore}`; no `movies` field. Restart backend, repeat → `reset:true`. Result: 
5. Similar: `/recommendations/similar/$KIDS_MOVIE?profileId=$ADULT` → `{seedId, items}`. Result: 
6. Kids: `home?profileId=$KIDS` contains no 18+ title; `POST /feedback` for `$ADULT_MOVIE` on `$KIDS` → 403 `CONTENT_RESTRICTED`. Result: 
7. Feedback: POST `not_interested` for `$KIDS_MOVIE` → 200; it disappears from home; `DELETE /feedback/$KIDS_MOVIE?profileId=$ADULT&clear=sentiment` brings it back after the next fetch. Result: 
8. Search: `/recommendations/search?profileId=$ADULT&q=dark` → `{query, source, items}`. Result: 
9. No key: with `GROQ_API_KEY` empty, home → `source` is `heuristic` or `cold_start`, no error. With the real key: `source:"ai"` and the log line shows `source=ai`. Bad key → still 200 via fallback. Result: 

## Browser (Aqheel)
1. Adult profile: rec rows appear above the catalog; Continue Watching first and unchanged. 
2. Switch Adult ↔ Kids fast: no Adult title ever flashes on Kids.
3. Thumbs menu → Not interested: card vanishes, toast with Undo; Undo restores it; reload keeps the choice.
4. Already watched and More like this: toast text correct; marks persist after reload.
5. Open a title: More Like This strip loads, error/empty hides the strip.
6. Load more appends without duplicates; after 10 minutes it replaces rows and shows "Recommendations refreshed".
7. Stop backend, reload: error row with Retry; start backend, Retry works.
8. Empty `GROQ_API_KEY`: page still fills; new profile shows "Popular right now…".
9. Search: typing debounces, spinner/skeleton, Kids profile never shows 18+ titles, backend stopped → error + Retry.
10. Keyboard: Tab to thumbs, Enter opens menu, arrows/Home/End move, Escape closes and returns focus.
11. Phone width (~390 px): modal scrolls, three labelled feedback buttons reachable.
12. Continue Watching: still resumes and hides completed titles.
