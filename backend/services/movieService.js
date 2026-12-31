// Deleting a movie, shared by DELETE /api/movies/:id and the admin bulk delete.
import Movie from "../models/Movie.js";
import Watchlist from "../models/Watchlist.js";
import PlaybackProgress from "../models/PlaybackProgress.js";
import ViewEvent from "../models/ViewEvent.js";
import { deleteVideoByUrl } from "../config/paths.js";
import { invalidation } from "./recommendation/index.js";

// Remove the movie and everything pointing at it (watchlist entries, watch progress, view
// events), otherwise lists and Continue Watching rows would reference a movie that is gone.
export const removeMovie = async (movie) => {
  await Promise.all([
    Movie.deleteOne({ _id: movie._id }),
    Watchlist.deleteMany({ movie: movie._id }),
    PlaybackProgress.deleteMany({ contentType: "movie", contentId: movie._id }),
    ViewEvent.deleteMany({ contentType: "movie", contentId: movie._id }),
  ]);
  invalidation.onMovieDeleted(String(movie._id));
  await deleteVideoByUrl(movie.videoUrl);
};
