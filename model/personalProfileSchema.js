import mongoose from "mongoose";

const { Schema } = mongoose;

const photoSchema = new Schema({
  secureUrl: { type: String, required: true, maxlength: 2048 },
  publicId: { type: String, required: true, maxlength: 255 },
  format: { type: String, maxlength: 20, default: "" },
  bytes: { type: Number, required: true, min: 1 },
  width: { type: Number, default: null },
  height: { type: Number, default: null },
  version: { type: Number, required: true },
}, { _id: false });

const personalProfileSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "UserList", required: true, unique: true, index: true },
  profilePhoto: { type: photoSchema, default: null },
  coverPhoto: { type: photoSchema, default: null },
  coverPosition: {
    x: { type: Number, min: 0, max: 100, default: 50 },
    y: { type: Number, min: 0, max: 100, default: 50 },
  },
}, { timestamps: true });

export default mongoose.models.PersonalProfile || mongoose.model("PersonalProfile", personalProfileSchema);
