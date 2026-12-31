import mongoose from "mongoose";
import { AUDIT_ACTIONS } from "../config/constants.js";

/*
| One row per admin action. APPEND-ONLY: only services/auditService.js creates rows, and the hooks below
| refuse updates and deletes. That guards against code mistakes, not against someone with database access.
*/
const auditLogSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    actorEmail: { type: String, default: "" }, // snapshots: roles and emails change, history must not
    actorRole: { type: String, required: true },
    action: { type: String, required: true, enum: AUDIT_ACTIONS },
    targetType: { type: String, default: "" },
    targetId: { type: String, default: "" },
    targetLabel: { type: String, default: "", maxlength: 200 },
    summary: { type: String, default: "", maxlength: 300 },
    meta: { type: mongoose.Schema.Types.Mixed, default: null }, // sanitised by utils/redact.js
    result: { type: String, enum: ["success", "failure", "partial"], default: "success" },
    ipMasked: { type: String, default: "Unknown" },
    userAgent: { type: String, default: "", maxlength: 200 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });

const refuse = () => {
  throw new Error("AuditLog is append-only");
};
for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "findOneAndReplace", "findOneAndDelete", "deleteOne", "deleteMany", "replaceOne"]) {
  auditLogSchema.pre(op, { query: true, document: false }, refuse);
}
auditLogSchema.pre(["updateOne", "deleteOne"], { document: true, query: false }, refuse);
auditLogSchema.pre("save", function () {
  if (!this.isNew) refuse();
});

export default mongoose.model("AuditLog", auditLogSchema);
