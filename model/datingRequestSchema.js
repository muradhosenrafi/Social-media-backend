import mongoose from "mongoose";

const { Schema } = mongoose;

const datingRequestSchema = new Schema(
  {
    post: {
      type: Schema.Types.ObjectId,
      ref: "DatingPost",
      required: true,
      index: true,
    },
    requester: {
      type: Schema.Types.ObjectId,
      ref: "UserList",
      required: true,
      index: true,
    },
    owner: {
      type: Schema.Types.ObjectId,
      ref: "UserList",
      required: true,
      index: true,
    },
    budgetSnapshot: { type: Number, min: 0, default: null },
    paymentStartedAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ["pending", "accepted", "rejected", "cancelled"],
      default: "pending",
      index: true,
    },
    respondedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

datingRequestSchema.index({ post: 1, requester: 1 }, { unique: true });
datingRequestSchema.index({ owner: 1, status: 1, createdAt: -1 });
datingRequestSchema.index({ requester: 1, status: 1, createdAt: -1 });

export default mongoose.models.DatingRequest ||
  mongoose.model("DatingRequest", datingRequestSchema);
