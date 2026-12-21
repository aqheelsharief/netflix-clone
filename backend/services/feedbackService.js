import Feedback from "../models/Feedback.js";
import HttpError from "../utils/HttpError.js";

export const FEEDBACK_TYPES = Object.freeze(["not_interested", "more_like_this", "already_watched"]);

/*
| Storage adapter. The rules below talk to this tiny interface, so they can be unit-tested with an
| in-memory store (no MongoDB). Same pattern as Task 2's saveProgress.
*/
export const mongoFeedbackStore = {
  find: (key) => Feedback.findOne(key).lean(),
  upsert: (key, fields, { user }) =>
    Feedback.findOneAndUpdate(
      key,
      { $set: fields, $setOnInsert: { user } },
      { upsert: true, new: true, lean: true },
    ),
  delete: (key) => Feedback.deleteOne(key),
  list: ({ profile, contentType, limit }) =>
    Feedback.find(contentType ? { profile, contentType } : { profile }).sort({ updatedAt: -1 }).limit(limit).lean(),
};

const isDuplicateKey = (error) => error?.code === 11000;

// What callers see for one title. A missing row = nothing set.
const stateOf = (contentId, row) => ({
  contentId: String(contentId),
  sentiment: row?.sentiment ?? null,
  watched: Boolean(row?.watched),
});

// Write the new fields, or delete the row when nothing is left. Retries once when two taps
// (double click, two tabs) race on the unique index (error 11000).
const save = async (store, key, fields, user) => {
  const merged = { ...fields };
  const empty = !merged.sentiment && !merged.watched;
  if (empty) {
    await store.delete(key);
    return null;
  }
  try {
    return await store.upsert(key, merged, { user });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    return store.upsert(key, merged, { user });
  }
};

// Current fields of a row as a plain object (defaults when there is no row yet).
const currentFields = (row) => ({
  sentiment: row?.sentiment ?? null,
  sentimentAt: row?.sentimentAt ?? null,
  watched: Boolean(row?.watched),
  watchedAt: row?.watchedAt ?? null,
});

/*
| setFeedback: not_interested / more_like_this replace each other; already_watched is independent.
| Repeating the same call changes nothing (the timestamp is NOT bumped).
*/
export const setFeedback = async (
  store,
  { user, profile, contentType = "movie", contentId, type },
  { now = new Date() } = {},
) => {
  if (!FEEDBACK_TYPES.includes(type)) {
    throw new HttpError(400, "Unknown feedback type", "VALIDATION_ERROR");
  }
  const key = { profile, contentType, contentId };
  const row = await store.find(key);
  const fields = currentFields(row);

  if (type === "already_watched") {
    if (fields.watched) return stateOf(contentId, row);
    fields.watched = true;
    fields.watchedAt = now;
  } else {
    if (fields.sentiment === type) return stateOf(contentId, row);
    fields.sentiment = type;
    fields.sentimentAt = now;
  }
  return stateOf(contentId, await save(store, key, fields, user));
};

/*
| clearFeedback `type`:
|   "not_interested" | "more_like_this"  clears the sentiment only if it equals that type, else no-op
|   "sentiment"                          clears any sentiment
|   "already_watched"                    clears the watched flag
|   undefined                            clears everything for the title
*/
export const clearFeedback = async (store, { user, profile, contentType = "movie", contentId, type }) => {
  if (type !== undefined && type !== "sentiment" && !FEEDBACK_TYPES.includes(type)) {
    throw new HttpError(400, "Unknown feedback type", "VALIDATION_ERROR");
  }
  const key = { profile, contentType, contentId };
  const row = await store.find(key);
  if (!row) return stateOf(contentId, null);

  const fields = currentFields(row);
  const clearSentiment = () => {
    fields.sentiment = null;
    fields.sentimentAt = null;
  };
  const clearWatched = () => {
    fields.watched = false;
    fields.watchedAt = null;
  };

  if (type === undefined) {
    clearSentiment();
    clearWatched();
  } else if (type === "already_watched") {
    clearWatched();
  } else if (type === "sentiment") {
    clearSentiment();
  } else if (fields.sentiment === type) {
    clearSentiment();
  } else {
    return stateOf(contentId, row); // different sentiment stored: nothing to do
  }
  return stateOf(contentId, await save(store, key, fields, user ?? row.user));
};

export const listFeedback = async (store, { profile, contentType = "movie", limit = 500 }) => {
  const rows = await store.list({ profile, contentType, limit });
  return rows.map((row) => ({
    contentId: String(row.contentId),
    contentType: row.contentType ?? "movie",
    sentiment: row.sentiment ?? null,
    watched: Boolean(row.watched),
    sentimentAt: row.sentimentAt ?? null,
    watchedAt: row.watchedAt ?? null,
  }));
};
