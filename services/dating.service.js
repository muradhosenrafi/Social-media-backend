import mongoose from "mongoose";
import { DatingPost, DatingRequest, Payment, User } from "../model/index.js";
import { createNotification } from "../controllers/notificationControllers.js";
import { cloudinaryConfig, mediaRecord, validateMedia } from "../controllers/userPostControllers.js";

const AUTHOR_FIELDS = "username firstName lastName avatar profileImage identityVerified accountType location";

function serviceError(message, status = 400) {
  return Object.assign(new Error(message), { httpStatus: status });
}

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
  const requester =
    reqDoc.requester && typeof reqDoc.requester === "object" && reqDoc.requester.username
      ? buildUserSummary(reqDoc.requester)
      : { id: String(reqDoc.requester) };
  return {
    id: String(reqDoc._id),
    postId: String(reqDoc.post),
    status: reqDoc.status,
    budget: reqDoc.budgetSnapshot ?? null,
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

  const myReq = postRequests.find(
    (item) => String(item.requester?._id || item.requester) === String(currentUserId),
  );
  const myRequestStatus = !myReq || myReq.status === "rejected" ? "none" : myReq.status;
  const incomingRequests = isOwner
    ? postRequests.filter((item) => item.status === "pending").map(serializeRequest)
    : [];
  const acceptedReq = postRequests.find(
    (item) =>
      item.status === "accepted" &&
      (isOwner || String(item.requester?._id || item.requester) === String(currentUserId)),
  );

  let uiStatus = "none";
  if (acceptedReq) uiStatus = "accepted";
  else if (isOwner && incomingRequests.length > 0) uiStatus = "incoming";
  else if (!isOwner && myRequestStatus === "pending") uiStatus = "pending";

  const likes = Array.isArray(post.likes) ? post.likes : [];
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
    likedByMe: likes.some((id) => String(id) === String(currentUserId)),
    commentCount: comments.length,
    comments: comments.slice(-20).map((item) => ({
      id: String(item._id),
      text: item.text,
      createdAt: item.createdAt,
      user:
        item.user && typeof item.user === "object" && item.user.username
          ? buildUserSummary(item.user)
          : { id: String(item.user), name: "সদস্য", username: "" },
    })),
    shareCount: post.shareCount || 0,
    myRequest: myReq ? { id: String(myReq._id), status: myRequestStatus } : null,
    incomingRequests,
    acceptedRequest: acceptedReq ? serializeRequest(acceptedReq) : null,
    acceptedOwner: acceptedReq ? buildUserSummary(author) : null,
    acceptedRequester: acceptedReq?.requester && typeof acceptedReq.requester === "object" ? buildUserSummary(acceptedReq.requester) : null,
    acceptedClient: acceptedReq ? (userRole(author) === "client" ? buildUserSummary(author) : (acceptedReq.requester && typeof acceptedReq.requester === "object" ? buildUserSummary(acceptedReq.requester) : null)) : null,
    acceptedPartner: acceptedReq ? (userRole(author) === "partner" ? buildUserSummary(author) : (acceptedReq.requester && typeof acceptedReq.requester === "object" ? buildUserSummary(acceptedReq.requester) : null)) : null,
    uiStatus,
  };
}

async function getPendingCount(userId) {
  return DatingRequest.countDocuments({
    $or: [{ owner: userId }, { requester: userId }],
    status: "pending",
  });
}

