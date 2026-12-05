import mongoose from "mongoose";

const { Schema } = mongoose;
const withdrawalSchema = new Schema({
  partner: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 100 },
  amountPaisa: { type: Number, min: 100, max: 100000000, validate: Number.isSafeInteger, required: true },
  currency: { type: String, enum: ["BDT"], default: "BDT" },
  method: { type: String, enum: ["bkash", "nagad", "bank"], required: true },
  destinationMasked: { type: String, trim: true, maxlength: 100, required: true },
  destinationDetails: {
    accountNumber: { type: String, trim: true, maxlength: 40, required: true },
    bankName: { type: String, trim: true, maxlength: 100, default: "" },
    accountName: { type: String, trim: true, maxlength: 100, default: "" },
    branch: { type: String, trim: true, maxlength: 100, default: "" },
    routingNumber: { type: String, trim: true, maxlength: 40, default: "" },
  },
  status: { type: String, enum: ["PENDING", "APPROVED", "PAID", "REJECTED"], default: "PENDING", index: true },
  payoutReference: { type: String, trim: true, maxlength: 160, default: null },
  reviewedBy: { type: Schema.Types.ObjectId, ref: "UserList", default: null },
  reviewedAt: { type: Date, default: null },
  note: { type: String, trim: true, maxlength: 1000, default: "" },
}, { timestamps: true, optimisticConcurrency: true });
withdrawalSchema.index({ status: 1, createdAt: -1 });
withdrawalSchema.index({ partner: 1, idempotencyKey: 1 }, { unique: true });
export default mongoose.model("Withdrawal", withdrawalSchema);
