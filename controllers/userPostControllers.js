import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import User from "../model/userSchima.js";
import UserPost from "../model/userPostSchema.js";

const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const VIDEO_MAX_BYTES = 100 * 1024 * 1024;
const POST_USER_FIELDS = "username firstName lastName avatar profileImage identityVerified";

export function cloudinaryConfig() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) throw new Error("Cloudinary credentials are not configured.");
  return { cloudName, apiKey, apiSecret };
}

function signCloudinaryParams(params, apiSecret) {
  const serialized = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== "")
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return createHash("sha1").update(`${serialized}${apiSecret}`).digest("hex");
}

function verifyCloudinaryResponse(media, apiSecret) {
  if (!media || typeof media.signature !== "string" || !media.publicId || !media.version) return false;
  const expected = signCloudinaryParams({ public_id: media.publicId, version: media.version }, apiSecret);
  const expectedBytes = Buffer.from(expected);
  const actualBytes = Buffer.from(media.signature);
  return expectedBytes.length === actualBytes.length && timingSafeEqual(expectedBytes, actualBytes);
}

export function validateMedia(media, userId, config) {
  if (!media || !["image", "video"].includes(media.resourceType)) return "Choose an image or video file.";
  const maxBytes = media.resourceType === "image" ? IMAGE_MAX_BYTES : VIDEO_MAX_BYTES;
  if (!Number.isSafeInteger(media.bytes) || media.bytes < 1 || media.bytes > maxBytes) {
    return media.resourceType === "image" ? "Images must be 10 MB or smaller." : "Videos must be 100 MB or smaller.";
  }
  if (typeof media.publicId !== "string" || !media.publicId.startsWith(`datenexa/posts/${userId}/`)) {
    return "This upload is not linked to your account.";
  }
  const prefix = `https://res.cloudinary.com/${config.cloudName}/${media.resourceType}/upload/`;
  if (typeof media.secureUrl !== "string" || !media.secureUrl.startsWith(prefix)) return "Invalid Cloudinary media URL.";
  try {
    const url = new URL(media.secureUrl);
    const uploadedPath = decodeURIComponent(url.pathname.split("/upload/")[1] || "").replace(/^v\d+\//, "");
    const extension = typeof media.format === "string" && media.format ? `.${media.format}` : "";
    if (!url.pathname.startsWith(`/${config.cloudName}/${media.resourceType}/upload/`) || !uploadedPath.startsWith(`${media.publicId}${extension}`)) {
      return "The media URL does not match this upload.";
    }
  } catch {
    return "Invalid Cloudinary media URL.";
  }
  if (!verifyCloudinaryResponse(media, config.apiSecret)) return "Could not verify the uploaded file.";
  const version = Number(media.version);
  if (!Number.isSafeInteger(version) || version < 1) return "Invalid media version.";
  return null;
}

export function mediaRecord(media) {
  if (!media) return null;
  return {
    secureUrl: media.secureUrl,
    publicId: media.publicId,
    resourceType: media.resourceType,
    format: String(media.format || "").slice(0, 20),
    bytes: media.bytes,
    width: Number.isFinite(Number(media.width)) ? Number(media.width) : null,
    height: Number.isFinite(Number(media.height)) ? Number(media.height) : null,
    duration: Number.isFinite(Number(media.duration)) ? Number(media.duration) : null,
    version: Number(media.version),
  };
}

function postSummary(post, currentUserId) {
  const author = post.user;
  return {
    id: String(post._id),
    user: {
      id: String(author._id),
      name: [author.firstName, author.lastName].filter(Boolean).join(" ") || author.username,
      username: author.username,
      avatar: author.avatar || author.profileImage || null,
      verified: author.identityVerified === true,
    },
    text: post.text,
    collaborator: post.collaborator || "",
    visibility: post.visibility,
    media: post.media || null,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    isOwner: String(author._id) === String(currentUserId),
  };
}

function resolveResourceType(body) {
  const values = [body?.resourceType, body?.mediaType, body?.mimeType, body?.type];
  for (const value of values) {
    const normalized = String(value || "").trim().toLowerCase();
    if (normalized === "image" || normalized.startsWith("image/")) return "image";
    if (normalized === "video" || normalized.startsWith("video/")) return "video";
  }
  const extension = String(body?.fileName || "").split(".").pop().toLowerCase();
  if (["jpg", "jpeg", "png", "webp", "gif", "avif"].includes(extension)) return "image";
  if (["mp4", "webm", "mov", "m4v", "avi"].includes(extension)) return "video";
  return null;
}

export async function createUploadSignature(req, res) {
  try {
    const resourceType = resolveResourceType(req.body);
    if (!["image", "video"].includes(resourceType)) return res.status(400).json({ success: false, message: "Select an image or video." });
    const { cloudName, apiKey, apiSecret } = cloudinaryConfig();
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = `datenexa/posts/${req.auth.userId}/${randomUUID()}`;
    const params = { overwrite: false, public_id: publicId, timestamp };
    return res.json({
      success: true,
      cloudName,
      apiKey,
      timestamp,
      publicId,
      resourceType,
      overwrite: false,
      signature: signCloudinaryParams(params, apiSecret),
      maxBytes: resourceType === "image" ? IMAGE_MAX_BYTES : VIDEO_MAX_BYTES,
    });
  } catch (error) {
    console.error("Cloudinary signature error:", error.message);
    return res.status(503).json({ success: false, message: "Media uploads are not configured yet. Add the Cloudinary credentials to backend/.env." });
  }
}

export async function listUserPosts(req, res) {
  try {
    const username = typeof req.query.username === "string" ? req.query.username.trim().toLowerCase() : "";
    const currentUserId = String(req.auth.userId);
    let filter;
    if (username) {
      const profile = await User.findOne({ username, isVerified: true }).select("_id");
      if (!profile) return res.json({ success: true, posts: [] });
      const isOwner = String(profile._id) === currentUserId;
      filter = isOwner
        ? { user: profile._id }
        : { user: profile._id, visibility: "public" };
    } else {
      filter = { $or: [{ visibility: "public" }, { user: req.auth.userId, visibility: "private" }] };
    }
    const posts = await UserPost.find(filter)
      .sort({ createdAt: -1 })
      .limit(100)
      .populate("user", POST_USER_FIELDS)
      .lean();
    return res.json({ success: true, posts: posts.map((post) => postSummary(post, currentUserId)) });
  } catch (error) {
    console.error("Post list error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load posts." });
  }
}

