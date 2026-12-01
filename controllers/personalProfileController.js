import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import User from "../model/userSchima.js";
import PersonalProfile from "../model/personalProfileSchema.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024;

function cloudinaryConfig() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) throw new Error("Cloudinary credentials are not configured.");
  return { cloudName, apiKey, apiSecret };
}

function signParams(params, apiSecret) {
  const serialized = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join("&");
  return createHash("sha1").update(`${serialized}${apiSecret}`).digest("hex");
}

function verifyUpload(media, apiSecret) {
  if (!media || typeof media.signature !== "string" || !media.publicId || !media.version) return false;
  const expected = Buffer.from(signParams({ public_id: media.publicId, version: media.version }, apiSecret));
  const actual = Buffer.from(media.signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function validatePhoto(media, userId, photoType, config) {
  if (!media || media.resourceType !== "image") return "Choose an image file.";
  if (!Number.isSafeInteger(media.bytes) || media.bytes < 1 || media.bytes > IMAGE_MAX_BYTES) return "This image is too large to upload.";
  const prefixId = `datenexa/profiles/${userId}/${photoType}/`;
  if (typeof media.publicId !== "string" || !media.publicId.startsWith(prefixId)) return "This upload is not linked to your account.";
  const prefixUrl = `https://res.cloudinary.com/${config.cloudName}/image/upload/`;
  if (typeof media.secureUrl !== "string" || !media.secureUrl.startsWith(prefixUrl)) return "Invalid Cloudinary image URL.";
  try {
    const url = new URL(media.secureUrl);
    const uploadedPath = decodeURIComponent(url.pathname.split("/upload/")[1] || "").replace(/^v\d+\//, "");
    const extension = media.format ? `.${media.format}` : "";
    if (!uploadedPath.startsWith(`${media.publicId}${extension}`)) return "The image URL does not match this upload.";
  } catch {
    return "Invalid Cloudinary image URL.";
  }
  const version = Number(media.version);
  if (!Number.isSafeInteger(version) || version < 1 || !verifyUpload(media, config.apiSecret)) return "Could not verify the uploaded image.";
  return null;
}

function photoRecord(media) {
  return {
    secureUrl: media.secureUrl,
    publicId: media.publicId,
    format: String(media.format || "").slice(0, 20),
    bytes: media.bytes,
    width: Number.isFinite(Number(media.width)) ? Number(media.width) : null,
    height: Number.isFinite(Number(media.height)) ? Number(media.height) : null,
    version: Number(media.version),
  };
}

function photoTypeFrom(value) {
  return value === "profile" ? "profilePhoto" : value === "cover" ? "coverPhoto" : null;
}

export async function createProfilePhotoSignature(req, res) {
  try {
    const photoType = req.body?.photoType;
    if (!photoTypeFrom(photoType)) return res.status(400).json({ success: false, message: "Select a profile or cover photo." });
    const { cloudName, apiKey, apiSecret } = cloudinaryConfig();
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = `datenexa/profiles/${req.auth.userId}/${photoType}/${randomUUID()}`;
    const params = { overwrite: false, public_id: publicId, timestamp };
    return res.json({
      success: true,
      cloudName,
      apiKey,
      timestamp,
      publicId,
      overwrite: false,
      signature: signParams(params, apiSecret),
      maxBytes: IMAGE_MAX_BYTES,
    });
  } catch (error) {
    console.error("Profile photo signature error:", error.message);
    return res.status(503).json({ success: false, message: "Photo uploads are not configured yet." });
  }
}

function hasValidImageSignature(file) {
  if (!file?.buffer?.length) return false;
  if (file.mimetype === "image/jpeg") return file.buffer.length >= 3 && file.buffer[0] === 0xff && file.buffer[1] === 0xd8 && file.buffer[2] === 0xff;
  if (file.mimetype === "image/png") return file.buffer.length >= 8 && file.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return file.mimetype === "image/webp" && file.buffer.length >= 12 && file.buffer.toString("ascii", 0, 4) === "RIFF" && file.buffer.toString("ascii", 8, 12) === "WEBP";
}

export async function uploadProfilePhotoWithMulter(req, res) {
  const { photoType } = req.params;
  if (!photoTypeFrom(photoType)) return res.status(400).json({ success: false, message: "Select a profile or cover photo." });
  if (!req.file || !hasValidImageSignature(req.file)) return res.status(400).json({ success: false, message: "Choose a valid JPG, PNG or WebP image." });

  try {
    const { cloudName, apiKey, apiSecret } = cloudinaryConfig();
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = `datenexa/profiles/${req.auth.userId}/${photoType}/${randomUUID()}`;
    const params = { overwrite: false, public_id: publicId, timestamp };
    const form = new FormData();
    form.append("file", new Blob([req.file.buffer], { type: req.file.mimetype }), `photo.${req.file.mimetype.split("/")[1]}`);
    form.append("api_key", apiKey);
    form.append("timestamp", String(timestamp));
    form.append("public_id", publicId);
    form.append("overwrite", "false");
    form.append("signature", signParams(params, apiSecret));

    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, { method: "POST", body: form });
    const uploaded = await response.json().catch(() => ({}));
    if (!response.ok || !uploaded.secure_url) {
      console.error("Cloudinary profile photo upload failed:", uploaded.error?.message || response.status);
      return res.status(502).json({ success: false, message: "Could not upload the image to Cloudinary." });
    }

    req.body.media = {
      secureUrl: uploaded.secure_url,
      publicId: uploaded.public_id,
      resourceType: uploaded.resource_type,
      format: uploaded.format,
      bytes: uploaded.bytes,
      width: uploaded.width,
      height: uploaded.height,
      version: uploaded.version,
      signature: uploaded.signature,
    };
    if (typeof req.body.position === "string") {
      try { req.body.position = JSON.parse(req.body.position); } catch { req.body.position = null; }
    }
    return saveProfilePhoto(req, res);
  } catch (error) {
    console.error("Multer profile photo upload failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not save the profile photo." });
  }
}

export async function saveProfilePhoto(req, res) {
  try {
    const { photoType } = req.params;
    const field = photoTypeFrom(photoType);
    if (!field) return res.status(400).json({ success: false, message: "Invalid profile photo type." });

    const user = await User.findById(req.auth.userId);
    if (!user) return res.status(404).json({ success: false, message: "Your profile was not found." });

    const profile = await PersonalProfile.findOneAndUpdate(
      { user: user._id },
      { $setOnInsert: { user: user._id } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    // Cover uploads include an initial position too. Only handle position-only
    // requests here; otherwise the first uploaded cover would be rejected.
    if (!req.body?.media && req.body?.position && photoType === "cover") {
      if (!profile.coverPhoto && !user.coverImage) return res.status(404).json({ success: false, message: "Add a cover photo before repositioning it." });
      const x = Number(req.body.position.x);
      const y = Number(req.body.position.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return res.status(400).json({ success: false, message: "Invalid cover position." });
      profile.coverPosition = { x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)) };
      await profile.save();
      return res.json({ success: true, photo: profile.coverPhoto, coverPosition: profile.coverPosition });
    }

    const config = cloudinaryConfig();
    const media = req.body?.media;
    const validationError = validatePhoto(media, String(user._id), photoType, config);
    if (validationError) return res.status(400).json({ success: false, message: validationError });

    const previous = profile[field];
    profile[field] = photoRecord(media);
    if (photoType === "cover" && req.body?.position) {
      profile.coverPosition = {
        x: Math.max(0, Math.min(100, Number(req.body.position.x) || 50)),
        y: Math.max(0, Math.min(100, Number(req.body.position.y) || 50)),
      };
    }
    await profile.save();

    if (photoType === "profile") {
      user.avatar = media.secureUrl;
      user.profileImage = media.secureUrl;
    } else {
      user.coverImage = media.secureUrl;
    }
    await user.save();

    if (previous?.publicId) await destroyCloudinaryPhoto(previous, config).catch(() => false);
    return res.json({
      success: true,
      photo: profile[field],
      coverPosition: profile.coverPosition,
      user: { id: String(user._id), username: user.username, avatar: user.avatar || user.profileImage || null, profileImage: user.profileImage || null },
    });
  } catch (error) {
    console.error("Save profile photo error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not save the profile photo." });
  }
}

async function destroyCloudinaryPhoto(photo, config) {
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { invalidate: true, public_id: photo.publicId, timestamp };
  const response = await fetch(`https://api.cloudinary.com/v1_1/${config.cloudName}/image/destroy`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])),
      api_key: config.apiKey,
      signature: signParams(params, config.apiSecret),
    }),
  });
  const result = await response.json().catch(() => ({}));
  return response.ok && ["ok", "not found"].includes(result.result);
}

