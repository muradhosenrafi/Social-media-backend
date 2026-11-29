import mongoose from "mongoose";
import User from "../model/userSchima.js";
import PersonalProfile from "../model/personalProfileSchema.js";
import VerificationSubmission from "../model/verificationSubmissionSchema.js";
import VerificationCameraSession from "../model/verificationCameraSessionSchema.js";
import { createHash, createHmac, randomBytes } from "node:crypto";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DUPLICATE_NID_NOTE = "This NID number is already linked to another profile. Your verification was marked unverified. Contact support if you believe this is a mistake.";

export function normalizeNidNumber(value) {
  if (typeof value !== "string") return null;
  const banglaDigits = "০১২৩৪৫৬৭৮৯";
  const normalized = value
    .replace(/[০-৯]/g, (digit) => String(banglaDigits.indexOf(digit)))
    .replace(/\D/g, "");
  return normalized.length >= 8 && normalized.length <= 20 ? normalized : null;
}

function nidFingerprint(normalizedNumber) {
  const secret = process.env.NID_FINGERPRINT_SECRET || process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("NID_FINGERPRINT_SECRET (or SESSION_SECRET fallback) must contain at least 32 characters.");
  return createHmac("sha256", secret).update(`datenexa:nid:v1:${normalizedNumber}`).digest("hex");
}

export function parseImage(value) {
  if (typeof value !== "string") return null;
  if (value.length > MAX_IMAGE_BYTES * 1.4 + 100) return null;
  const match = value.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || !IMAGE_TYPES.has(match[1])) return null;
  const data = Buffer.from(match[2], "base64");
  if (!data.length || data.length > MAX_IMAGE_BYTES) return null;
  const validSignature = match[1] === "image/jpeg"
    ? data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
    : match[1] === "image/png"
      ? data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
  if (!validSignature) return null;
  return { data, contentType: match[1], size: data.length };
}

const cameraTokenHash = (token) => createHash("sha256").update(token).digest("hex");

export async function createCameraSession(req, res) {
  try {
    const user = await User.findOne({ _id: req.auth.userId, role: { $ne: "admin" }, isVerified: true }).select("identityVerified");
    if (!user || user.identityVerified) return res.status(403).json({ success: false, message: "A member account awaiting identity verification is required." });
    await VerificationCameraSession.deleteMany({ user: user._id });
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    await VerificationCameraSession.create({ tokenHash: cameraTokenHash(token), user: user._id, expiresAt });
    res.set("Cache-Control", "no-store");
    return res.status(201).json({ success: true, token, expiresAt });
  } catch (error) {
    console.error("Camera session creation failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not create a phone camera link." });
  }
}

export async function uploadCameraSessionImage(req, res) {
  const token = req.params.token;
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return res.status(404).json({ success: false, message: "This camera link is invalid or expired." });
  const image = parseImage(req.body?.image?.dataUrl);
  if (!image) return res.status(400).json({ success: false, message: "Choose a JPG, PNG or WebP selfie no larger than 4 MB." });
  try {
    const result = await VerificationCameraSession.updateOne(
      { tokenHash: cameraTokenHash(token), expiresAt: { $gt: new Date() }, faceImage: null },
      { $set: { faceImage: image } },
    );
    if (!result.modifiedCount) return res.status(410).json({ success: false, message: "This camera link has expired or was already used." });
    res.set("Cache-Control", "no-store");
    return res.json({ success: true });
  } catch (error) {
    console.error("Phone selfie upload failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not send the selfie." });
  }
}

export async function receiveCameraSessionImage(req, res) {
  const token = req.params.token;
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return res.status(404).json({ success: false, message: "This camera link is invalid or expired." });
  try {
    const session = await VerificationCameraSession.findOne({ tokenHash: cameraTokenHash(token), user: req.auth.userId, expiresAt: { $gt: new Date() } });
    if (!session) return res.status(410).json({ success: false, message: "This camera link has expired." });
    if (!session.faceImage) return res.json({ success: true, ready: false });
    const faceImage = `data:${session.faceImage.contentType};base64,${session.faceImage.data.toString("base64")}`;
    await VerificationCameraSession.deleteOne({ _id: session._id });
    res.set("Cache-Control", "private, no-store");
    return res.json({ success: true, ready: true, faceImage });
  } catch (error) {
    console.error("Phone selfie retrieval failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not receive the phone selfie." });
  }
}

