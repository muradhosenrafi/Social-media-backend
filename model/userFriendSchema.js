import mongoose from "mongoose";

const { Schema } = mongoose;

const userFriendSchema = new Schema({
  userA: { type: Schema.Types.ObjectId, ref: "UserList", required: true },
  userB: { type: Schema.Types.ObjectId, ref: "UserList", required: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: "UserList", required: true },
  status: { type: String, enum: ["pending", "accepted", "declined"], default: "pending", required: true },
  respondedAt: { type: Date, default: null },
}, { timestamps: true });

userFriendSchema.index({ userA: 1, userB: 1 }, { unique: true });
userFriendSchema.index({ userA: 1, status: 1 });
userFriendSchema.index({ userB: 1, status: 1 });

export default mongoose.models.UserFriend || mongoose.model("UserFriend", userFriendSchema);