export async function deleteProfilePhoto(req, res) {
  try {
    const field = photoTypeFrom(req.params.photoType);
    if (!field) return res.status(400).json({ success: false, message: "Invalid profile photo type." });
    const user = await User.findById(req.auth.userId);
    const profile = await PersonalProfile.findOne({ user: req.auth.userId });
    const legacyUrl = field === "profilePhoto" ? user?.avatar || user?.profileImage : user?.coverImage;
    if (!profile?.[field] && !legacyUrl) return res.status(404).json({ success: false, message: "There is no photo to remove." });

    if (profile?.[field]?.publicId) {
      const config = cloudinaryConfig();
      const removed = await destroyCloudinaryPhoto(profile[field], config);
      if (!removed) return res.status(502).json({ success: false, message: "Could not remove the image. Please try again." });
      profile[field] = null;
    }
    if (profile) {
      if (field === "coverPhoto") profile.coverPosition = { x: 50, y: 50 };
      await profile.save();
    }
    if (field === "profilePhoto") {
      user.avatar = null;
      user.profileImage = null;
    } else {
      user.coverImage = null;
    }
    await user.save();
    return res.json({ success: true, photoType: req.params.photoType, user: { id: String(user._id), username: user.username, avatar: user.avatar || user.profileImage || null, profileImage: user.profileImage || null } });
  } catch (error) {
    console.error("Delete profile photo error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not remove the profile photo." });
  }
}
