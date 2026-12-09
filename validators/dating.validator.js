import mongoose from "mongoose";

const VALID_TABS = new Set(["home", "req", "all", "conf"]);

function validationError(message, status = 400) {
  return Object.assign(new Error(message), { httpStatus: status });
}

export function validatePaginationQuery(query = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(30, Math.max(1, Number.parseInt(query.limit, 10) || 10));
  return { page, limit };
}

export function validateListPostsQuery(query = {}) {
  const tab = String(query.tab || "home").trim();
  if (!VALID_TABS.has(tab)) {
    throw validationError("অবৈধ ট্যাব নির্বাচন করা হয়েছে।");
  }
  return { tab, ...validatePaginationQuery(query) };
}

export function validateCreatePostBody(body = {}) {
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 100) : "";
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const duration = typeof body.duration === "string" ? body.duration.trim().slice(0, 80) : "";
  const location = typeof body.location === "string" ? body.location.trim().slice(0, 100) : "";
  const audience = body.audience === "private" ? "private" : "public";
  const media = body.media || null;

  const rawBudget = body.budget;
  const budget =
    rawBudget === "" || rawBudget === null || rawBudget === undefined ? NaN : Number(rawBudget);
  if (!Number.isFinite(budget) || budget < 1 || budget > 100000000) {
    throw validationError("পোস্ট করার জন্য পেমেন্টের পরিমাণ (টাকা) অবশ্যই লিখতে হবে (সর্বনিম্ন ৳১)।");
  }
  if (text.length > 1500) {
    throw validationError("পোস্টের লেখা সর্বোচ্চ ১,৫০০ অক্ষরের মধ্যে হতে হবে।");
  }
  if (!text && !media) {
    throw validationError("পোস্টের লেখা লিখুন অথবা একটি ছবি যোগ করুন।");
  }

  return {
    title,
    text,
    budget: Math.round(budget),
    duration,
    location,
    audience,
    media,
  };
}

export function validatePostId(postId) {
  const value = String(postId || "");
  if (!mongoose.isValidObjectId(value)) {
    throw validationError("অবৈধ পোস্ট আইডি।");
  }
  return value;
}

export function validateRequestRespond(requestId, body = {}) {
  const id = String(requestId || "");
  if (!mongoose.isValidObjectId(id)) {
    throw validationError("অবৈধ রিকোয়েস্ট আইডি।");
  }
  const action = body?.action;
  if (!["accept", "reject"].includes(action)) {
    throw validationError("সঠিক অ্যাকশন ('accept' বা 'reject') নির্বাচন করুন।");
  }
  return { requestId: id, action };
}

export function validateCommentBody(postId, body = {}) {
  const id = validatePostId(postId);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 500) {
    throw validationError("১ থেকে ৫০০ অক্ষরের মধ্যে একটি মন্তব্য লিখুন।");
  }
  return { postId: id, text };
}