export async function createUserPost(req, res) {
  try {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const visibility = req.body?.visibility === "private" ? "private" : "public";
    const collaborator = typeof req.body?.collaborator === "string" ? req.body.collaborator.trim().slice(0, 100) : "";
    const media = req.body?.media || null;
    if (text.length > 2000 || (!text && !media)) return res.status(400).json({ success: false, message: "Write something or add a photo/video." });
    let config = null;
    if (media) {
      config = cloudinaryConfig();
      const mediaError = validateMedia(media, String(req.auth.userId), config);
      if (mediaError) return res.status(400).json({ success: false, message: mediaError });
    }
    const author = await User.findOne({ _id: req.auth.userId, isVerified: true }).select(POST_USER_FIELDS);
    if (!author) return res.status(403).json({ success: false, message: "Your account session is no longer active." });
    const created = await UserPost.create({ user: author._id, text, collaborator, visibility, media: mediaRecord(media) });
    const post = created.toObject();
    post.user = author.toObject();
    return res.status(201).json({ success: true, post: postSummary(post, req.auth.userId) });
  } catch (error) {
    console.error("Create post error:", error.code || error.message);
    return res.status(error.message.includes("Cloudinary") ? 503 : 500).json({ success: false, message: error.message.includes("Cloudinary") ? "Media uploads are not configured yet." : "Could not publish post." });
  }
}

export async function updateUserPost(req, res) {
  try {
    const post = await UserPost.findOne({ _id: req.params.postId, user: req.auth.userId });
    if (!post) return res.status(404).json({ success: false, message: "Your post was not found." });
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : post.text;
    const visibility = req.body?.visibility === "private" ? "private" : req.body?.visibility === "public" ? "public" : post.visibility;
    if (text.length > 2000 || (!text && !post.media)) return res.status(400).json({ success: false, message: "A post needs text or media." });
    post.text = text;
    post.visibility = visibility;
    if (typeof req.body?.collaborator === "string") post.collaborator = req.body.collaborator.trim().slice(0, 100);
    await post.save();
    await post.populate("user", POST_USER_FIELDS);
    return res.json({ success: true, post: postSummary(post.toObject(), req.auth.userId) });
  } catch (error) {
    console.error("Update post error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update post." });
  }
}

async function destroyCloudinaryMedia(media, config) {
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { invalidate: true, public_id: media.publicId, timestamp };
  const form = new URLSearchParams({
    ...Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])),
    api_key: config.apiKey,
    signature: signCloudinaryParams(params, config.apiSecret),
  });
  const response = await fetch(`https://api.cloudinary.com/v1_1/${config.cloudName}/${media.resourceType}/destroy`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const result = await response.json().catch(() => ({}));
  return response.ok && ["ok", "not found"].includes(result.result);
}

export async function deleteUserPost(req, res) {
  try {
    const post = await UserPost.findOne({ _id: req.params.postId, user: req.auth.userId });
    if (!post) return res.status(404).json({ success: false, message: "Your post was not found." });
    if (post.media) {
      const config = cloudinaryConfig();
      const removed = await destroyCloudinaryMedia(post.media, config);
      if (!removed) return res.status(502).json({ success: false, message: "Could not remove the post media. Please try again." });
    }
    await post.deleteOne();
    return res.json({ success: true, id: String(post._id) });
  } catch (error) {
    console.error("Delete post error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not delete post." });
  }
}
