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

const commentSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "UserList", required: true },
  text: { type: String, required: true, trim: true, maxlength: 500 },
  createdAt: { type: Date, default: Date.now },
});

const datingPostSchema = new Schema({
  author: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  acceptedDatingRequest: { type: Schema.Types.ObjectId, ref: "DatingRequest", default: null, index: true },
  title: { type: String, trim: true, maxlength: 100, default: "" },
  text: { type: String, trim: true, maxlength: 1500, default: "" },
  budget: { type: Number, min: 0, default: null },
  duration: { type: String, trim: true, maxlength: 80, default: "" },
  location: { type: String, trim: true, maxlength: 100, default: "" },
  audience: { type: String, enum: ["public", "private"], default: "public", index: true },
  status: { type: String, enum: ["active", "removed"], default: "active", index: true },
  media: { type: mediaSchema, default: null },
  likes: [{ type: Schema.Types.ObjectId, ref: "UserList" }],
  comments: { type: [commentSchema], default: [] },
  shareCount: { type: Number, default: 0, min: 0 },
}, { timestamps: true });

datingPostSchema.index({ status: 1, audience: 1, createdAt: -1 });

export default mongoose.models.DatingPost || mongoose.model("DatingPost", datingPostSchema);
