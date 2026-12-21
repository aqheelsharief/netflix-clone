import mongoose from "mongoose";

// Atomic counters. Receipt numbers use the key `receipt-<year>`:
//   Counter.findOneAndUpdate({ _id: "receipt-2026" }, { $inc: { seq: 1 } }, { upsert: true, new: true })
// Gaps in the numbering are expected (a number can be taken and the write that used it can fail).
// Do not try to "fix" the gaps.
const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, required: true, default: 0, min: 0 },
});

export default mongoose.model("Counter", counterSchema);
