import { button, detailsTable, escapeHtml, heading, layout, paragraph, textFooter } from "./layout.js";

/*
| Shared pieces for the seven billing templates (doc 4, 2.2).
|  - formatINR: the ONLY place paise become rupees in the backend.
|  - formatDate: Asia/Kolkata, "28 Nov 2026". Never a raw ISO string.
|  - need(): a missing field is a bug and throws, naming the template and the field (never "undefined" in a mail).
|  - Every billing mail ends with the Test Mode line. No card/UPI details, provider ids, signatures or gateway text.
*/
export const TEST_MODE_LINE = "Test Mode: no real money was charged.";

export const formatINR = (paise) => {
  if (!Number.isFinite(Number(paise))) throw new Error(`formatINR needs a number of paise, got ${String(paise)}`);
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(paise) / 100);
};

export const formatDate = (value) => {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error(`formatDate needs a date, got ${String(value)}`);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }).format(d);
};

export const firstName = (name) => String(name || "there").trim().split(/\s+/)[0] || "there";

export const need = (template, data, fields) => {
  for (const f of fields) {
    const v = data?.[f];
    if (v === undefined || v === null || v === "") throw new Error(`${template}: missing required field "${f}"`);
  }
};

/*
| One layout for all seven: greeting + paragraphs + a small details table + one button + the Test Mode line.
|   paragraphs: plain strings (escaped here); rows: [label, value] pairs; cta: { label, url }
*/
export const billingMail = ({ subject, preheader, title, name, paragraphs, rows = [], cta }) => {
  const hi = `Hi ${firstName(name)},`;
  const html = layout({
    preheader,
    body: [
      heading(title),
      paragraph(escapeHtml(hi)),
      ...paragraphs.map((p) => paragraph(escapeHtml(p))),
      rows.length ? detailsTable(rows) : "",
      cta ? button(cta.label, cta.url) : "",
      paragraph(`<strong>${escapeHtml(TEST_MODE_LINE)}</strong>`),
    ].join(""),
    footerNote: escapeHtml(TEST_MODE_LINE),
  });
  const text = [
    title,
    "",
    hi,
    "",
    ...paragraphs.flatMap((p) => [p, ""]),
    ...rows.map(([k, v]) => `  ${k}: ${v}`),
    ...(rows.length ? [""] : []),
    ...(cta ? [`${cta.label}: ${cta.url}`, ""] : []),
    TEST_MODE_LINE,
    textFooter(),
  ].join("\n");
  return { subject, html, text };
};
