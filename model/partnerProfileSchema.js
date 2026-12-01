import mongoose from "mongoose";

const { Schema } = mongoose;
const serviceSchema = new Schema({
  name: { type: String, trim: true, maxlength: 100, required: true },
  description: { type: String, trim: true, maxlength: 1000, default: "" },
  pricePaisa: { type: Number, min: 1, required: true, validate: { validator: Number.isSafeInteger, message: "Service price must be integer paisa." } },
  durationMinutes: { type: Number, min: 15, max: 1440, default: 60 },
  active: { type: Boolean, default: true },
}, { _id: true });

const partnerProfileSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "UserList", required: true, unique: true, index: true },
  status: { type: String, enum: ["pending", "approved", "rejected", "suspended"], default: "pending", index: true },
  bio: { type: String, trim: true, maxlength: 2000, default: "" },
  services: { type: [serviceSchema], default: [] },
  availability: [{ dayOfWeek: { type: Number, min: 0, max: 6 }, startMinute: { type: Number, min: 0, max: 1439 }, endMinute: { type: Number, min: 1, max: 1440 } }],
  reviewedBy: { type: Schema.Types.ObjectId, ref: "UserList", default: null },
  reviewedAt: { type: Date, default: null },
  reviewReason: { type: String, trim: true, maxlength: 1000, default: "" },
}, { timestamps: true, optimisticConcurrency: true });

partnerProfileSchema.index({ status:  1, updatedAt: -1 });
export default mongoose.model("PartnerProfile", partnerProfileSchema);
