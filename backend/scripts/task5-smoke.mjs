// End-to-end smoke test for Task 5 against a RUNNING server (works the same on Windows, macOS, Linux: plain Node, no curl/jq).
//
//   set API_URL=http://localhost:5000            (default)
//   set ADMIN_EMAIL=...   set ADMIN_PASSWORD=...
//   set USER_EMAIL=...    set USER_PASSWORD=...  (a normal account; it gets 3 smoke profiles if it has room)
//   set VIDEO_FILE=C:\path\small.mp4             (any small real mp4/webm)
//   set UPLOAD_DIR=uploads\videos                (default; used to prove no orphan file is left)
//   node scripts/task5-smoke.mjs
//
// Prints PASS / FAIL per step and exits 1 on any failure. It creates one series and deletes it again at the end.
import fs from "node:fs";
import path from "node:path";

const API = (process.env.API_URL ?? "http://localhost:5000").replace(/\/$/, "");
const UPLOAD_DIR = process.env.UPLOAD_DIR ?? path.join("uploads", "videos");
const need = (name) => {
  if (!process.env[name]) { console.error(`Set ${name} first.`); process.exit(2); }
  return process.env[name];
};
const ADMIN = { email: need("ADMIN_EMAIL"), password: need("ADMIN_PASSWORD") };
const USER = { email: need("USER_EMAIL"), password: need("USER_PASSWORD") };
const VIDEO = need("VIDEO_FILE");
const videoBytes = fs.readFileSync(VIDEO);
const videoMime = VIDEO.endsWith(".webm") ? "video/webm" : "video/mp4";

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${detail}`}`);
  if (!ok) failed += 1;
};
const files = () => (fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).filter((f) => f.startsWith("video-")).length : -1);
const settle = () => new Promise((r) => setTimeout(r, 400)); // the cleanup hook runs when the response finishes

const call = async (method, url, { token, json, form, headers = {} } = {}) => {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) { h["content-type"] = "application/json"; body = JSON.stringify(json); }
  if (form) body = form;
  const res = await fetch(API + url, { method, headers: h, body });
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  return { status: res.status, data, res };
};
const login = async ({ email, password }) => {
  const r = await call("POST", "/api/auth/login", { json: { email, password } });
  if (!r.data?.token) throw new Error(`login failed for ${email}: ${r.status} ${r.data?.message ?? ""}`);
  return r.data.token;
};
const episodeForm = (n, { withVideo = true, title = `Episode ${n}` } = {}) => {
  const f = new FormData();
  f.append("episodeNumber", String(n));
  f.append("title", title);
  f.append("durationSec", "600");
  f.append("thumbnail", "https://example.com/thumb.jpg");
  if (withVideo) f.append("video", new Blob([videoBytes], { type: videoMime }), path.basename(VIDEO));
  return f;
};
const profileByName = async (token, name, extra) => {
  const list = await call("GET", "/api/profiles", { token });
  const found = (list.data?.profiles ?? []).find((p) => p.name === name);
  if (found) return found;
  const made = await call("POST", "/api/profiles", { token, json: { name, ...extra } });
  if (!made.data?.profile) throw new Error(`could not create profile ${name}: ${made.data?.message}`);
  return made.data.profile;
};

