import AdminDashboard, { DEFAULT_ATTENTION_MESSAGES } from "../model/adminDashboardSchema.js";

function initialMessages() {
  return DEFAULT_ATTENTION_MESSAGES.map((text, index) => ({ id: `default-${index + 1}`, text, enabled: true }));
}

function serializeMessages(messages) {
  return (messages || []).map((message, index) => ({
    id: String(message._id || `message-${index + 1}`),
    text: message.text,
    enabled: message.enabled !== false,
  }));
}

export async function getPublicAttention(_req, res) {
  try {
    const config = await AdminDashboard.findOne({ key: "main" }).select("attentionMessages").lean();
    const messages = config?.attentionMessages === undefined
      ? initialMessages()
      : serializeMessages(config.attentionMessages).filter((message) => message.enabled).map(({ text }) => text);
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, messages });
  } catch (error) {
    console.error("Attention messages read failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load attention messages." });
  }
}

export async function getAdminAttention(_req, res) {
  try {
    const config = await AdminDashboard.findOne({ key: "main" }).select("attentionMessages").lean();
    const messages = config?.attentionMessages === undefined ? initialMessages() : serializeMessages(config.attentionMessages);
    return res.json({ success: true, messages });
  } catch (error) {
    console.error("Admin attention messages read failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load attention messages." });
  }
}

export async function updateAdminAttention(req, res) {
  const { messages } = req.body || {};
  if (!Array.isArray(messages) || messages.length > 20 || messages.some((message) =>
    !message || typeof message.text !== "string" || !message.text.trim() || message.text.trim().length > 240 || typeof message.enabled !== "boolean"
  )) {
    return res.status(400).json({ success: false, message: "Add up to 20 messages, each no longer than 240 characters." });
  }

  try {
    const config = await AdminDashboard.findOneAndUpdate(
      { key: "main" },
      { $set: { attentionMessages: messages.map(({ text, enabled }) => ({ text: text.trim(), enabled })), updatedBy: req.auth.userId } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    ).select("attentionMessages").lean();
    return res.json({ success: true, messages: serializeMessages(config.attentionMessages) });
  } catch (error) {
    console.error("Admin attention messages update failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not save attention messages." });
  }
}
