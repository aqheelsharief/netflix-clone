import Movie from "../models/Movie.js";
import Series from "../models/Series.js";
import HttpError from "../utils/HttpError.js";
import { canProfileWatch } from "../utils/maturity.js";
import * as feedbackService from "../services/feedbackService.js";
import { invalidation as defaultInvalidation } from "../services/recommendation/index.js";

/*
| Thin HTTP layer for feedback. Reads only req.user, req.profile (set by withOwnedProfile) and
| req.validated (set by validate). Dependencies are injected so the tests need no MongoDB.
|
|   POST   /api/feedback?profileId=             body { contentId, contentType?, action }
|   DELETE /api/feedback/:contentId?profileId=  [&clear=sentiment|watched]
|   GET    /api/feedback?profileId=
*/
const ACTION_TO_TYPE = {
  not_interested: "not_interested",
  more_like_this: "more_like_this",
  already_watched: "already_watched",
};

export const createFeedbackController = ({
  MovieModel = Movie,
  SeriesModel = Series,
  store = feedbackService.mongoFeedbackStore,
  invalidation = defaultInvalidation,
} = {}) => {
  // Episodes take no feedback: the viewer judges the series.
  const assertSupported = (contentType) => {
    if (contentType !== "movie" && contentType !== "series") {
      throw new HttpError(400, "Feedback works on movies and series only", "UNSUPPORTED_CONTENT_TYPE");
    }
  };

  const setFeedback = async (req, res) => {
    const { contentId, contentType, action } = req.validated.body;
    const profileId = req.profile._id;

    assertSupported(contentType);

    let state;
    if (action in ACTION_TO_TYPE) {
      const Model = contentType === "series" ? SeriesModel : MovieModel;
      const movie = await Model.findById(contentId).select("isPublished maturityRating").lean();
      if (!movie || !movie.isPublished) throw new HttpError(404, "Title not found", "NOT_FOUND");
      // Kids safety layer 4: a Kids profile cannot touch (or confirm the existence of) adult titles.
      if (!canProfileWatch(req.profile, movie.maturityRating)) {
        throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
      }
      state = await feedbackService.setFeedback(store, {
        user: req.user._id,
        profile: profileId,
        contentType,
        contentId,
        type: ACTION_TO_TYPE[action],
      });
    } else {
      // clear_sentiment / clear_watched: no title lookup, so feedback on a deleted or now-restricted
      // title can always be undone.
      state = await feedbackService.clearFeedback(store, {
        user: req.user._id,
        profile: profileId,
        contentType,
        contentId,
        type: action === "clear_sentiment" ? "sentiment" : "already_watched",
      });
    }

    invalidation.onFeedbackChanged(profileId);
    res.json({ ...state, contentType });
  };

  const clearFeedback = async (req, res) => {
    const { contentId } = req.validated.params;
    const { contentType = "movie", clear } = req.validated.query;
    assertSupported(contentType);
    const state = await feedbackService.clearFeedback(store, {
      user: req.user._id,
      profile: req.profile._id,
      contentType,
      contentId,
      type: clear === "sentiment" ? "sentiment" : clear === "watched" ? "already_watched" : undefined,
    });
    invalidation.onFeedbackChanged(req.profile._id);
    res.json({ ...state, contentType });
  };

  const listFeedback = async (req, res) => {
    const items = await feedbackService.listFeedback(store, { profile: req.profile._id, contentType: null, limit: 500 });
    res.json({
      items: items.map(({ contentId, contentType, sentiment, watched }) => ({
        contentId,
        contentType,
        sentiment,
        watched,
      })),
    });
  };

  return { setFeedback, clearFeedback, listFeedback };
};

export const { setFeedback, clearFeedback, listFeedback } = createFeedbackController();
