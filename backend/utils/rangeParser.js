// Pure HTTP Range header parser (RFC 9110 section 14), single "bytes" range only.
//
//   parseRange(header, size) ->
//     { type: "none" }                      no usable Range header: send the whole file (200)
//     { type: "range", start, end }         one satisfiable range, already clamped, `end` inclusive (206)
//     { type: "unsatisfiable" }             valid syntax but outside the file (416)
//
// Rules (each one has a test in tests/rangeParser.test.js):
//   bytes=a-b   slice a..b, b clamped to size-1.  b < a is invalid syntax -> ignore the header.
//   bytes=a-    from a to the end.
//   bytes=-n    the last n bytes (n = 0 is unsatisfiable, n >= size means the whole file).
//   several ranges ("0-1,5-6"), another unit, junk -> ignored (full 200 response, allowed by the spec).
//   start >= size (or an empty file) -> unsatisfiable.

const NONE = Object.freeze({ type: "none" });
const UNSATISFIABLE = Object.freeze({ type: "unsatisfiable" });

export const parseRange = (header, size) => {
  if (typeof header !== "string") return NONE;

  const unit = /^bytes=(.*)$/i.exec(header.trim());
  if (!unit) return NONE;

  const spec = unit[1].trim();
  if (spec.includes(",")) return NONE; // multi-range: not supported, send everything

  const parts = /^(\d*)-(\d*)$/.exec(spec);
  if (!parts) return NONE;

  const [, startText, endText] = parts;
  if (startText === "" && endText === "") return NONE; // "bytes=-"

  // Suffix form: the last n bytes.
  if (startText === "") {
    const suffixLength = Number(endText);
    if (suffixLength === 0 || size === 0) return UNSATISFIABLE;
    return { type: "range", start: Math.max(0, size - suffixLength), end: size - 1 };
  }

  const start = Number(startText);
  const requestedEnd = endText === "" ? Infinity : Number(endText);

  if (requestedEnd < start) return NONE; // last-byte-pos < first-byte-pos: invalid, ignore
  if (start >= size) return UNSATISFIABLE;

  return { type: "range", start, end: Math.min(requestedEnd, size - 1) };
};
