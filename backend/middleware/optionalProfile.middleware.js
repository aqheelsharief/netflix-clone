import defaultProtect from "./auth.middleware.js";
import defaultWithOwnedProfile from "./ownedProfile.middleware.js";

// S44: for the PUBLIC movie reads (GET /api/movies, GET /api/movies/:movieId).
//   no ?profileId=      -> nothing happens, the route behaves exactly as before (anonymous callers keep working)
//   ?profileId= present -> the caller must be logged in (protect) and own that profile (404 otherwise),
//                          and req.profile is set so the controller can apply the profile's maturity limit.
// Honest limit: a client that simply leaves profileId out still gets the unfiltered list. This protects
// the first-party UI; the real boundary for playback is the stream token, which always checks maturity.
export const createOptionalProfile = ({ protect = defaultProtect, withOwnedProfile = defaultWithOwnedProfile } = {}) =>
  async (req, res, next) => {
    if (req.query.profileId === undefined) return next();
    // protect and withOwnedProfile are normal middleware: run them one after the other and wait for each.
    await new Promise((resolve, reject) => {
      Promise.resolve(protect(req, res, (error) => (error ? reject(error) : resolve()))).catch(reject);
    });
    await new Promise((resolve, reject) => {
      Promise.resolve(withOwnedProfile(req, res, (error) => (error ? reject(error) : resolve()))).catch(reject);
    });
    next();
  };

export const optionalProfile = createOptionalProfile();
export default optionalProfile;
