import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

const { Schema } = mongoose;

const userSchema = new Schema({
  username: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    minlength: 3,
    maxlength: 30,
    match: /^[a-z0-9._]+$/,
    unique: true,
  },

  firstName: {
    type: String,
    trim: true,
    maxlength: 30,
  },

  lastName: {
    type: String,
    trim: true,
    maxlength: 30,
  },

  gender: {
    type: String,
    enum: ["male", "female", "other"],
  },

  dob: {
    type: Date,
  },

  avatar: {
    type: String,
    trim: true,
    maxlength: 2048,
  },

  profileImage: {
    type: String,
    trim: true,
    maxlength: 2048,
  },

  coverImage: {
    type: String,
    trim: true,
    maxlength: 2048,
  },

  identityVerified: {
    type: Boolean,
    default: false,
  },

  relationship: {
    type: String,
    enum: ["single", "in_relationship", "married"],
    default: "single",
  },

  datingRole: {
    type: String,
    enum: ["host", "guest", "member"],
    default: "member",
  },

  // Public registration always creates clients. Admin partner approval is the
  // only workflow that can promote a client to a partner account.
  accountType: {
    type: String,
    enum: ["client", "partner"],
    default: "client",
    index: true,
  },

  email: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: 254,
  },

  phone: {
    type: String,
    trim: true,
    maxlength: 16,
  },

  phoneVerified: { type: Boolean, default: false, index: true },
  phoneVerifiedAt: { type: Date, default: null },
  pendingPhone: { type: String, trim: true, maxlength: 16, select: false },
  phoneOtpHash: { type: String, select: false },
  phoneOtpExpiresAt: { type: Date, select: false },
  phoneOtpAttempts: { type: Number, default: 0, select: false },
  phoneOtpSentAt: { type: Date, select: false },

  location: {
    type: new Schema(
      {
        division: { type: String, trim: true, maxlength: 100 },
        district: { type: String, trim: true, maxlength: 100 },
        city: { type: String, trim: true, maxlength: 100 },
        thana: { type: String, trim: true, maxlength: 100 },
        country: { type: String, trim: true, maxlength: 100 },
        source: { type: String, enum: ["ipinfo", "geoapify-gps"] },
        detectedAt: { type: Date },
      },
      { _id: false }
    ),
    default: undefined,
  },

  password: {
    type: String,
    required: true,
    minlength: 8,
    maxlength: 64,
  },

  role: {
    type: String,
    enum: ["member", "admin"],
    default: "member",
  },

  isVerified: {
    type: Boolean,
    default: false,
  },

  sessionVersion: {
    type: String,
    default: () => randomUUID(),
    select: false,
  },

  otp: {
    type: String,
    select: false,
  },

  otpAttempts: {
    type: Number,
    default: 0,
    select: false,
  },

  twoFactorEnabled: { type: Boolean, default: false, index: true },
  twoFactorSecret: { type: String, select: false },
  twoFactorPendingSecret: { type: String, select: false },
  twoFactorPendingExpiresAt: { type: Date, select: false },
  twoFactorLastCounter: { type: Number, select: false },
  loginOtpHash: { type: String, select: false },
  loginOtpExpiresAt: { type: Date, select: false },
  loginOtpAttempts: { type: Number, default: 0, select: false },

  otpExpiresAt: {
    type: Date,
  },
  
  resetTokenHash: {
  type: String,
  select: false,
},
resetTokenExpiresAt: {
  type: Date,
  select: false,
},


}, { timestamps: true });

// শুধু unverified user মেয়াদ শেষে delete হবে।
userSchema.index(
  { otpExpiresAt: 1 },
  {
    expireAfterSeconds: 0,
    partialFilterExpression: {
      isVerified: false,
    },
  }
);

userSchema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: "admin" } });
userSchema.index({ phone: 1 }, { unique: true, partialFilterExpression: { phoneVerified: true, phone: { $type: "string" } } });

export default mongoose.model("UserList", userSchema);
