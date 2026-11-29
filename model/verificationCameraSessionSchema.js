import mongoose from "mongoose";

const { Schema } = mongoose;
const imageSchema = new Schema({
  data: { type: Buffer, required: true },
  contentType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
  size: { type: Number, required: true, min: 1, max: 4 * 1024 * 1024 },
}, { _id: false });

const schema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  user: { type: Schema.Types.ObjectId, ref: "UserList", required: true, index: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  faceImage: { type: imageSchema, default: null },
}, { timestamps: true });

export default mongoose.models.VerificationCameraSession || mongoose.model("VerificationCameraSession", schema);
