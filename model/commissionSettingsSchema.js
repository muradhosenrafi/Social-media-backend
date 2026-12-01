import mongoose from "mongoose";

const commissionSettingsSchema = new mongoose.Schema({
  key: { type: String, default: "main", unique: true },
  commissionRateBps: { type: Number, min: 0, max: 10000, default: 1000 },
  providerFeeBps: { type: Number, min: 0, max: 10000, default: 0 },
  taxBps: { type: Number, min: 0, max: 10000, default: 0 },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "UserList", default: null },
}, { timestamps: true });

export default mongoose.model("CommissionSettings", commissionSettingsSchema);
