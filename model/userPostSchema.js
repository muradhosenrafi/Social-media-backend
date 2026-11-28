import mongoose from "mongoose";

const { Schema } = mongoose;

const mediaSchema = new Schema({
  secureUrl: { type: String, required: true, maxlength: 2048 },
  publicId: { type: String, required: true, maxlength: 255 },
  resourceType: { type: String, enum: ["image", "video"], required: true },
  format: { type: String, maxlength: 20, default: "" },
  bytes: { type: Number, required: true, min: 1 },
  width: { type: Number, default: null },
  height: { type: Number, default: null },
  duration: { type: Number, default: null },
  version: { type: Number, required: true },
}, { _id: false });

const userPostSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  text: { type: String, trim: true, maxlength: 2000, default: "" },
  collaborator: { type: String, trim: true, maxlength: 100, default: "" },
  visibility: { type: String, enum: ["public", "private"], default: "public", index: true },
  media: { type: mediaSchema, default: null },
}, { timestamps: true });

userPostSchema.index({ visibility: 1, createdAt: -1 });
userPostSchema.index({ user: 1, createdAt: -1 });

export default mongoose.models.UserPost || mongoose.model("UserPost", userPostSchema);
