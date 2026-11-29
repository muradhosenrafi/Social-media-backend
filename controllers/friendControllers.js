import mongoose from "mongoose";
import User from "../model/userSchima.js";
import UserFriend from "../model/userFriendSchema.js";
import Notification from "../model/notificationSchema.js";
import { createNotification } from "./notificationControllers.js";

const publicUserFields = "username firstName lastName avatar profileImage identityVerified";

function orderPair(firstId, secondId) {
  return String(firstId) < String(secondId)
    ? { userA: firstId, userB: secondId }
    : { userA: secondId, userB: firstId };
}

function summary(user) {
  if (!user) return null;
  return {
    id: String(user._id),
    username: user.username,
    name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username,
    avatar: user.avatar || user.profileImage || null,
    verified: user.identityVerified === true,
  };
}

function relationshipRecord(record, currentId) {
  const current = String(currentId);
  const other = String(record.userA?._id) === current ? record.userB : record.userA;
  return { requestId: String(record._id), user: summary(other), requestedBy: String(record.requestedBy), createdAt: record.createdAt };
}

export async function getFriendState(req, res) {
  try {
    const records = await UserFriend.find({
      $or: [{ userA: req.auth.userId }, { userB: req.auth.userId }],
      status: { $in: ["pending", "accepted"] },
    }).populate("userA", publicUserFields).populate("userB", publicUserFields).lean();
    const currentId = String(req.auth.userId);
    const friends = [];
    const incomingRequests = [];
    const outgoingRequests = [];
    for (const record of records) {
      const item = relationshipRecord(record, currentId);
      if (!item.user) continue;
      if (record.status === "accepted") friends.push(item);
      else if (item.requestedBy === currentId) outgoingRequests.push(item);
      else incomingRequests.push(item);
    }
    return res.json({ success: true, friends, incomingRequests, outgoingRequests });
  } catch (error) {
    console.error("Friend list error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load friend data." });
  }
}

export async function sendFriendRequest(req, res) {
  try {
    const senderId = String(req.auth.userId);
    const targetId = String(req.params.userId || "");
    if (!mongoose.Types.ObjectId.isValid(targetId)) return res.status(400).json({ success: false, message: "Invalid user." });
    if (senderId === targetId) return res.status(400).json({ success: false, message: "You cannot add yourself." });
    const target = await User.findOne({ _id: targetId, isVerified: true }).select("_id");
    if (!target) return res.status(404).json({ success: false, message: "User not found." });

    const pair = orderPair(senderId, targetId);
    const existing = await UserFriend.findOne(pair);
    if (existing?.status === "accepted") return res.status(409).json({ success: false, message: "You are already friends." });
    if (existing?.status === "pending") {
      return res.status(409).json({ success: false, message: existing.requestedBy.toString() === senderId ? "Friend request is already pending." : "This user already sent you a request." });
    }

    let requestRecord;
    if (existing) {
      existing.status = "pending";
      existing.requestedBy = senderId;
      existing.respondedAt = null;
      requestRecord = await existing.save();
    } else {
      requestRecord = await UserFriend.create({ ...pair, requestedBy: senderId, status: "pending" });
    }
    const sender = await User.findById(senderId).select("username firstName lastName").lean();
    const senderName = [sender?.firstName, sender?.lastName].filter(Boolean).join(" ") || sender?.username || "Someone";
    await createNotification({
      recipient: targetId,
      actor: senderId,
      type: "friend_request",
      title: "New friend request",
      message: `${senderName} sent you a friend request.`,
      href: `/profile/${encodeURIComponent(sender?.username || "")}`,
      relatedRequest: requestRecord._id,
    });
    return res.status(201).json({ success: true, message: "Friend request sent." });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: "A friend request already exists." });
    console.error("Send friend request error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not send friend request." });
  }
}

export async function respondToFriendRequest(req, res) {
  try {
    const requestId = String(req.params.requestId || "");
    const action = req.body?.action;
    if (!mongoose.Types.ObjectId.isValid(requestId) || !["accept", "decline"].includes(action)) {
      return res.status(400).json({ success: false, message: "Invalid friend request action." });
    }
    const record = await UserFriend.findOne({ _id: requestId, status: "pending" });
    if (!record) return res.status(404).json({ success: false, message: "Pending request not found." });
    if (String(record.requestedBy) === String(req.auth.userId)) {
      return res.status(403).json({ success: false, message: "You cannot respond to your own request." });
    }
    const pairIds = [String(record.userA), String(record.userB)];
    if (!pairIds.includes(String(req.auth.userId))) return res.status(403).json({ success: false, message: "Not allowed." });
    record.status = action === "accept" ? "accepted" : "declined";
    record.respondedAt = new Date();
    await record.save();
    await Notification.deleteOne({ recipient: req.auth.userId, relatedRequest: record._id });
    return res.json({ success: true, message: action === "accept" ? "Friend request accepted." : "Friend request declined." });
  } catch (error) {
    console.error("Respond to friend request error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update friend request." });
  }
}

export async function cancelFriendRequest(req, res) {
  try {
    const requestId = String(req.params.requestId || "");
    if (!mongoose.Types.ObjectId.isValid(requestId)) return res.status(400).json({ success: false, message: "Invalid friend request." });
    const result = await UserFriend.deleteOne({ _id: requestId, status: "pending", requestedBy: req.auth.userId });
    if (!result.deletedCount) return res.status(404).json({ success: false, message: "Your pending request was not found." });
    await Notification.deleteOne({ relatedRequest: requestId, recipient: { $ne: req.auth.userId } });
    return res.json({ success: true, message: "Friend request cancelled." });
  } catch (error) {
    console.error("Cancel friend request error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not cancel friend request." });
  }
}

export async function removeFriend(req, res) {
  try {
    const targetId = String(req.params.userId || "");
    if (!mongoose.Types.ObjectId.isValid(targetId) || targetId === String(req.auth.userId)) {
      return res.status(400).json({ success: false, message: "Invalid friend." });
    }
    const result = await UserFriend.deleteOne({ ...orderPair(req.auth.userId, targetId), status: "accepted" });
    if (!result.deletedCount) return res.status(404).json({ success: false, message: "Friend relationship not found." });
    return res.json({ success: true, message: "Friend removed." });
  } catch (error) {
    console.error("Remove friend error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not remove friend." });
  }
}
