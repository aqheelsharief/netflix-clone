import HttpError from "../utils/HttpError.js";

// Usage: router.get("/:seriesId/seasons/:seasonNumber/episodes", validateIntParam("seasonNumber", { min: 1, max: 99 }), ...)
// Same idea as validateObjectId: garbage gets a 400 (never a 500) and the PARSED integer replaces the string
// in req.params, so controllers can use it directly.
export const validateIntParam =
  (name, { min, max }) =>
  (req, res, next) => {
    const raw = String(req.params[name] ?? "");
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < min || value > max) {
      throw new HttpError(400, `Invalid ${name}`, "VALIDATION_ERROR", { fields: { [name]: `${name} must be a whole number from ${min} to ${max}` } });
    }
    req.params[name] = value;
    next();
  };

export default validateIntParam;
