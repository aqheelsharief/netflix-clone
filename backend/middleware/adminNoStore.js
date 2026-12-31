// Admin responses hold other people's data: no cache may keep them, errors included.
const adminNoStore = (req, res, next) => {
  res.set("Cache-Control", "no-store, max-age=0");
  res.set("Pragma", "no-cache");
  res.vary("Authorization");
  next();
};

export default adminNoStore;
