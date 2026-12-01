import mongoose from "mongoose";

const { Schema } = mongoose;
const auditSchema = new Schema({
  actor: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  action: { type: String, required: true, maxlength: 80 },
  entityType: { type: String, enum: ["payment", "withdrawal", "commission", "partner", "topup"], required: true },
  entityId: { type: Schema.Types.ObjectId, required: true, index: true },
  fromStatus: { type: String, default: null },
  toStatus: { type: String, default: null },
  evidenceReference: { type: String, trim: true, maxlength: 160, default: null },
  note: { type: String, trim: true, maxlength: 1000, default: "" },
  requestId: { type: String, trim: true, maxlength: 100, default: null },
}, { timestamps: true });
auditSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
auditSchema.index({ actor: 1, requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: "string" } } });
export default mongoose.model("PaymentAuditLog", auditSchema);
