import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import DatingPost from "../model/datingPostSchema.js";
import DatingRequest from "../model/datingRequestSchema.js";
import Notification from "../model/notificationSchema.js";
import {
  createDatingDashboardPost,
  listDatingDashboardPosts,
  requestDatingPost,
  respondDatingRequest,
} from "../controllers/datingDashboardControllers.js";

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(key, value) {
      this.headers[key] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test("DatingRequest schema enforces status enum and unique compound index (post, requester)", async () => {
  const valid = new DatingRequest({
    post: new mongoose.Types.ObjectId(),
    requester: new mongoose.Types.ObjectId(),
    owner: new mongoose.Types.ObjectId(),
    status: "pending",
  });
  await assert.doesNotReject(valid.validate());

  const invalid = new DatingRequest({
    post: new mongoose.Types.ObjectId(),
    requester: new mongoose.Types.ObjectId(),
    owner: new mongoose.Types.ObjectId(),
    status: "invalid_status",
  });
  const err = await invalid.validate().then(() => null, (e) => e);
  assert.ok(err?.errors?.status);

  const indexes = DatingRequest.schema.indexes();
  const compound = indexes.find(
    ([fields, options]) => fields.post === 1 && fields.requester === 1 && options?.unique === true,
  );
  assert.ok(compound, "Expected unique compound index on (post, requester)");
});

test("DatingPost schema allows composer posts without title and supports likes/comments/media", async () => {
  const post = new DatingPost({
    author: new mongoose.Types.ObjectId(),
    text: "কফির জন্য দেখা করতে চাই",
    budget: 2000,
    likes: [new mongoose.Types.ObjectId()],
    comments: [{ user: new mongoose.Types.ObjectId(), text: "দারুণ আইডিয়া!" }],
    shareCount: 1,
  });
  await assert.doesNotReject(post.validate());
  assert.equal(post.title, "");
});

test("Notification schema supports dating_request type", async () => {
  const notification = new Notification({
    recipient: new mongoose.Types.ObjectId(),
    actor: new mongoose.Types.ObjectId(),
    type: "dating_request",
    title: "নতুন ডেটিং রিকোয়েস্ট",
    message: "কেউ আপনার পোস্টে রিকোয়েস্ট পাঠিয়েছেন।",
    relatedDatingRequest: new mongoose.Types.ObjectId(),
  });
  await assert.doesNotReject(notification.validate());
});

test("createDatingDashboardPost requires positive payment budget and returns Bangla error", async () => {
  const req = {
    auth: { userId: new mongoose.Types.ObjectId(), accountType: "client" },
    body: { text: "টেস্ট পোস্ট", budget: "" },
  };
  const res = mockRes();
  await createDatingDashboardPost(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
  assert.match(res.body.message, /পেমেন্ট/);
});

test("listDatingDashboardPosts rejects invalid tab with Bangla error", async () => {
  const req = {
    auth: { userId: new mongoose.Types.ObjectId(), accountType: "client" },
    query: { tab: "unknown" },
  };
  const res = mockRes();
  await listDatingDashboardPosts(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
  assert.match(res.body.message, /অবৈধ ট্যাব/);
});

test("requestDatingPost and respondDatingRequest reject invalid IDs/actions with Bangla errors", async () => {
  const req1 = {
    auth: { userId: new mongoose.Types.ObjectId(), accountType: "client" },
    params: { id: "not-an-object-id" },
  };
  const res1 = mockRes();
  await requestDatingPost(req1, res1);
  assert.equal(res1.statusCode, 400);
  assert.match(res1.body.message, /অবৈধ পোস্ট/);

  const req2 = {
    auth: { userId: new mongoose.Types.ObjectId(), accountType: "partner" },
    params: { id: new mongoose.Types.ObjectId().toString() },
    body: { action: "invalid" },
  };
  const res2 = mockRes();
  await respondDatingRequest(req2, res2);
  assert.equal(res2.statusCode, 400);
  assert.match(res2.body.message, /অ্যাকশন/);
});
