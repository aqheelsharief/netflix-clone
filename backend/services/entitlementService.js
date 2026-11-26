// "May this user stream this title right now?"
//
// Today everybody may. Task 4 (billing) fills this in: throw
//   new HttpError(402, "...", "SUBSCRIPTION_REQUIRED")  or  new HttpError(429, "...", "STREAM_LIMIT_REACHED")
// and the stream-token endpoint will start enforcing it with no other change.
// (PlaybackProgress.lastSessionId + lastPlayedAt is the heartbeat Task 4 can count.)
export const assertCanStream = async ({ user, profile, content }) => {
  void user;
  void profile;
  void content;
};
