/*
| GET /api/billing/streams: "who is watching on my plan right now".
| Shows the profile name, device label, title and last-seen time ONLY. Never another session's id, IP or location.
| `isThisDevice` is the one thing derived from a session id, and it is a boolean.
*/
export const createStreamsOverview = ({ listLeases, findSessions, findProfiles, findTitles, getEntitlement, now = () => new Date() }) =>
  async ({ userId, sessionId, isAdmin = false }) => {
    const at = now();
    const leases = await listLeases(userId, at);
    const ents = isAdmin ? { maxStreams: null } : await getEntitlement({ userId, now: at });

    const byType = (type) => leases.filter((l) => l.contentType === type).map((l) => String(l.contentId));
    const [sessions, profiles, movies, episodes] = await Promise.all([
      findSessions(userId, leases.map((l) => l.sessionId)),
      findProfiles(userId, leases.map((l) => String(l.profileId))),
      findTitles("movie", byType("movie")),
      findTitles("episode", byType("episode")),
    ]);
    const device = new Map(sessions.map((s) => [s.sid, s.deviceLabel]));
    const profile = new Map(profiles.map((p) => [String(p._id), p.name]));
    const title = new Map([...movies.map((m) => [`movie:${m._id}`, m.title]), ...episodes.map((e) => [`episode:${e._id}`, e.title])]);

    const streams = [...leases]
      .sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime())
      .map((l) => ({
        profileName: profile.get(String(l.profileId)) ?? "Unknown profile",
        deviceLabel: device.get(l.sessionId) ?? "Unknown device",
        contentTitle: title.get(`${l.contentType}:${l.contentId}`) ?? "Unknown title",
        lastSeenAt: l.lastSeenAt ?? null,
        isThisDevice: l.sessionId === sessionId,
      }));
    return { maxStreams: ents?.maxStreams ?? null, streams };
  };
