import { invalidation as defaultInvalidation } from "../services/recommendation/index.js";

// Any successful admin write on series / seasons / episodes can change what is recommendable.
export const createCatalogChanged = (invalidation = defaultInvalidation) => (req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.on("finish", () => {
      if (res.statusCode < 400) invalidation.onCatalogChanged();
    });
  }
  next();
};

export default createCatalogChanged();