export async function listDatingPosts({ userId, accountType, tab, page, limit }) {
  const oppositeRole = accountType === "client" ? "partner" : "client";
  let filter = {
    status: "active",
    $or: [{ audience: "public" }, { audience: "private", author: userId }],
  };
  let oppositeUsers = [];

  if (tab === "all") {
    const roleFilter = oppositeRole === "client" ? { $in: ["client", null] } : "partner";
    const oppUserDocs = await User.find({
      _id: { $ne: userId },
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
    filter = { status: "active", audience: "public", author: { $in: oppUserDocs.map((u) => u._id) } };
  } else if (tab === "req" || tab === "conf") {
    const targetStatus = tab === "req" ? "pending" : "accepted";
    const matchingRequests = await DatingRequest.find({
      $or: [{ owner: userId }, { requester: userId }],
      status: targetStatus,
    })
      .select("post")
      .lean();
    const postIds = [...new Set(matchingRequests.map((item) => String(item.post)))].map(
      (id) => new mongoose.Types.ObjectId(id),
    );
    filter = { status: "active", _id: { $in: postIds } };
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
    getPendingCount(userId),
  ]);

  const visiblePostIds = posts.map((post) => post._id);
  const relatedRequests = visiblePostIds.length
    ? await DatingRequest.find({
        post: { $in: visiblePostIds },
        $or: [{ owner: userId }, { requester: userId }],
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

  const pages = Math.max(1, Math.ceil(total / limit));
  return {
    tab,
    role: accountType,
    pendingCount,
    posts: posts
      .filter((post) => post.author)
      .map((post) => serializePost(post, userId, accountType, requestsByPost)),
    oppositeUsers: tab === "all" && page === 1 ? oppositeUsers : [],
    pagination: { page, limit, total, pages, hasMore: page < pages },
  };
}

export async function createDatingPost({ userId, accountType, payload }) {
  let validMedia = null;
  if (payload.media) {
    const config = cloudinaryConfig();
    const mediaError = validateMedia(payload.media, String(userId), config);
    if (mediaError) {
      throw serviceError("ছবি বা ভিডিও যাচাই করা যায়নি। আবার আপলোড করুন।", 400);
    }
    validMedia = mediaRecord(payload.media);
  }

  const created = await DatingPost.create({
    author: userId,
    title: payload.title,
    text: payload.text,
    budget: payload.budget,
    duration: payload.duration,
    location: payload.location,
    audience: payload.audience,
    status: "active",
    media: validMedia,
  });

  const populated = await DatingPost.findById(created._id).populate("author", AUTHOR_FIELDS).lean();
  return serializePost(populated, userId, accountType, new Map());
}

export async function sendDatingRequest({ postId, requesterId, requesterRole, requesterUser }) {
  const post = await DatingPost.findOne({ _id: postId, status: "active" }).populate(
    "author",
    AUTHOR_FIELDS,
  );
  if (!post || !post.author) throw serviceError("পোস্টটি পাওয়া যায়নি।", 404);

  const ownerId = String(post.author._id);
  if (String(requesterId) === ownerId) {
    throw serviceError("নিজের পোস্টে রিকোয়েস্ট পাঠানো যাবে না।", 400);
  }
  if (userRole(post.author) === requesterRole) {
    throw serviceError(
      "একই রোলের পোস্টে রিকোয়েস্ট পাঠানো যাবে না। শুধুমাত্র বিপরীত রোলের পোস্টে রিকোয়েস্ট পাঠান।",
      403,
    );
  }

  let reqDoc = await DatingRequest.findOne({ post: post._id, requester: requesterId });
  if (reqDoc) {
    if (reqDoc.status === "pending") {
      throw serviceError("আপনি ইতিমধ্যে এই পোস্টে রিকোয়েস্ট পাঠিয়েছেন।", 409);
    }
    if (reqDoc.status === "accepted") {
      throw serviceError("এই পোস্টে আপনার রিকোয়েস্ট ইতিমধ্যে কনফার্ম হয়েছে।", 409);
    }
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

  await createNotification({
    recipient: ownerId,
    actor: requesterId,
    type: "dating_request",
    title: "নতুন ডেটিং রিকোয়েস্ট",
    message: `${displayName(requesterUser)} আপনার ডেটিং পোস্টে একটি রিকোয়েস্ট পাঠিয়েছেন।`,
    href: "/dating?tab=req",
    relatedDatingRequest: reqDoc._id,
  });

  return {
    pendingCount: await getPendingCount(requesterId),
    request: {
      id: String(reqDoc._id),
      postId: String(post._id),
      status: "pending",
      createdAt: reqDoc.createdAt,
    },
  };
}

export async function respondToDatingRequest({ requestId, ownerId, ownerUser, action }) {
  const reqDoc = await DatingRequest.findById(requestId);
  if (!reqDoc) throw serviceError("রিকোয়েস্টটি পাওয়া যায়নি।", 404);

  if (String(reqDoc.owner) !== String(ownerId)) {
    throw serviceError("শুধুমাত্র পোস্টের মালিক এই রিকোয়েস্ট গ্রহণ বা বাতিল করতে পারবেন।", 403);
  }
  if (reqDoc.status !== "pending") {
    throw serviceError("এই রিকোয়েস্টটি ইতিমধ্যে প্রক্রিয়া করা হয়েছে।", 409);
  }

  const nextStatus = action === "accept" ? "accepted" : "rejected";
  if (action === "accept") {
    if (await DatingRequest.exists({ post: reqDoc.post, status: "accepted", _id: { $ne: reqDoc._id } })) throw serviceError("এই পোস্টে ইতিমধ্যে অন্য একটি রিকোয়েস্ট গ্রহণ করা হয়েছে।", 409);
    const post = await DatingPost.findOneAndUpdate({ _id: reqDoc.post, acceptedDatingRequest: null }, { $set: { acceptedDatingRequest: reqDoc._id } }, { new: true }).select("budget").lean();
    if (!post || !Number.isFinite(Number(post.budget)) || Number(post.budget) <= 0) throw serviceError("পোস্টে payment price নির্ধারিত নেই।", 409);
    reqDoc.budgetSnapshot = Number(post.budget);
  }
  reqDoc.status = nextStatus;
  reqDoc.respondedAt = new Date();
  await reqDoc.save();

  const ownerName = displayName(ownerUser);
  await createNotification({
    recipient: reqDoc.requester,
    actor: ownerId,
    type: "dating_request",
    title: action === "accept" ? "ডেটিং রিকোয়েস্ট কনফার্ম হয়েছে" : "ডেটিং রিকোয়েস্ট বাতিল হয়েছে",
    message:
      action === "accept"
        ? `${ownerName} আপনার ডেটিং রিকোয়েস্ট গ্রহণ করেছেন।`
        : `${ownerName} আপনার ডেটিং রিকোয়েস্ট বাতিল করেছেন।`,
    href: action === "accept" ? "/dating?tab=conf" : "/dating?tab=home",
    relatedDatingRequest: reqDoc._id,
  });

  return {
    pendingCount: await getPendingCount(ownerId),
    request: {
      id: String(reqDoc._id),
      postId: String(reqDoc.post),
      status: nextStatus,
      uiStatus: action === "accept" ? "accepted" : "none",
    },
  };
}

export async function cancelAcceptedDatingRequest({ requestId, userId }) {
  const request = await DatingRequest.findOne({ _id: requestId, status: "accepted" }).populate("post", "title").lean();
  if (!request) throw serviceError("কনফার্মড রিকোয়েস্টটি পাওয়া যায়নি।", 404);
  const client = await User.findOne({ _id: { $in: [request.owner, request.requester] }, accountType: "client" }).select("_id").lean();
  if (!client || String(client._id) !== String(userId)) throw serviceError("শুধু ক্লায়েন্ট পেমেন্টের আগে এই রিকোয়েস্ট বাতিল করতে পারবেন।", 403);
  if (request.paymentStartedAt || await Payment.exists({ datingRequest: request._id })) throw serviceError("পেমেন্ট শুরু হওয়ার পর এখান থেকে বাতিল করা যাবে না। Issue report করে Admin review নিন।", 409);
  const updated = await DatingRequest.findOneAndUpdate({ _id: request._id, status: "accepted", paymentStartedAt: null }, { $set: { status: "cancelled", respondedAt: new Date() } }, { new: true });
  if (!updated) throw serviceError("রিকোয়েস্টটি ইতিমধ্যে আপডেট হয়েছে।", 409);
  await DatingPost.updateOne({ _id: request.post?._id || request.post, acceptedDatingRequest: request._id }, { $set: { acceptedDatingRequest: null } });
  await createNotification({ recipient: String(request.owner) === String(userId) ? request.requester : request.owner, actor: userId, type: "dating_request", title: "কনফার্মড রিকোয়েস্ট বাতিল হয়েছে", message: "ক্লায়েন্ট পেমেন্টের আগে কনফার্মড রিকোয়েস্টটি বাতিল করেছেন।", href: "/dating?tab=conf" });
  return { success: true, message: "পেমেন্টের আগে রিকোয়েস্ট বাতিল করা হয়েছে।" };
}

export async function toggleLikeDatingPost({ postId, userId }) {
  const post = await DatingPost.findOne({ _id: postId, status: "active" });
  if (!post) throw serviceError("পোস্টটি পাওয়া যায়নি।", 404);

  const userIdStr = String(userId);
  const idx = (post.likes || []).findIndex((id) => String(id) === userIdStr);
  let likedByMe;
  if (idx >= 0) {
    post.likes.splice(idx, 1);
    likedByMe = false;
  } else {
    post.likes.push(userId);
    likedByMe = true;
  }
  await post.save();
  return { likeCount: post.likes.length, likedByMe };
}

export async function addCommentToDatingPost({ postId, userId, user, text }) {
  const post = await DatingPost.findOne({ _id: postId, status: "active" });
  if (!post) throw serviceError("পোস্টটি পাওয়া যায়নি।", 404);

  post.comments.push({ user: userId, text, createdAt: new Date() });
  await post.save();
  const added = post.comments[post.comments.length - 1];
  return {
    commentCount: post.comments.length,
    comment: {
      id: String(added._id),
      text: added.text,
      createdAt: added.createdAt,
      user: buildUserSummary(user),
    },
  };
}

export async function incrementShareDatingPost({ postId }) {
  const post = await DatingPost.findOneAndUpdate(
    { _id: postId, status: "active" },
    { $inc: { shareCount: 1 } },
    { new: true },
  ).select("shareCount");
  if (!post) throw serviceError("পোস্টটি পাওয়া যায়নি।", 404);
  return { shareCount: post.shareCount || 0 };
}

export async function listUserDatingPayments({ userId, accountType, page, limit }) {
  const filter = { datingRequest: { $ne: null }, $or: [{ payer: userId }, { partner: userId }] };
  const [records, total, pendingCount] = await Promise.all([
    Payment.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("payer", "username firstName lastName avatar profileImage")
      .populate("partner", "username firstName lastName avatar profileImage")
      .populate({ path: "datingRequest", populate: [{ path: "post", select: "title budget duration location" }, { path: "owner", select: AUTHOR_FIELDS }, { path: "requester", select: AUTHOR_FIELDS }] })
      .lean(),
    Payment.countDocuments(filter),
    getPendingCount(userId),
  ]);

  const pages = Math.max(1, Math.ceil(total / limit));
  return {
    role: accountType,
    pendingCount,
    payments: records.map((item) => ({
      id: String(item._id),
      bookingReference: item.bookingReference,
      datingRequestId: item.datingRequest ? String(item.datingRequest._id) : null,
      postId: item.datingRequest?.post ? String(item.datingRequest.post._id) : null,
      postTitle: item.datingRequest?.post?.title || "",
      postBudget: item.datingRequest?.post?.budget ?? null,
      client: item.datingRequest ? buildUserSummary(userRole(item.datingRequest.owner) === "client" ? item.datingRequest.owner : item.datingRequest.requester) : null,
      clientConfirmedAt: item.clientConfirmedAt || null,
      partnerConfirmedAt: item.partnerConfirmedAt || null,
      amount: item.amount,
      currency: item.currency || "BDT",
      method: item.method,
      provider: item.provider || "manual",
      providerTransactionId: item.providerTransactionId || null,
      status: item.status,
      refundReason: item.refundReason || "",
      refundRequestedAt: item.refundRequestedAt || null,
      commissionAmount: item.commissionAmount || 0,
      partnerAmount: item.partnerAmount || 0,
      payer: item.payer
        ? { id: String(item.payer._id), name: displayName(item.payer), username: item.payer.username, avatar: item.payer.avatar || item.payer.profileImage || null }
        : null,
      partner: item.partner
        ? { id: String(item.partner._id), name: displayName(item.partner), username: item.partner.username, avatar: item.partner.avatar || item.partner.profileImage || null }
        : null,
      createdAt: item.createdAt,
    })),
    pagination: { page, limit, total, pages, hasMore: page < pages },
  };
}
