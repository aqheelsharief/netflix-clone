import HttpError from "../utils/HttpError.js";

// validate(zodSchema) -> replaces req.body with the parsed (trimmed/coerced/stripped) data,
// or answers 400 VALIDATION_ERROR with a per-field map: { fields: { newPassword: "..." } }.
//
// validate(schema, "query" | "params") (Task 1) checks that part of the request instead. In Express 5
// req.query is a read-only getter, so the parsed data goes to req.validated[source] and controllers
// read it from there. The body is also copied to req.validated.body.
const validate = (schema, source = "body") => (req, res, next) => {
  const result = schema.safeParse(req[source] ?? {});
  if (!result.success) {
    const fields = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join(".") || "_";
      if (!fields[key]) fields[key] = issue.message;
    }
    const first = Object.values(fields)[0];
    throw new HttpError(400, first || "Invalid request", "VALIDATION_ERROR", { fields });
  }
  req.validated = { ...req.validated, [source]: result.data };
  if (source === "body") req.body = result.data; // old behavior, other routes rely on it
  next();
};

export default validate;
