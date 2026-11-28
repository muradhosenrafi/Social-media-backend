import mongoose from "mongoose";

const { Schema } = mongoose;

const datingPostSchema = new Schema({
  author: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 100 },
  text: { type: String, required: true, trim: true, maxlength: 1500 },
  budget: { type: Number, min: 0, default: null },
  duration: { type: String, trim: true, maxlength: 80, default: "" },
  location: { type: String, trim: true, maxlength: 100, default: "" },
  audience: { type: String, enum: ["public", "private"], default: "public", index: true },
  status: { type: String, enum: ["active", "removed"], default: "active", index: true },
}, { timestamps: true });

datingPostSchema.index({ status: 1, audience: 1, createdAt: -1 });

export default mongoose.models.DatingPost || mongoose.model("DatingPost", datingPostSchema);
