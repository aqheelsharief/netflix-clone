# Task 2 manual test log

Fill in the output under each check. Set variables first:
```
API=http://localhost:5000/api
TOKEN=<login JWT>            # from the login response
PROFILE=<your profile id>    # main profile
KIDS=<kids profile id>
OTHER=<a profile id of ANOTHER user>
MOVIE=<published movie id with a real file>
MOVIE18=<published movie with maturityRating 18+>
H="Authorization: Bearer $TOKEN"
```

## 1. Mint
```
curl -s -X POST $API/stream/token -H "$H" -H 'Content-Type: application/json' -d "{\"profileId\":\"$PROFILE\",\"contentId\":\"$MOVIE\"}"   # 200 + url
curl -s -X POST $API/stream/token -H "$H" -H 'Content-Type: application/json' -d "{\"profileId\":\"$OTHER\",\"contentId\":\"$MOVIE\"}"     # 404
curl -s -X POST $API/stream/token -H "$H" -H 'Content-Type: application/json' -d "{\"profileId\":\"$KIDS\",\"contentId\":\"$MOVIE18\"}"    # 403 CONTENT_RESTRICTED
curl -s -X POST $API/stream/token -H "$H" -H 'Content-Type: application/json' -d "{\"profileId\":\"$PROFILE\",\"contentId\":\"nope\"}"     # 400
curl -s -X POST $API/stream/token -H 'Content-Type: application/json' -d "{\"profileId\":\"$PROFILE\",\"contentId\":\"$MOVIE\"}"          # 401
```
Output:

## 2. Range (URL = the `url` from check 1, prefixed with http://localhost:5000)
```
curl -i -H "Range: bytes=0-99" "$URL" -o /dev/null            # 206, Content-Range: bytes 0-99/<size>
curl -i -H "Range: bytes=999999999999-" "$URL" -o /dev/null   # 416
curl -i "$URL" -o /dev/null                                    # 200
curl -I "$URL"                                                 # headers only
```
Output:

## 3. Token abuse
```
curl -i "${URL%?}X"    # one character changed: 401
# set STREAM_TOKEN_TTL_SEC=5, mint, wait 6 s, request: 401 STREAM_TOKEN_EXPIRED
curl -i http://localhost:5000/uploads/videos/<file>.mp4        # 404
curl -i -X POST $API/movies/$MOVIE/views                       # 404
```
Output:

## 4. Progress
```
NOW=$(($(date +%s)*1000))
put() { curl -s -X PUT $API/progress -H "$H" -H 'Content-Type: application/json' -d "{\"profileId\":\"$PROFILE\",\"contentId\":\"$MOVIE\",\"positionSec\":$1,\"durationSec\":600,\"clientTs\":$2}"; }
put 120 $NOW                  # saved, percent 20, completed false
put 100 $((NOW-60000))        # stale:true, stored position still 120
put 560 $((NOW+1000))         # completed true; row gone from continue-watching
put 30  $((NOW+2000))         # completed false; row is back
```
Output:

## 5. Bad input (each: 400 VALIDATION_ERROR)
Positions -5, "abc", null; duration 0. Then position 5 for a title with no row: `saved:false`.
Output:

## 6. Profile isolation
Save progress on `$PROFILE`, then `GET /continue-watching?profileId=$KIDS` must not contain it. `GET /progress/$MOVIE?profileId=$OTHER` must be 404.
Output:

## 7. Continue Watching
Order follows lastPlayedAt; an unpublished or deleted movie is absent; `CONTINUE_WATCHING_LIMIT` respected.
Output:

## 8. Views
`POST /views` twice within 30 minutes: `counted:true` then `counted:false`; `views` on the movie went up by exactly 1.
Output:

## Browser checks
1. Drag the seek bar: Network tab shows 206 + Content-Range on the stream URL every time.
2. Play 40 s, reload: resumes within ~15 s of where you were, toast shows; Start over goes to 0 and saves.
3. Same account and profile in a private window: Continue Watching shows the same progress; opening it resumes there.
4. Pause at 5:00 in browser 1, play to 8:00 in browser 2, refocus browser 1: row shows 8:00; browser 1's player is not moved.
5. DevTools Offline for 30 s while playing: banner shows; back online, latest position is sent within seconds.
6. `STREAM_TOKEN_TTL_SEC=60`: playback continues or recovers at the same position; after 3 failures the error panel with Try again shows.
7. Spam the seek bar, seek past the end, close the tab mid-play: no console errors, last position in Mongo.
8. Kids profile: its own row; typing a 13+ movie's watch URL shows "Not available on this profile".
9. Watch 3 movies: My List unchanged.
10. Regression: register, profile select, browse, search, watch, logout.
