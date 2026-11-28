import mongoose from "mongoose";
import DatingPost from "../model/datingPostSchema.js";
import User from "../model/userSchima.js";

function authorSummary(user) {
  return {
    id: String(user._id),
    username: user.username,
    name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username,
    avatar: user.avatar || user.profileImage || null,
    verified: user.identityVerified === true,
  };
}

function postSummary(post) {
  return {
    id: String(post._id),
    user: authorSummary(post.author),
    title: post.title,
    text: post.text,
    budget: post.budget,
    duration: post.duration,
    location: post.location,
    audience: post.audience,
    createdAt: post.createdAt,
  };
}

export async function createDatingPost(req, res) {
  try {
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const audience = req.body?.audience === "private" ? "private" : "public";
    const budget = req.body?.budget === "" || req.body?.budget == null ? null : Number(req.body.budget);
    if (!title || title.length > 100 || !text || text.length > 1500) {
      return res.status(400).json({ success: false, message: "Add a title and details (up to 100 and 1,500 characters)." });
    }
    if (budget !== null && (!Number.isFinite(budget) || budget < 0)) {
      return res.status(400).json({ success: false, message: "Enter a valid budget." });
    }
    const author = await User.findOne({ _id: req.auth.userId, isVerified: true }).select("username firstName lastName avatar profileImage identityVerified");
    if (!author) return res.status(403).json({ success: false, message: "Verify your account before posting." });

    const post = await DatingPost.create({
      author: author._id,
      title,
      text,
      budget,
      duration: String(req.body?.duration || "").trim().slice(0, 80),
      location: String(req.body?.location || "").trim().slice(0, 100),
      audience,
      status: "active",
    });
    post.author = author;
    return res.status(201).json({ success: true, post: postSummary(post) });
  } catch (error) {
    console.error("Create dating post error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not publish dating post." });
  }
}

export async function listDatingPosts(req, res) {
  try {
    const currentUserId = String(req.auth.userId);
    const posts = await DatingPost.find({
      status: "active",
      $or: [{ audience: "public" }, { audience: "private", author: currentUserId }],
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate("author", "username firstName lastName avatar profileImage identityVerified")
      .lean();
    return res.json({ success: true, posts: posts.map(postSummary) });
  } catch (error) {
    console.error("Dating post list error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load dating posts." });
  }
}

export async function listDatingPosters(req, res) {
  try {
    const cursor = String(req.query.cursor || "");
    if (cursor && !mongoose.Types.ObjectId.isValid(cursor)) return res.status(400).json({ success: false, message: "Invalid page cursor." });
    const authorIds = await DatingPost.distinct("author", { status: "active", audience: "public" });
    const filter = { _id: { $in: authorIds, $ne: req.auth.userId }, isVerified: true };
    if (cursor) filter._id.$gt = new mongoose.Types.ObjectId(cursor);
    const rows = await User.find(filter)
      .select("username firstName lastName avatar profileImage identityVerified")
      .sort({ _id: 1 })
      .limit(6)
      .lean();
    const hasMore = rows.length > 5;
    const users = rows.slice(0, 5);
    return res.json({
      success: true,
      users: users.map((user) => ({ ...authorSummary(user), id: String(user._id) })),
      nextCursor: hasMore ? String(users[users.length - 1]._id) : null,
    });
  } catch (error) {
    console.error("Dating poster list error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load dating post authors." });
  }
}
