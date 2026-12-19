import mongoose from "mongoose";

const { Schema } = mongoose;
const bookingSchema = new Schema({
  reference: { type: String, required: true, unique: true, index: true },
  client: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  idempotencyKey: { type: String, required: true, trim: true, maxlength: 100 },
  partner: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  partnerProfile: { type: Schema.Types.ObjectId, ref: "PartnerProfile", required: true },
  serviceId: { type: Schema.Types.ObjectId, required: true },
  serviceSnapshot: { name: { type: String, required: true }, durationMinutes: { type: Number, required: true }, amountPaisa: { type: Number, required: true, min: 1, validate: { validator: Number.isSafeInteger, message: "Booking price must be integer paisa." } } },
  topUpRequestId: { type: Schema.Types.ObjectId, ref: "TopUpRequest", default: null },
  payment: { type: Schema.Types.ObjectId, ref: "Payment", default: null },
  scheduledAt: { type: Date, required: true, index: true },
  status: { type: String, enum: ["requested", "accepted_waiting_payment", "confirmed", "rejected", "cancelled", "waiting_for_both_confirmations", "client_confirmed", "partner_confirmed", "admin_review_pending", "disputed", "release_approved", "refunded", "completed"], default: "requested", index: true },
  clientConfirmedAt: { type: Date, default: null },
  partnerConfirmedAt: { type: Date, default: null },
  dispute: { type: Boolean, default: false, index: true },
}, { timestamps: true, optimisticConcurrency: true });
bookingSchema.index({ client: 1, createdAt: -1 });
bookingSchema.index({ partner: 1, createdAt: -1 });
bookingSchema.index({ client: 1, idempotencyKey: 1 }, { unique: true });
export default mongoose.model("Booking", bookingSchema);
