import mongoose from "mongoose";

const { Schema } = mongoose;

const privateImageSchema = new Schema({
  data: { type: Buffer, required: true },
  contentType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
  fileName: { type: String, trim: true, maxlength: 160, default: "upload" },
  size: { type: Number, required: true, min: 1, max: 4 * 1024 * 1024 },
}, { _id: false });

const verificationSubmissionSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "UserList", required: true, unique: true, index: true },
  status: { type: String, enum: ["pending", "verified", "unverified"], default: "pending", index: true },
  submittedName: { type: String, trim: true, maxlength: 100, default: "" },
  submittedBirthday: { type: String, trim: true, maxlength: 20, default: "" },
  submittedGender: { type: String, enum: ["male", "female", "other"], default: "other" },
  nidFingerprint: { type: String, select: false, default: undefined },
  nidImage: { type: privateImageSchema, required: true },
  faceImage: { type: privateImageSchema, required: true },
  submittedAt: { type: Date, default: Date.now },
  reviewedBy: { type: Schema.Types.ObjectId, ref: "UserList", default: null },
  reviewedAt: { type: Date, default: null },
  reviewNote: { type: String, trim: true, maxlength: 500, default: "" },
}, { timestamps: true });

verificationSubmissionSchema.index(
  { nidFingerprint: 1 },
  { unique: true, partialFilterExpression: { nidFingerprint: { $type: "string" } } },
);

export default mongoose.models.VerificationSubmission || mongoose.model("VerificationSubmission", verificationSubmissionSchema);
