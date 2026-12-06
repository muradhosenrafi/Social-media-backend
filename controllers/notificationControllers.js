import mongoose from "mongoose";
import Notification from "../model/notificationSchema.js";

const ACTOR_FIELDS = "username firstName lastName avatar profileImage identityVerified";

export async function createNotification({ recipient, actor = null, type, title, message, href = null, relatedRequest = null, relatedDatingRequest = null }) {
  return Notification.create({ recipient, actor, type, title, message, href, relatedRequest, relatedDatingRequest });
}

function serialize(item) {
  const actor = item.actor;
  return {
    id: String(item._id), type: item.type, title: item.title, message: item.message,
    href: item.href, read: Boolean(item.readAt), createdAt: item.createdAt,
    actor: actor ? {
      username: actor.username,
      name: [actor.firstName, actor.lastName].filter(Boolean).join(" ") || actor.username,
      avatar: actor.avatar || actor.profileImage || null,
    } : null,
    requestId: item.relatedRequest ? String(item.relatedRequest) : null,
    datingRequestId: item.relatedDatingRequest ? String(item.relatedDatingRequest) : null,
  };
}

export async function listNotifications(req, res) {
  try {
    const notifications = await Notification.find({ recipient: req.auth.userId })
      .sort({ createdAt: -1 }).limit(100).populate("actor", ACTOR_FIELDS).lean();
    const unreadCount = await Notification.countDocuments({ recipient: req.auth.userId, readAt: null });
    return res.json({ success: true, notifications: notifications.map(serialize), unreadCount });
  } catch (error) {
    console.error("Notification list error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load notifications." });
  }
}

export async function markNotificationRead(req, res) {
  try {
    if (req.params.notificationId === "read-all") {
      await Notification.updateMany({ recipient: req.auth.userId, readAt: null }, { $set: { readAt: new Date() } });
      return res.json({ success: true });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.notificationId)) return res.status(400).json({ success: false, message: "Invalid notification." });
    const result = await Notification.updateOne({ _id: req.params.notificationId, recipient: req.auth.userId, readAt: null }, { $set: { readAt: new Date() } });
    if (!result.matchedCount) return res.status(404).json({ success: false, message: "Notification not found." });
    return res.json({ success: true });
  } catch (error) {
    console.error("Mark notification read error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update notification." });
  }
}

export async function deleteNotification(req, res) {
  try {
    if (req.params.notificationId === "all") {
      await Notification.deleteMany({ recipient: req.auth.userId });
      return res.json({ success: true });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.notificationId)) return res.status(400).json({ success: false, message: "Invalid notification." });
    const result = await Notification.deleteOne({ _id: req.params.notificationId, recipient: req.auth.userId });
    if (!result.deletedCount) return res.status(404).json({ success: false, message: "Notification not found." });
    return res.json({ success: true });
  } catch (error) {
    console.error("Delete notification error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not delete notification." });
  }
}
