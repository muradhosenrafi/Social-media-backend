import mongoose from "mongoose";
import DatingPost from "../model/datingPostSchema.js";
import DatingRequest from "../model/datingRequestSchema.js";
import Payment from "../model/paymentSchema.js";
import User from "../model/userSchima.js";
import { createNotification } from "./notificationControllers.js";
import { cloudinaryConfig, mediaRecord, validateMedia } from "./userPostControllers.js";

const AUTHOR_FIELDS = "username firstName lastName avatar profileImage identityVerified accountType location";
const VALID_TABS = new Set(["home", "req", "all", "conf"]);

function displayName(user) {
  if (!user) return "সদস্য";
  return [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || "সদস্য";
}

function userRole(user) {
  return user?.accountType === "partner" ? "partner" : "client";
}

function buildUserSummary(user) {
  if (!user) return null;
  return {
    id: String(user._id),
    username: user.username,
    name: displayName(user),
    avatar: user.avatar || user.profileImage || null,
    verified: user.identityVerified === true,
    role: userRole(user),
    location: user.location || null,
  };
}

function serializeRequest(reqDoc) {
  const requester = reqDoc.requester && typeof reqDoc.requester === "object" && reqDoc.requester.username
    ? buildUserSummary(reqDoc.requester)
    : { id: String(reqDoc.requester) };
  return {
    id: String(reqDoc._id),
    postId: String(reqDoc.post),
    status: reqDoc.status,
    requester,
    createdAt: reqDoc.createdAt,
    respondedAt: reqDoc.respondedAt || null,
  };
}

function serializePost(post, currentUserId, myRole, requestsByPost) {
  const author = post.author;
  const authorId = String(author?._id || post.author);
  const isOwner = authorId === String(currentUserId);
  const authorRole = userRole(author);
  const postRequests = requestsByPost.get(String(post._id)) || [];

  const myReq = postRequests.find((item) => String(item.requester?._id || item.requester) === String(currentUserId));
  const myRequestStatus = !myReq || myReq.status === "rejected" ? "none" : myReq.status;
  const incomingRequests = isOwner
    ? postRequests.filter((item) => item.status === "pending").map(serializeRequest)
    : [];
  const acceptedReq = postRequests.find(
    (item) => item.status === "accepted" && (isOwner || String(item.requester?._id || item.requester) === String(currentUserId)),
  );

  let uiStatus = "none";
  if (acceptedReq) {
    uiStatus = "accepted";
  } else if (isOwner && incomingRequests.length > 0) {
    uiStatus = "incoming";
  } else if (!isOwner && myRequestStatus === "pending") {
    uiStatus = "pending";
  }

  const likes = Array.isArray(post.likes) ? post.likes : [];
  const likedByMe = likes.some((id) => String(id) === String(currentUserId));
  const comments = Array.isArray(post.comments) ? post.comments : [];

  return {
    id: String(post._id),
    title: post.title || "",
    text: post.text || "",
    budget: post.budget ?? null,
    duration: post.duration || "",
    location: post.location || "",
    audience: post.audience || "public",
    media: post.media || null,
    createdAt: post.createdAt,
    user: buildUserSummary(author),
    isOwner,
    canRequest: !isOwner && authorRole !== myRole,
    likeCount: likes.length,
    likedByMe,
    commentCount: comments.length,
    comments: comments.slice(-20).map((item) => ({
      id: String(item._id),
      text: item.text,
      createdAt: item.createdAt,
      user: item.user && typeof item.user === "object" && item.user.username
        ? buildUserSummary(item.user)
        : { id: String(item.user), name: "সদস্য", username: "" },
    })),
    shareCount: post.shareCount || 0,
    myRequest: myReq ? { id: String(myReq._id), status: myRequestStatus } : null,
    incomingRequests,
    acceptedRequest: acceptedReq ? serializeRequest(acceptedReq) : null,
    uiStatus,
  };
}

async function getPendingCount(userId) {
  return DatingRequest.countDocuments({
    $or: [{ owner: userId }, { requester: userId }],
    status: "pending",
  });
}

export async function listDatingDashboardPosts(req, res) {
  try {
    const tab = String(req.query.tab || "home").trim();
    if (!VALID_TABS.has(tab)) {
      return res.status(400).json({ success: false, message: "অবৈধ ট্যাব নির্বাচন করা হয়েছে।" });
    }

    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(30, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));
    const currentUserId = req.auth.userId;
    const myRole = req.auth.accountType;
    const oppositeRole = myRole === "client" ? "partner" : "client";

    const baseVisibility = {
      status: "active",
      $or: [{ audience: "public" }, { audience: "private", author: currentUserId }],
    };

    let filter = { ...baseVisibility };
    let oppositeUsers = [];

    if (tab === "all") {
      const roleFilter = oppositeRole === "client"
        ? { $in: ["client", null] }
        : "partner";
      const oppUserDocs = await User.find({
        _id: { $ne: currentUserId },
        role: "member",
        isVerified: true,
        identityVerified: true,
        accountType: roleFilter,
      })
        .select(AUTHOR_FIELDS)
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();

      oppositeUsers = oppUserDocs.map(buildUserSummary);
      const oppIds = oppUserDocs.map((u) => u._id);
      filter = {
        status: "active",
        audience: "public",
        author: { $in: oppIds },
      };
    } else if (tab === "req" || tab === "conf") {
      const targetStatus = tab === "req" ? "pending" : "accepted";
      const matchingRequests = await DatingRequest.find({
        $or: [{ owner: currentUserId }, { requester: currentUserId }],
        status: targetStatus,
      })
        .select("post")
        .lean();
      const postIds = [...new Set(matchingRequests.map((item) => String(item.post)))].map(
        (id) => new mongoose.Types.ObjectId(id),
      );
      filter = {
        status: "active",
        _id: { $in: postIds },
      };
    }

    const [posts, total, pendingCount] = await Promise.all([
      DatingPost.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("author", AUTHOR_FIELDS)
        .populate("comments.user", AUTHOR_FIELDS)
        .lean(),
      DatingPost.countDocuments(filter),
      getPendingCount(currentUserId),
    ]);

    const visiblePostIds = posts.map((post) => post._id);
    const relatedRequests = visiblePostIds.length
      ? await DatingRequest.find({
          post: { $in: visiblePostIds },
          $or: [{ owner: currentUserId }, { requester: currentUserId }],
        })
          .populate("requester", AUTHOR_FIELDS)
          .sort({ createdAt: -1 })
          .lean()
      : [];

    const requestsByPost = new Map();
    for (const reqDoc of relatedRequests) {
      const key = String(reqDoc.post);
      if (!requestsByPost.has(key)) requestsByPost.set(key, []);
      requestsByPost.get(key).push(reqDoc);
    }

    const serializedPosts = posts
      .filter((post) => post.author)
      .map((post) => serializePost(post, currentUserId, myRole, requestsByPost));

    const pages = Math.max(1, Math.ceil(total / limit));
    return res.set("Cache-Control", "private, no-store").json({
      success: true,
      tab,
      role: myRole,
      pendingCount,
      posts: serializedPosts,
      oppositeUsers: tab === "all" && page === 1 ? oppositeUsers : [],
      pagination: {
        page,
        limit,
        total,
        pages,
        hasMore: page < pages,
      },
    });
  } catch (error) {
    console.error("Dating dashboard list error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "ডেটিং পোস্ট লোড করা যায়নি।" });
  }
}

export async function createDatingDashboardPost(req, res) {
  try {
    const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 100) : "";
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const duration = typeof req.body?.duration === "string" ? req.body.duration.trim().slice(0, 80) : "";
    const location = typeof req.body?.location === "string" ? req.body.location.trim().slice(0, 100) : "";
    const audience = req.body?.audience === "private" ? "private" : "public";
    const media = req.body?.media || null;

    const rawBudget = req.body?.budget;
    const budget = rawBudget === "" || rawBudget === null || rawBudget === undefined ? NaN : Number(rawBudget);
    if (!Number.isFinite(budget) || budget < 1 || budget > 100000000) {
      return res.status(400).json({
        success: false,
        message: "পোস্ট করার জন্য পেমেন্টের পরিমাণ (টাকা) অবশ্যই লিখতে হবে (সর্বনিম্ন ৳১)।",
      });
    }

    if (text.length > 1500) {
      return res.status(400).json({
        success: false,
        message: "পোস্টের লেখা সর্বোচ্চ ১,৫০০ অক্ষরের মধ্যে হতে হবে।",
      });
    }
    if (!text && !media) {
      return res.status(400).json({
        success: false,
        message: "পোস্টের লেখা লিখুন অথবা একটি ছবি যোগ করুন।",
      });
    }

    let validMedia = null;
    if (media) {
      const config = cloudinaryConfig();
      const mediaError = validateMedia(media, String(req.auth.userId), config);
      if (mediaError) {
        return res.status(400).json({ success: false, message: "ছবি বা ভিডিও যাচাই করা যায়নি। আবার আপলোড করুন।" });
      }
      validMedia = mediaRecord(media);
    }

    const created = await DatingPost.create({
      author: req.auth.userId,
      title,
      text,
      budget: Math.round(budget),
      duration,
      location,
      audience,
      status: "active",
      media: validMedia,
    });

    const populated = await DatingPost.findById(created._id)
      .populate("author", AUTHOR_FIELDS)
      .lean();

    return res.status(201).json({
      success: true,
      message: "আপনার পোস্ট প্রকাশিত হয়েছে।",
      post: serializePost(populated, req.auth.userId, req.auth.accountType, new Map()),
    });
  } catch (error) {
    console.error("Dating dashboard create post error:", error.code || error.message);
    return res.status(error.message?.includes("Cloudinary") ? 503 : 500).json({
      success: false,
      message: error.message?.includes("Cloudinary")
        ? "মিডিয়া আপলোড এখনো কনফিগার করা হয়নি।"
        : "পোস্ট প্রকাশ করা যায়নি। আবার চেষ্টা করুন।",
    });
  }
}