const main = async () => {
  const admin = await login(ADMIN);
  const user = await login(USER);
  const adult = await profileByName(user, "smoke-adult", { maturityLevel: "All" });
  const adult2 = await profileByName(user, "smoke-adult2", { maturityLevel: "All" });
  const kids = await profileByName(user, "smoke-kids", { isKids: true });
  const stamp = Date.now();

  // 1. guards
  check("1. no token on an admin route -> 401", (await call("GET", "/api/series/admin/list")).status === 401);
  check("1. normal user on an admin route -> 403", (await call("GET", "/api/series/admin/list", { token: user })).status === 403);

  // 2. build the content
  const s = await call("POST", "/api/series", { token: admin, json: { title: `Smoke ${stamp}`, description: "smoke", poster: "https://example.com/p.jpg", backdrop: "https://example.com/b.jpg", releaseYear: 2024, maturityRating: "16+", genres: ["Drama"] } });
  check("2. create series -> 201", s.status === 201, JSON.stringify(s.data));
  const seriesId = s.data?.series?.id;
  const se = await call("POST", `/api/series/${seriesId}/seasons`, { token: admin, json: { seasonNumber: 1 } });
  check("2. create season -> 201", se.status === 201, JSON.stringify(se.data));
  const seasonId = se.data?.season?.id;
  const before = files();
  const e1 = await call("POST", `/api/seasons/${seasonId}/episodes`, { token: admin, form: episodeForm(1) });
  check("2. create episode 1 with video -> 201", e1.status === 201, JSON.stringify(e1.data));
  const e2 = await call("POST", `/api/seasons/${seasonId}/episodes`, { token: admin, form: episodeForm(2) });
  check("2. create episode 2 with video -> 201", e2.status === 201, JSON.stringify(e2.data));
  const ep1 = e1.data?.episode?.id;
  const ep2 = e2.data?.episode?.id;
  check("2. two files on disk", files() === before + 2, `${before} -> ${files()}`);

  // 3. duplicate number
  const dup = await call("POST", `/api/seasons/${seasonId}/episodes`, { token: admin, form: episodeForm(1) });
  await settle();
  check("3. duplicate episode number -> 409 CONFLICT", dup.status === 409 && dup.data?.code === "CONFLICT", JSON.stringify(dup.data));
  check("3. duplicate left no file", files() === before + 2, `${before + 2} -> ${files()}`);

  // 4. invalid body with a real file
  const bad = await call("POST", `/api/seasons/${seasonId}/episodes`, { token: admin, form: episodeForm(9, { title: "" }) });
  await settle();
  check("4. invalid body -> 400", bad.status === 400, JSON.stringify(bad.data));
  check("4. invalid body left no file", files() === before + 2, `${before + 2} -> ${files()}`);

  // 5. publish order
  const early = await call("PATCH", `/api/series/${seriesId}/publish`, { token: admin, json: { isPublished: true } });
  check("5. publish series first -> 409 PUBLISH_BLOCKED", early.status === 409 && early.data?.code === "PUBLISH_BLOCKED", JSON.stringify(early.data));
  for (const id of [ep1, ep2]) await call("PATCH", `/api/episodes/${id}/publish`, { token: admin, json: { isPublished: true } });
  const pubSeason = await call("PATCH", `/api/seasons/${seasonId}/publish`, { token: admin, json: { isPublished: true } });
  const pubSeries = await call("PATCH", `/api/series/${seriesId}/publish`, { token: admin, json: { isPublished: true } });
  check("5. publish episodes, season, series -> 200", pubSeason.status === 200 && pubSeries.status === 200, `${pubSeason.status}/${pubSeries.status}`);

  // 6. viewer
  const list = await call("GET", `/api/series?profileId=${adult._id}&limit=50`, { token: user });
  check("6. adult sees the series in the list", list.data?.items?.some((i) => i.id === seriesId), JSON.stringify(list.data).slice(0, 200));
  const detail = await call("GET", `/api/series/${seriesId}?profileId=${adult._id}`, { token: user });
  check("6. series detail -> 200 with 1 season", detail.status === 200 && detail.data?.series?.seasons?.length === 1, JSON.stringify(detail.data).slice(0, 200));
  check("6. no video path in the viewer response", !JSON.stringify(detail.data).includes("/uploads/"));

  // 7. maturity
  const kidsDetail = await call("GET", `/api/series/${seriesId}?profileId=${kids._id}`, { token: user });
  check("7. Kids profile on a 16+ series -> 403 CONTENT_RESTRICTED", kidsDetail.status === 403 && kidsDetail.data?.code === "CONTENT_RESTRICTED", JSON.stringify(kidsDetail.data));
  const kidsList = await call("GET", `/api/series?profileId=${kids._id}&limit=50`, { token: user });
  check("7. Kids list omits it", !kidsList.data?.items?.some((i) => i.id === seriesId));

  // 8. stream token
  const tok = await call("POST", "/api/stream/token", { token: user, json: { profileId: adult._id, contentType: "episode", contentId: ep1 } });
  check("8. stream token for the episode -> 200", tok.status === 200 && tok.data?.url, JSON.stringify(tok.data));
  if (tok.data?.url) {
    const play = await fetch(API + tok.data.url, { headers: { range: "bytes=0-1" } });
    check("8. the token plays that episode (200/206)", play.status === 200 || play.status === 206, String(play.status));
    await play.arrayBuffer();
    const other = await fetch(API + tok.data.url.replace(ep1, ep2));
    check("8. the same token does NOT play another episode", other.status >= 400, String(other.status));
    await other.arrayBuffer();
  }
  const kidsTok = await call("POST", "/api/stream/token", { token: user, json: { profileId: kids._id, contentType: "episode", contentId: ep1 } });
  check("8. Kids profile cannot get a token -> 403", kidsTok.status === 403, String(kidsTok.status));

  // 9. progress + Continue Watching
  const put = await call("PUT", "/api/progress", { token: user, json: { profileId: adult._id, contentType: "episode", contentId: ep1, positionSec: 120, durationSec: 600 } });
  check("9. save progress at 120 s -> 200", put.status === 200 && put.data?.saved === true, JSON.stringify(put.data));
  const cw = await call("GET", `/api/continue-watching?profileId=${adult._id}`, { token: user });
  const card = cw.data?.items?.find((i) => i.kind === "series" && i.id === seriesId);
  check("9. Continue Watching shows the series at episode 1, 120 s", card?.resume?.episodeId === ep1 && Math.round(card.resume.positionSec) === 120, JSON.stringify(card));
  const cw2 = await call("GET", `/api/continue-watching?profileId=${adult2._id}`, { token: user });
  check("9. a second profile sees nothing", !cw2.data?.items?.some((i) => i.id === seriesId));

  // 10. complete episode 1
  await call("PUT", "/api/progress", { token: user, json: { profileId: adult._id, contentType: "episode", contentId: ep1, positionSec: 570, durationSec: 600 } });
  const cw3 = await call("GET", `/api/continue-watching?profileId=${adult._id}`, { token: user });
  const next = cw3.data?.items?.find((i) => i.kind === "series" && i.id === seriesId);
  check("10. after finishing episode 1 the card points at episode 2 from 0", next?.resume?.episodeId === ep2 && next.resume.positionSec === 0, JSON.stringify(next));

  // 11. watchlist
  const add = await call("POST", `/api/watchlist/${seriesId}`, { token: user, json: { profileId: adult._id, kind: "series" } });
  check("11. add series to My List -> 201", add.status === 201, JSON.stringify(add.data));
  const again = await call("POST", `/api/watchlist/${seriesId}`, { token: user, json: { profileId: adult._id, kind: "series" } });
  check("11. adding twice -> 409", again.status === 409);
  const wl = await call("GET", `/api/watchlist?profileId=${adult._id}&kind=series`, { token: user });
  check("11. My List shows it", wl.data?.items?.some((i) => i.id === seriesId));
  await call("PATCH", `/api/series/${seriesId}/publish`, { token: admin, json: { isPublished: false } });
  const wlHidden = await call("GET", `/api/watchlist?profileId=${adult._id}&kind=series`, { token: user });
  check("11. unpublished series disappears from My List", !wlHidden.data?.items?.some((i) => i.id === seriesId));
  await call("PATCH", `/api/series/${seriesId}/publish`, { token: admin, json: { isPublished: true } });
  const wlBack = await call("GET", `/api/watchlist?profileId=${adult._id}&kind=series`, { token: user });
  check("11. and returns when re-published", wlBack.data?.items?.some((i) => i.id === seriesId));
  const rm = await call("DELETE", `/api/watchlist/${seriesId}?profileId=${adult._id}&kind=series`, { token: user });
  check("11. remove from My List -> 200", rm.status === 200);

  // 12. delete
  const noCascade = await call("DELETE", `/api/series/${seriesId}`, { token: admin });
  check("12. delete without cascade -> 409 HAS_CHILDREN", noCascade.status === 409 && noCascade.data?.code === "HAS_CHILDREN", JSON.stringify(noCascade.data));
  const cascade = await call("DELETE", `/api/series/${seriesId}?cascade=true`, { token: admin });
  await settle();
  check("12. delete with cascade=true -> 200", cascade.status === 200, JSON.stringify(cascade.data));
  check("12. files are gone", files() === before, `${before} -> ${files()}`);
  check("12. series is gone", (await call("GET", `/api/series/admin/${seriesId}`, { token: admin })).status === 404);
  const gone = await call("GET", `/api/progress/${ep1}?profileId=${adult._id}&contentType=episode`, { token: user });
  check("12. progress is gone", gone.data?.progress === null, JSON.stringify(gone.data));

  console.log(failed ? `\n${failed} step(s) FAILED` : "\nall steps passed. Now run: npm run sweep:videos  (expect 0 orphan files)");
  process.exitCode = failed ? 1 : 0;
};

main().catch((error) => { console.error(error.message); process.exit(1); });
