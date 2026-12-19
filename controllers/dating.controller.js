import {
  addCommentToDatingPost,
  cancelAcceptedDatingRequest,
  createDatingPost,
  incrementShareDatingPost,
  listDatingPosts,
  listUserDatingPayments,
  respondToDatingRequest,
  sendDatingRequest,
  toggleLikeDatingPost as toggleLikePostService,
} from "../services/index.js";
import {
  validateCommentBody,
  validateCreatePostBody,
  validateListPostsQuery,
  validatePaginationQuery,
  validatePostId,
  validateRequestRespond,
} from "../validators/index.js";

function handleError(res, error, fallbackMessage, duplicateMessage = null) {
  if (error?.httpStatus) {
    return res.status(error.httpStatus).json({ success: false, message: error.message });
  }
  if (error?.code === 11000 && duplicateMessage) {
    return res.status(409).json({ success: false, message: duplicateMessage });
  }
  if (error?.message?.includes("Cloudinary")) {
    return res.status(503).json({ success: false, message: "মিডিয়া আপলোড এখনো কনফিগার করা হয়নি।" });
  }
  console.error("Dating controller error:", error?.code || error?.message);
  return res.status(500).json({ success: false, message: fallbackMessage });
}

export async function listDatingDashboardPosts(req, res) {
  try {
    const { tab, page, limit } = validateListPostsQuery(req.query);
    const result = await listDatingPosts({
      userId: req.auth.userId,
      accountType: req.auth.accountType,
      tab,
      page,
      limit,
    });
    return res.set("Cache-Control", "private, no-store").json({ success: true, ...result });
  } catch (error) {
    return handleError(res, error, "ডেটিং পোস্ট লোড করা যায়নি।");
  }
}

export async function createDatingDashboardPost(req, res) {
  try {
    const payload = validateCreatePostBody(req.body);
    const post = await createDatingPost({
      userId: req.auth.userId,
      accountType: req.auth.accountType,
      payload,
    });
    return res.status(201).json({ success: true, message: "আপনার পোস্ট প্রকাশিত হয়েছে।", post });
  } catch (error) {
    return handleError(res, error, "পোস্ট প্রকাশ করা যায়নি। আবার চেষ্টা করুন।");
  }
}

export async function requestDatingPost(req, res) {
  try {
    const postId = validatePostId(req.params.id);
    const result = await sendDatingRequest({
      postId,
      requesterId: req.auth.userId,
      requesterRole: req.auth.accountType,
      requesterUser: req.auth.user,
    });
    return res.status(201).json({ success: true, message: "রিকোয়েস্ট পাঠানো হয়েছে।", ...result });
  } catch (error) {
    return handleError(
      res,
      error,
      "রিকোয়েস্ট পাঠানো যায়নি।",
      "আপনি ইতিমধ্যে এই পোস্টে রিকোয়েস্ট পাঠিয়েছেন।",
    );
  }
}

export async function respondDatingRequest(req, res) {
  try {
    const { requestId, action } = validateRequestRespond(req.params.id, req.body);
    const result = await respondToDatingRequest({
      requestId,
      ownerId: req.auth.userId,
      ownerUser: req.auth.user,
      action,
    });
    return res.json({
      success: true,
      message: action === "accept" ? "রিকোয়েস্ট কনফার্ম করা হয়েছে।" : "রিকোয়েস্ট বাতিল করা হয়েছে।",
      ...result,
    });
  } catch (error) {
    return handleError(res, error, "রিকোয়েস্ট আপডেট করা যায়নি।");
  }
}

export async function toggleLikeDatingPost(req, res) {
  try {
    const postId = validatePostId(req.params.id);
    const result = await toggleLikePostService({ postId, userId: req.auth.userId });
    return res.json({ success: true, ...result });
  } catch (error) {
    return handleError(res, error, "লাইক আপডেট করা যায়নি।");
  }
}

export async function commentDatingPost(req, res) {
  try {
    const { postId, text } = validateCommentBody(req.params.id, req.body);
    const result = await addCommentToDatingPost({
      postId,
      userId: req.auth.userId,
      user: req.auth.user,
      text,
    });
    return res.status(201).json({ success: true, ...result });
  } catch (error) {
    return handleError(res, error, "মন্তব্য যোগ করা যায়নি।");
  }
}

export async function shareDatingPost(req, res) {
  try {
    const postId = validatePostId(req.params.id);
    const result = await incrementShareDatingPost({ postId });
    return res.json({ success: true, ...result });
  } catch (error) {
    return handleError(res, error, "শেয়ার কাউন্ট আপডেট করা যায়নি।");
  }
}

export async function listDatingPayments(req, res) {
  try {
    const { page, limit } = validatePaginationQuery(req.query);
    const result = await listUserDatingPayments({
      userId: req.auth.userId,
      accountType: req.auth.accountType,
      page,
      limit,
    });
    return res.set("Cache-Control", "private, no-store").json({ success: true, ...result });
  } catch (error) {
    return handleError(res, error, "পেমেন্ট হিস্ট্রি লোড করা যায়নি।");
  }
}

export async function confirmDatingPayment(req, res) {
  return res.status(410).json({ success: false, message: "This legacy dating payment endpoint is disabled. Use an accepted booking and its wallet payment flow." });
}

export async function confirmDatingCompletion(req, res) {
  return res.status(410).json({ success: false, message: "This legacy completion endpoint is disabled. Confirm completion from the related booking instead." });
}

export async function cancelDatingPayment(req, res) {
  return res.status(410).json({ success: false, message: "This legacy cancellation endpoint is disabled. Use the booking cancellation or dispute flow." });
}

export async function cancelAcceptedDating(req, res) {
  try {
    const result = await cancelAcceptedDatingRequest({ requestId: req.params.id, userId: req.auth.userId });
    return res.json(result);
  } catch (error) {
    return handleError(res, error, "রিকোয়েস্ট বাতিল করা যায়নি।");
  }
}
