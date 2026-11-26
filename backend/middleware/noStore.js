// Responses of the recommendation and feedback routes are per profile. A Kids list served from a
// browser or proxy cache to another profile would be a safety bug, so: no caching, no ETag, never 304.
// (Real caching lives only in the server snapshot cache.)
const noStore = (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  res.set("Vary", "Authorization");

  // Express adds a weak ETag in res.send() and answers 304 when req.fresh is true.
  // Force "not fresh" and strip the ETag header right before the headers are written.
  Object.defineProperty(req, "fresh", { value: false, configurable: true });
  const writeHead = res.writeHead;
  res.writeHead = function (...args) {
    this.removeHeader("ETag");
    return writeHead.apply(this, args);
  };
  next();
};

export default noStore;