export async function submitIdentityDocuments(req, res) {
  const { nidImage, faceImage, name, birthday, gender, nidNumber } = req.body || {};
  const nid = parseImage(nidImage?.dataUrl);
  const face = parseImage(faceImage?.dataUrl);
  if (!nid || !face) return res.status(400).json({ success: false, message: "Upload a supported NID image and selfie. Each image must be 4 MB or smaller." });
  const normalizedNidNumber = normalizeNidNumber(nidNumber);
  if (!normalizedNidNumber) return res.status(400).json({ success: false, message: "Enter the NID number using 8 to 20 digits." });
  if (typeof name !== "string" || !name.trim() || name.trim().length > 100 || typeof birthday !== "string" || birthday.length > 20 || !["male", "female", "other"].includes(gender)) {
    return res.status(400).json({ success: false, message: "Enter your name, date of birth, and gender before submitting." });
  }

  try {
    const fingerprint = nidFingerprint(normalizedNidNumber);
    const user = await User.findOne({ _id: req.auth.userId, role: { $ne: "admin" }, isVerified: true }).select("identityVerified");
    if (!user) return res.status(403).json({ success: false, message: "A verified member account is required." });
    if (user.identityVerified) return res.status(409).json({ success: false, message: "Your identity is already verified." });

    const previousSubmission = await VerificationSubmission.findOne({ user: user._id }).select("status +nidFingerprint").lean();
    const existingNid = await VerificationSubmission.findOne({ nidFingerprint: fingerprint, user: { $ne: user._id } }).select("user").lean();
    const submissionFields = {
      submittedName: name.trim(),
      submittedBirthday: birthday.trim(),
      submittedGender: gender,
      nidImage: { ...nid, fileName: String(nidImage.fileName || "NID image").slice(0, 160) },
      faceImage: { ...face, fileName: String(faceImage.fileName || "Selfie").slice(0, 160) },
      submittedAt: new Date(),
      reviewedBy: null,
    };

    const markDuplicate = async () => {
      const reviewNote = DUPLICATE_NID_NOTE;
      const rejectedSubmission = await VerificationSubmission.findOneAndUpdate(
        { user: user._id },
        { $set: { ...submissionFields, status: "unverified", reviewedAt: new Date(), reviewNote } },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
      ).select("status submittedAt reviewNote").lean();
      user.identityVerified = false;
      await user.save();
      res.set("Cache-Control", "no-store");
      return res.status(201).json({ success: true, status: rejectedSubmission.status, submittedAt: rejectedSubmission.submittedAt, reviewNote, duplicateNid: true });
    };

    if (existingNid) return markDuplicate();
    if (previousSubmission?.nidFingerprint && previousSubmission.nidFingerprint !== fingerprint) {
      return res.status(409).json({ success: false, message: "This profile is already linked to a different NID number. Contact support to correct it." });
    }

    let submission;
    try {
      submission = await VerificationSubmission.findOneAndUpdate(
        { user: user._id },
        { $set: { ...submissionFields, status: "pending", nidFingerprint: fingerprint, reviewedAt: null, reviewNote: "" } },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
      ).select("status submittedAt reviewNote").lean();
    } catch (error) {
      if (error.code === 11000 && error.keyPattern?.nidFingerprint) return markDuplicate();
      throw error;
    }
    user.identityVerified = false;
    await user.save();
    res.set("Cache-Control", "no-store");
    return res.status(201).json({ success: true, status: submission.status, submittedAt: submission.submittedAt, reviewNote: submission.reviewNote || "" });
  } catch (error) {
    console.error("Identity submission failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not submit identity documents." });
  }
}

export async function getOwnIdentityStatus(req, res) {
  try {
    const submission = await VerificationSubmission.findOne({ user: req.auth.userId }).select("status submittedAt reviewedAt reviewNote").lean();
    const user = await User.findById(req.auth.userId).select("identityVerified").lean();
    const status = user?.identityVerified ? "verified" : submission?.status || "none";
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, status, submittedAt: submission?.submittedAt || null, reviewedAt: submission?.reviewedAt || null, reviewNote: submission?.reviewNote || "" });
  } catch (error) {
    console.error("Identity status lookup failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load verification status." });
  }
}

export async function getAdminMemberDetail(req, res) {
  if (!mongoose.isValidObjectId(req.params.userId)) return res.status(400).json({ success: false, message: "Invalid member ID." });
  try {
    const [user, submission] = await Promise.all([
      User.findOne({ _id: req.params.userId, role: { $ne: "admin" } }).select("username firstName lastName email phone dob gender relationship location avatar profileImage coverImage identityVerified isVerified createdAt updatedAt").lean(),
      VerificationSubmission.findOne({ user: req.params.userId }).select("status submittedName submittedBirthday submittedGender submittedAt reviewedAt reviewNote nidImage.fileName nidImage.contentType nidImage.size faceImage.fileName faceImage.contentType faceImage.size").lean(),
    ]);
    if (!user) return res.status(404).json({ success: false, message: "Member not found." });
    const profile = await PersonalProfile.findOne({ user: user._id }).select("profilePhoto coverPhoto").lean();
    const member = { ...user, id: String(user._id), name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username, profilePhoto: profile?.profilePhoto?.secureUrl || user.avatar || user.profileImage || null, coverPhoto: profile?.coverPhoto?.secureUrl || user.coverImage || null, location: user.location || null };
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, member, verification: submission || null });
  } catch (error) {
    console.error("Admin member detail failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load this member." });
  }
}

