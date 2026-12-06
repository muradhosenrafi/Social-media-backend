import mongoose from "mongoose";

const { Schema } = mongoose;

const notificationSchema = new Schema({
  recipient: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  actor: { type: Schema.Types.ObjectId, ref: "UserList", default: null },
  type: { type: String, enum: ["friend_request", "dating_request", "payment", "booking", "verification", "post", "system"], required: true },
  title: { type: String, trim: true, maxlength: 160, required: true },
  message: { type: String, trim: true, maxlength: 500, required: true },
  href: { type: String, trim: true, maxlength: 500, default: null },
  relatedRequest: { type: Schema.Types.ObjectId, ref: "UserFriend", default: null },
  relatedDatingRequest: { type: Schema.Types.ObjectId, ref: "DatingRequest", default: null },
  readAt: { type: Date, default: null, index: true },
}, { timestamps: true });

notificationSchema.index({ recipient: 1, createdAt: -1 });

export default mongoose.models.Notification || mongoose.model("Notification", notificationSchema);
