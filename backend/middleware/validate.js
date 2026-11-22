import HttpError from "../utils/HttpError.js";

// validate(zodSchema) -> replaces req.body with the parsed (trimmed/coerced/stripped) data,
// or answers 400 VALIDATION_ERROR with a per-field map: { fields: { newPassword: "..." } }.
const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    const fields = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join(".") || "_";
      if (!fields[key]) fields[key] = issue.message;
    }
    const first = Object.values(fields)[0];
    throw new HttpError(400, first || "Invalid request", "VALIDATION_ERROR", { fields });
  }
  req.body = result.data;
  next();
};

export default validate;
