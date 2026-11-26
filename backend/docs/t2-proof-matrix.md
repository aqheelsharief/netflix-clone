# Task 2 proof matrix

"Evidence" is what to attach. Automated = already in `npm test`. Manual = run `docs/t2-test-log.md` and paste output or screenshots.

| Requirement | Implemented in | Evidence |
|---|---|---|
| Range streaming: 206, Content-Range, Accept-Ranges | `utils/rangeParser.js`, `utils/streamFile.js` | Automated: `rangeParser.test.js`, `streamFile.http.test.js`. Manual: Network tab 206 on seek |
| 416 for bad ranges, 200 without Range, HEAD | same | Automated: table rows 9-19 |
| Never reads the whole file; handles aborts | `streamFile.js` (`pipeline`, handle opened before headers) | Automated: 100 aborted requests, open-fd count |
| Path safety | `config/paths.js`, `utils/videoFile.js` | Automated: `videoPaths.test.js` |
| Authorized streaming (video tag cannot send headers) | `utils/streamToken.js`, `stream.controller.js` | Automated: `streamToken.test.js`. Manual: 401 with one changed character |
| Ownership, maturity and plan checks before streaming | `stream.controller.js`, `utils/maturity.js`, `entitlementService.js` | Automated: `maturity.test.js`. Manual: log checks 1-2 |
| Per-profile progress with unique key | `models/PlaybackProgress.js` | Manual: Mongo index screenshot |
| Upsert, latest write wins | `services/progressService.js` | Automated: `progressSave.test.js`. Manual: log check 4 |
| Server-computed percent/completed, configurable threshold | `utils/progressMath.js`, `PROGRESS_COMPLETE_PERCENT` | Automated: `progressMath.test.js`. Manual: set env to 50 and repeat |
| Profile ownership validated on every route | `services/profileAccess.js` | Manual: log checks 1 and 6 |
| Bad positions rejected or clamped | `utils/progressMath.js` | Automated + log check 5 |
| Resume on reload and on another device | `hooks/usePlayback.ts` | Manual: browser checks 2-3 |
| Autosave, pause, seek, exit; debounce and dedupe | `hooks/useProgressSaver.ts`, `VideoPlayer.tsx` | Manual: Network tab cadence screenshot |
| Offline queue, retry, banner | `useProgressSaver.ts`, `OfflineBanner.tsx` | Manual: browser check 5 |
| Expired-token refresh keeps position | `usePlayback.refresh`, `VideoPlayer.tsx` | Manual: browser check 6 |
| Continue Watching: order, hide completed, progress bar, per profile | `/api/continue-watching`, `MovieRow`, `MovieCard` | Manual: screenshots |
| Cross-device sync and documented conflict rule | latest-wins, refetch on focus | Manual: browser check 4; README decisions |
| Old behaviours removed (auto-add, public views, public uploads) | see CHANGELOG | Manual: log checks 9, My List screenshot |
| ViewEvent for analytics | `models/ViewEvent.js`, `view.controller.js` | Manual: log check 8 |
| sendBeacon deviation stated | README "Decisions" | README |
