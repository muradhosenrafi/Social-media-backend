import User from "../model/userSchima.js";
import AdminDashboard from "../model/adminDashboardSchema.js";
import VerificationSubmission from "../model/verificationSubmissionSchema.js";
import PartnerProfile from "../model/partnerProfileSchema.js";

export async function getAdminSession(req, res) {
  try {
    const user = await User.findOne({ _id: req.auth.userId, role: "admin", isVerified: true }).select("email firstName lastName username role").lean();
    if (!user) return res.status(403).json({ success: false, message: "Admin access is required." });
    return res.json({ success: true, user: { id: String(user._id), email: user.email, name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username, role: user.role } });
  } catch (error) {
    console.error("Admin session lookup failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not check the admin session." });
  }
}

export async function getDashboardOverview(_req, res) {
  try {
    const [users, verifiedUsers, newUsers, recentUsers, settings, clients, partners, pendingPartners] = await Promise.all([
      User.countDocuments({ role: { $ne: "admin" } }),
      User.countDocuments({ role: { $ne: "admin" }, isVerified: true }),
      User.countDocuments({ role: { $ne: "admin" }, createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } }),
      User.find({ role: { $ne: "admin" } }).select("firstName lastName username email isVerified avatar profileImage createdAt").sort({ createdAt: -1 }).limit(10).lean(),
      AdminDashboard.findOne({ key: "main" }).lean(),
      User.countDocuments({ role: { $ne: "admin" }, accountType: { $ne: "partner" } }),
      User.countDocuments({ role: { $ne: "admin" }, accountType: "partner" }),
      PartnerProfile.countDocuments({ status: "pending" }),
    ]);
    return res.json({ success: true, stats: { users, verifiedUsers, newUsers, clients, partners, pendingPartners }, recentUsers: recentUsers.map((user) => ({ id: String(user._id), name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username, email: user.email || "", verified: user.isVerified, avatar: user.avatar || user.profileImage || null, createdAt: user.createdAt })), settings: settings || {} });
  } catch (error) {
    console.error("Admin overview failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load dashboard data." });
  }
}

export async function listDashboardUsers(req, res) {
  const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = 10;
  const baseFilter = { role: { $ne: "admin" } };
  if (query) {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const search = new RegExp(escaped, "i");
    baseFilter.$or = [{ email: search }, { username: search }, { firstName: search }, { lastName: search }];
  }
  const verification = req.query.verification;
  const filter = { ...baseFilter };
  if (verification === "verified") filter.identityVerified = true;
  if (verification === "unverified") filter.identityVerified = { $ne: true };
  try {
    const [users, filteredTotal, total, verified, unverified] = await Promise.all([
      User.find(filter).select("firstName lastName username email isVerified identityVerified avatar profileImage location createdAt").sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      User.countDocuments(filter),
      User.countDocuments(baseFilter),
      User.countDocuments({ ...baseFilter, identityVerified: true }),
      User.countDocuments({ ...baseFilter, identityVerified: { $ne: true } }),
    ]);
    const submissions = users.length ? await VerificationSubmission.find({ user: { $in: users.map((user) => user._id) } }).select("user status").lean() : [];
    const reviewStatuses = new Map(submissions.map((submission) => [String(submission.user), submission.status]));
    res.set("Cache-Control", "private, no-store");
    return res.json({ success: true, counts: { all: total, verified, unverified }, pagination: { page, pageSize, total: filteredTotal, pages: Math.max(1, Math.ceil(filteredTotal / pageSize)) }, users: users.map((user) => ({ id: String(user._id), name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username, username: user.username, email: user.email || "", emailVerified: user.isVerified === true, identityVerified: user.identityVerified === true, reviewStatus: reviewStatuses.get(String(user._id)) || "none", avatar: user.avatar || user.profileImage || null, location: user.location || null, createdAt: user.createdAt })) });
  } catch (error) {
    console.error("Admin user list failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load users." });
  }
}

export async function getDashboardSettings(_req, res) {
  try {
    const settings = await AdminDashboard.findOneAndUpdate({ key: "main" }, { $setOnInsert: { key: "main" } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
    return res.json({ success: true, settings });
  } catch (error) {
    console.error("Admin settings read failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load site settings." });
  }
}

export async function updateDashboardSettings(req, res) {
  const { siteName, maintenanceMode, maintenanceMessage, announcement } = req.body || {};
  if (typeof siteName !== "string" || !siteName.trim() || siteName.trim().length > 80 || typeof maintenanceMode !== "boolean" || typeof maintenanceMessage !== "string" || maintenanceMessage.length > 500 || typeof announcement !== "string" || announcement.length > 500) {
    return res.status(400).json({ success: false, message: "Please check the site settings and try again." });
  }
  try {
    const settings = await AdminDashboard.findOneAndUpdate({ key: "main" }, { $set: { siteName: siteName.trim(), maintenanceMode, maintenanceMessage: maintenanceMessage.trim(), announcement: announcement.trim(), updatedBy: req.auth.userId } }, { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }).lean();
    return res.json({ success: true, settings });
  } catch (error) {
    console.error("Admin settings update failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not save site settings." });
  }
}
