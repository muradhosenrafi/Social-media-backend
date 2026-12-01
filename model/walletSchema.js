import mongoose from "mongoose";
const walletSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "UserList", required: true, unique: true, index: true },
  availablePaisa: { type: Number, min: 0, default: 0, validate: Number.isSafeInteger },
  heldPaisa: { type: Number, min: 0, default: 0, validate: Number.isSafeInteger },
  refundCreditPaisa: { type: Number, min: 0, default: 0, validate: Number.isSafeInteger },
}, { timestamps: true, optimisticConcurrency: true });
export default mongoose.model("Wallet", walletSchema);
