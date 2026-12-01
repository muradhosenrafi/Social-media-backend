import mongoose from "mongoose";
const topUpSchema = new mongoose.Schema({
  client: { type: mongoose.Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  booking: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", default: null, index: true },
  bookingReference: { type: String, trim: true, maxlength: 80, default: "", index: true },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 100 },
  amountPaisa: { type: Number, required: true, min: 100, max: 100000000, validate: Number.isSafeInteger },
  verifiedAmountPaisa: { type: Number, default: null, min: 100, max: 100000000, validate: (value) => value === null || Number.isSafeInteger(value) },
  method: { type: String, enum: ["bkash", "nagad", "bank", "other"], required: true },
  transactionReference: { type: String, required: true, trim: true, maxlength: 160 },
  senderNumber: { type: String, trim: true, maxlength: 32, default: "" },
  proofUrl: { type: String, default: null, trim: true, maxlength: 2048 },
  status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", index: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "UserList", default: null },
  reviewedAt: { type: Date, default: null },
  reviewReason: { type: String, trim: true, maxlength: 1000, default: "" },
}, { timestamps: true, optimisticConcurrency: true });
topUpSchema.index({ client: 1, idempotencyKey: 1 }, { unique: true });
topUpSchema.index({ method: 1, transactionReference: 1 }, { unique: true });
topUpSchema.index({ status: 1, createdAt: 1 });
export default mongoose.model("TopUpRequest", topUpSchema);