export async function getAdminVerificationDocuments(req, res) {
  if (!mongoose.isValidObjectId(req.params.userId)) return res.status(400).json({ success: false, message: "Invalid member ID." });
  try {
    const submission = await VerificationSubmission.findOne({ user: req.params.userId }).select("status submittedName submittedBirthday submittedGender submittedAt reviewedAt reviewNote nidImage faceImage +nidFingerprint").lean();
    if (!submission) return res.status(404).json({ success: false, message: "This member has not submitted identity documents." });
    const imageDataUrl = (image) => image?.data ? `data:${image.contentType};base64,${image.data.toString("base64")}` : null;
    res.set("Cache-Control", "private, no-store");
    return res.json({ success: true, verification: { status: submission.status, submittedName: submission.submittedName, submittedBirthday: submission.submittedBirthday, submittedGender: submission.submittedGender, submittedAt: submission.submittedAt, reviewedAt: submission.reviewedAt, reviewNote: submission.reviewNote, hasNidFingerprint: Boolean(submission.nidFingerprint), nidImage: { fileName: submission.nidImage?.fileName, dataUrl: imageDataUrl(submission.nidImage) }, faceImage: { fileName: submission.faceImage?.fileName, dataUrl: imageDataUrl(submission.faceImage) } } });
  } catch (error) {
    console.error("Admin verification documents read failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load private verification documents." });
  }
}

export async function registerAdminNidFingerprint(req, res) {
  if (!mongoose.isValidObjectId(req.params.userId)) return res.status(400).json({ success: false, message: "Invalid member ID." });
  const normalizedNumber = normalizeNidNumber(req.body?.nidNumber);
  if (!normalizedNumber) return res.status(400).json({ success: false, message: "Enter the NID number using 8 to 20 digits." });

  try {
    const user = await User.findOne({ _id: req.params.userId, role: { $ne: "admin" } }).select("_id identityVerified");
    const submission = await VerificationSubmission.findOne({ user: req.params.userId }).select("status reviewNote +nidFingerprint");
    if (!user || !submission) return res.status(404).json({ success: false, message: "Member verification submission not found." });

    const fingerprint = nidFingerprint(normalizedNumber);
    const duplicate = await VerificationSubmission.findOne({ nidFingerprint: fingerprint, user: { $ne: user._id } }).select("user").lean();
    if (duplicate) {
      const reviewNote = DUPLICATE_NID_NOTE;
      submission.status = "unverified";
      submission.reviewNote = reviewNote;
      submission.reviewedBy = null;
      submission.reviewedAt = new Date();
      await submission.save();
      user.identityVerified = false;
      await user.save();
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, duplicateNid: true, status: "unverified", reviewNote, hasNidFingerprint: Boolean(submission.nidFingerprint) });
    }

    submission.nidFingerprint = fingerprint;
    await submission.save();
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, duplicateNid: false, status: submission.status, hasNidFingerprint: true, message: "NID fingerprint saved for duplicate checks." });
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.nidFingerprint) {
      try {
        const [submission, user] = await Promise.all([
          VerificationSubmission.findOneAndUpdate({ user: req.params.userId }, { $set: { status: "unverified", reviewNote: DUPLICATE_NID_NOTE, reviewedBy: null, reviewedAt: new Date() } }, { new: true }).select("status reviewNote +nidFingerprint").lean(),
          User.findOneAndUpdate({ _id: req.params.userId, role: { $ne: "admin" } }, { $set: { identityVerified: false } }, { new: true }).select("_id").lean(),
        ]);
        if (!submission || !user) return res.status(404).json({ success: false, message: "Member verification submission not found." });
        res.set("Cache-Control", "no-store");
        return res.json({ success: true, duplicateNid: true, status: "unverified", reviewNote: DUPLICATE_NID_NOTE, hasNidFingerprint: Boolean(submission.nidFingerprint) });
      } catch (retryError) {
        console.error("Admin NID duplicate registration failed:", retryError.code || retryError.message);
      }
    }
    console.error("Admin NID fingerprint registration failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not register this NID for duplicate checks." });
  }
}

export async function reviewIdentityVerification(req, res) {
  if (!mongoose.isValidObjectId(req.params.userId)) return res.status(400).json({ success: false, message: "Invalid member ID." });
  const { status, reviewNote = "" } = req.body || {};
  if (!["verified", "unverified"].includes(status) || typeof reviewNote !== "string" || reviewNote.length > 500) return res.status(400).json({ success: false, message: "Choose verified or unverified and use a note under 500 characters." });
  try {
    if (status === "verified") {
      const hasSubmission = await VerificationSubmission.exists({ user: req.params.userId });
      if (!hasSubmission) return res.status(409).json({ success: false, message: "This member has not submitted an ID and selfie for review." });
    }
    const user = await User.findOneAndUpdate(
      { _id: req.params.userId, role: { $ne: "admin" } },
      { $set: { identityVerified: status === "verified" } },
      { new: true },
    ).select("_id identityVerified").lean();
    if (!user) return res.status(404).json({ success: false, message: "Member not found." });
    const submission = await VerificationSubmission.findOneAndUpdate(
      { user: user._id },
      { $set: { status, reviewedBy: req.auth.userId, reviewedAt: new Date(), reviewNote: reviewNote.trim() } },
      { new: true },
    ).select("status reviewedAt reviewNote").lean();
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, identityVerified: user.identityVerified, verification: submission || null });
  } catch (error) {
    console.error("Identity review update failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update identity verification." });
  }
}