export async function requestDatingPost(req, res) {
  const postId = String(req.params.id || "");
  if (!mongoose.isValidObjectId(postId)) {
    return res.status(400).json({ success: false, message: "অবৈধ পোস্ট আইডি।" });
  }

  try {
    const post = await DatingPost.findOne({ _id: postId, status: "active" })
      .populate("author", AUTHOR_FIELDS);
    if (!post || !post.author) {
      return res.status(404).json({ success: false, message: "পোস্টটি পাওয়া যায়নি।" });
    }

    const requesterId = String(req.auth.userId);
    const ownerId = String(post.author._id);
    if (requesterId === ownerId) {
      return res.status(400).json({ success: false, message: "নিজের পোস্টে রিকোয়েস্ট পাঠানো যাবে না।" });
    }

    const ownerRole = userRole(post.author);
    if (ownerRole === req.auth.accountType) {
      return res.status(403).json({
        success: false,
        message: "একই রোলের পোস্টে রিকোয়েস্ট পাঠানো যাবে না। শুধুমাত্র বিপরীত রোলের পোস্টে রিকোয়েস্ট পাঠান।",
      });
    }

    let reqDoc = await DatingRequest.findOne({ post: post._id, requester: requesterId });
    if (reqDoc) {
      if (reqDoc.status === "pending") {
        return res.status(409).json({ success: false, message: "আপনি ইতিমধ্যে এই পোস্টে রিকোয়েস্ট পাঠিয়েছেন।" });
      }
      if (reqDoc.status === "accepted") {
        return res.status(409).json({ success: false, message: "এই পোস্টে আপনার রিকোয়েস্ট ইতিমধ্যে কনফার্ম হয়েছে।" });
      }
      // rejected -> none -> pending
      reqDoc.status = "pending";
      reqDoc.respondedAt = null;
      await reqDoc.save();
    } else {
      reqDoc = await DatingRequest.create({
        post: post._id,
        requester: requesterId,
        owner: ownerId,
        status: "pending",
      });
    }

    const requesterName = displayName(req.auth.user);
    await createNotification({
      recipient: ownerId,
      actor: requesterId,
      type: "dating_request",
      title: "নতুন ডেটিং রিকোয়েস্ট",
      message: `${requesterName} আপনার ডেটিং পোস্টে একটি রিকোয়েস্ট পাঠিয়েছেন।`,
      href: "/dating?tab=req",
      relatedDatingRequest: reqDoc._id,
    });

    const pendingCount = await getPendingCount(requesterId);
    return res.status(201).json({
      success: true,
      message: "রিকোয়েস্ট পাঠানো হয়েছে।",
      pendingCount,
      request: {
        id: String(reqDoc._id),
        postId: String(post._id),
        status: "pending",
        createdAt: reqDoc.createdAt,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "আপনি ইতিমধ্যে এই পোস্টে রিকোয়েস্ট পাঠিয়েছেন।" });
    }
    console.error("Dating request error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "রিকোয়েস্ট পাঠানো যায়নি।" });
  }
}

export async function respondDatingRequest(req, res) {
  const requestId = String(req.params.id || "");
  const action = req.body?.action;

  if (!mongoose.isValidObjectId(requestId)) {
    return res.status(400).json({ success: false, message: "অবৈধ রিকোয়েস্ট আইডি।" });
  }
  if (!["accept", "reject"].includes(action)) {
    return res.status(400).json({ success: false, message: "সঠিক অ্যাকশন ('accept' বা 'reject') নির্বাচন করুন।" });
  }

  try {
    const reqDoc = await DatingRequest.findById(requestId);
    if (!reqDoc) {
      return res.status(404).json({ success: false, message: "রিকোয়েস্টটি পাওয়া যায়নি।" });
    }

    const currentUserId = String(req.auth.userId);
    if (String(reqDoc.owner) !== currentUserId) {
      return res.status(403).json({
        success: false,
        message: "শুধুমাত্র পোস্টের মালিক এই রিকোয়েস্ট গ্রহণ বা বাতিল করতে পারবেন।",
      });
    }

    if (reqDoc.status !== "pending") {
      return res.status(409).json({
        success: false,
        message: "এই রিকোয়েস্টটি ইতিমধ্যে প্রক্রিয়া করা হয়েছে।",
      });
    }

    const nextStatus = action === "accept" ? "accepted" : "rejected";
    reqDoc.status = nextStatus;
    reqDoc.respondedAt = new Date();
    await reqDoc.save();

    const ownerName = displayName(req.auth.user);
    await createNotification({
      recipient: reqDoc.requester,
      actor: currentUserId,
      type: "dating_request",
      title: action === "accept" ? "ডেটিং রিকোয়েস্ট কনফার্ম হয়েছে" : "ডেটিং রিকোয়েস্ট বাতিল হয়েছে",
      message: action === "accept"
        ? `${ownerName} আপনার ডেটিং রিকোয়েস্ট গ্রহণ করেছেন।`
        : `${ownerName} আপনার ডেটিং রিকোয়েস্ট বাতিল করেছেন।`,
      href: action === "accept" ? "/dating?tab=conf" : "/dating?tab=home",
      relatedDatingRequest: reqDoc._id,
    });

    const pendingCount = await getPendingCount(currentUserId);
    return res.json({
      success: true,
      message: action === "accept" ? "রিকোয়েস্ট কনফার্ম করা হয়েছে।" : "রিকোয়েস্ট বাতিল করা হয়েছে।",
      pendingCount,
      request: {
        id: String(reqDoc._id),
        postId: String(reqDoc.post),
        status: nextStatus,
        uiStatus: action === "accept" ? "accepted" : "none",
      },
    });
  } catch (error) {
    console.error("Dating request respond error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "রিকোয়েস্ট আপডেট করা যায়নি।" });
  }
}

export async function toggleLikeDatingPost(req, res) {
  const postId = String(req.params.id || "");
  if (!mongoose.isValidObjectId(postId)) {
    return res.status(400).json({ success: false, message: "অবৈধ পোস্ট আইডি।" });
  }
  try {
    const post = await DatingPost.findOne({ _id: postId, status: "active" });
    if (!post) return res.status(404).json({ success: false, message: "পোস্টটি পাওয়া যায়নি।" });
    const userIdStr = String(req.auth.userId);
    const idx = (post.likes || []).findIndex((id) => String(id) === userIdStr);
    let likedByMe;
    if (idx >= 0) {
      post.likes.splice(idx, 1);
      likedByMe = false;
    } else {
      post.likes.push(req.auth.userId);
      likedByMe = true;
    }
    await post.save();
    return res.json({ success: true, likeCount: post.likes.length, likedByMe });
  } catch (error) {
    console.error("Dating like error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "লাইক আপডেট করা যায়নি।" });
  }
}

export async function commentDatingPost(req, res) {
  const postId = String(req.params.id || "");
  if (!mongoose.isValidObjectId(postId)) {
    return res.status(400).json({ success: false, message: "অবৈধ পোস্ট আইডি।" });
  }
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text || text.length > 500) {
    return res.status(400).json({ success: false, message: "১ থেকে ৫০০ অক্ষরের মধ্যে একটি মন্তব্য লিখুন।" });
  }
  try {
    const post = await DatingPost.findOne({ _id: postId, status: "active" });
    if (!post) return res.status(404).json({ success: false, message: "পোস্টটি পাওয়া যায়নি।" });
    post.comments.push({ user: req.auth.userId, text, createdAt: new Date() });
    await post.save();
    const added = post.comments[post.comments.length - 1];
    return res.status(201).json({
      success: true,
      commentCount: post.comments.length,
      comment: {
        id: String(added._id),
        text: added.text,
        createdAt: added.createdAt,
        user: buildUserSummary(req.auth.user),
      },
    });
  } catch (error) {
    console.error("Dating comment error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "মন্তব্য যোগ করা যায়নি।" });
  }
}

export async function shareDatingPost(req, res) {
  const postId = String(req.params.id || "");
  if (!mongoose.isValidObjectId(postId)) {
    return res.status(400).json({ success: false, message: "অবৈধ পোস্ট আইডি।" });
  }
  try {
    const post = await DatingPost.findOneAndUpdate(
      { _id: postId, status: "active" },
      { $inc: { shareCount: 1 } },
      { new: true },
    ).select("shareCount");
    if (!post) return res.status(404).json({ success: false, message: "পোস্টটি পাওয়া যায়নি।" });
    return res.json({ success: true, shareCount: post.shareCount || 0 });
  } catch (error) {
    console.error("Dating share error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "শেয়ার কাউন্ট আপডেট করা যায়নি।" });
  }
}

export async function listDatingPayments(req, res) {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(30, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));
    const currentUserId = req.auth.userId;
    const filter = { $or: [{ payer: currentUserId }, { partner: currentUserId }] };

    const [records, total, pendingCount] = await Promise.all([
      Payment.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("payer", "username firstName lastName avatar profileImage")
        .populate("partner", "username firstName lastName avatar profileImage")
        .lean(),
      Payment.countDocuments(filter),
      getPendingCount(currentUserId),
    ]);

    const pages = Math.max(1, Math.ceil(total / limit));
    return res.set("Cache-Control", "private, no-store").json({
      success: true,
      role: req.auth.accountType,
      pendingCount,
      payments: records.map((item) => ({
        id: String(item._id),
        bookingReference: item.bookingReference,
        amount: item.amount,
        currency: item.currency || "BDT",
        method: item.method,
        provider: item.provider || "manual",
        providerTransactionId: item.providerTransactionId || null,
        status: item.status,
        commissionAmount: item.commissionAmount || 0,
        partnerAmount: item.partnerAmount || 0,
        payer: item.payer ? { id: String(item.payer._id), name: displayName(item.payer), username: item.payer.username } : null,
        partner: item.partner ? { id: String(item.partner._id), name: displayName(item.partner), username: item.partner.username } : null,
        createdAt: item.createdAt,
      })),
      pagination: { page, limit, total, pages, hasMore: page < pages },
    });
  } catch (error) {
    console.error("Dating payment history error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "পেমেন্ট হিস্ট্রি লোড করা যায়নি।" });
  }
}
