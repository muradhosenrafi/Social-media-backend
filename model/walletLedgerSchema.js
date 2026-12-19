import mongoose from "mongoose";
const ledgerSchema = new mongoose.Schema({
  wallet: { type: mongoose.Schema.Types.ObjectId, ref: "Wallet", required: true, index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  kind: { type: String, enum: ["topup", "booking_hold", "booking_release", "refund", "refund_credit", "refund_debit", "payout_hold", "payout_release", "payout"], required: true },
  referenceType: { type: String, enum: ["topup", "booking", "dating", "refund", "payout"], required: true },
  referenceId: { type: mongoose.Schema.Types.ObjectId, required: true },
  amountPaisa: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  currency: { type: String, enum: ["BDT"], default: "BDT" },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 100 },
  balanceAfterPaisa: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  note: { type: String, trim: true, maxlength: 500, default: "" },
}, { timestamps: true, strict: "throw" });
ledgerSchema.index({ referenceType: 1, referenceId: 1, kind: 1 }, { unique: true });
ledgerSchema.index({ user: 1, createdAt: -1 });
export default mongoose.model("WalletLedger", ledgerSchema);
