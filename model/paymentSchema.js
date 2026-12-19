import mongoose from "mongoose";

const { Schema } = mongoose;

const paymentSchema = new Schema({
  booking: { type: Schema.Types.ObjectId, ref: "Booking", default: null },
  datingRequest: { type: Schema.Types.ObjectId, ref: "DatingRequest", default: null },
  bookingReference: { type: String, trim: true, maxlength: 100, required: true, index: true },
  payer: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  partner: { type: Schema.Types.ObjectId, ref: "UserList", default: null, index: true },
  amount: { type: Number, min: 0.01, required: true },
  currency: { type: String, enum: ["BDT"], default: "BDT" },
  method: { type: String, enum: ["bkash", "nagad", "bank", "card", "other"], required: true },
  provider: { type: String, trim: true, maxlength: 80, default: "manual" },
  providerTransactionId: { type: String, trim: true, maxlength: 160, default: null },
  proofUrl: { type: String, trim: true, maxlength: 2048, default: null },
  status: { type: String, enum: ["PENDING_VERIFICATION", "VERIFIED", "HELD", "RELEASE_PENDING", "RELEASED", "DISPUTED", "REFUND_PENDING", "REFUNDED", "REJECTED"], default: "PENDING_VERIFICATION", index: true },
  providerCheckReference: { type: String, trim: true, maxlength: 160, default: null },
  custodyReference: { type: String, trim: true, maxlength: 160, default: null },
  verifiedAt: { type: Date, default: null },
  heldAt: { type: Date, default: null },
  clientConfirmedAt: { type: Date, default: null },
  partnerConfirmedAt: { type: Date, default: null },
  commissionRateBps: { type: Number, min: 0, max: 10000, default: 1000 },
  commissionAmount: { type: Number, min: 0, default: 0 },
  partnerAmount: { type: Number, min: 0, default: 0 },
  providerFeeAmount: { type: Number, min: 0, default: 0 },
  taxAmount: { type: Number, min: 0, default: 0 },
  reviewNote: { type: String, trim: true, maxlength: 1000, default: "" },
  refundReason: { type: String, trim: true, maxlength: 1000, default: "" },
  refundRequestedBy: { type: Schema.Types.ObjectId, ref: "UserList", default: null },
  refundRequestedAt: { type: Date, default: null },
  refundRequestId: { type: String, trim: true, maxlength: 100, default: null },
  refundInitiatedBy: { type: Schema.Types.ObjectId, ref: "UserList", default: null },
  refundInitiatedAt: { type: Date, default: null },
  refundAmount: { type: Number, min: 0, default: 0 },
  refundFeeAmount: { type: Number, min: 0, default: 0 },
  preRefundStatus: { type: String, enum: ["HELD", "RELEASE_PENDING", "RELEASED", "DISPUTED", null], default: null },
  reviewedBy: { type: Schema.Types.ObjectId, ref: "UserList", default: null },
}, { timestamps: true, optimisticConcurrency: true });

paymentSchema.index({ provider: 1, providerTransactionId: 1 }, { unique: true, partialFilterExpression: { providerTransactionId: { $type: "string" } } });
paymentSchema.index({ booking: 1 }, { unique: true, partialFilterExpression: { booking: { $type: "objectId" } } });
paymentSchema.index({ datingRequest: 1 }, { unique: true, partialFilterExpression: { datingRequest: { $type: "objectId" } } });
paymentSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model("Payment", paymentSchema);
