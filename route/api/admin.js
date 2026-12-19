import express from "express";
import bcrypt from "bcryptjs";
import { timingSafeEqual } from "node:crypto";
import User from "../../model/userSchima.js";
import { createHash, randomBytes } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { sendPasswordResetEmail } from "../../utiles/passwordResetEmail.js";
import { requireSession, setSessionCookie } from "../../utiles/session.js";
import { requireAdmin } from "../../middlewars/requireAdmin.js";
import { getAdminSession, getDashboardOverview, listDashboardUsers, getDashboardSettings, updateDashboardSettings } from "../../controllers/adminDashboardControllers.js";
import { getAdminMemberDetail, getAdminVerificationDocuments, registerAdminNidFingerprint, reviewIdentityVerification } from "../../controllers/identityVerificationControllers.js";
import { getPaymentOverview, listAdminPayments, reviewAdminPayment, listAdminWithdrawals, reviewAdminWithdrawal, getCommissionSettings, updateCommissionSettings, listPaymentAuditLog } from "../../controllers/adminPaymentControllers.js";
import { listPartnerApplications, reviewPartnerApplication } from "../../controllers/partnerControllers.js";
import { listAdminTopUps, reviewTopUpRequest } from "../../controllers/walletControllers.js";
import { deleteAdminMember } from "../../controllers/adminUserDeletionController.js";

const router = express.Router();
const resetLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
const registerLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const financeActionLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const commissionLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });

function safeSecretMatch(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string" || !expected) return false;
  const actual = Buffer.from(provided);
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

router.post("/auth/register", registerLimiter, async (req, res) => {
  const { name, email, password, setupKey } = req.body || {};
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const configuredEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const configuredKey = process.env.ADMIN_SETUP_KEY;
  if (!configuredEmail || configuredEmail === "admin@example.com" || !configuredKey || configuredKey.length < 32 || configuredKey.startsWith("replace-with-")) return res.status(503).json({ success: false, message: "Admin registration is not configured on the server." });
  if (!safeSecretMatch(setupKey, configuredKey) || normalizedEmail !== configuredEmail) return res.status(403).json({ success: false, message: "Admin registration details are not valid." });
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 60 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || typeof password !== "string" || password.length < 10 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ success: false, message: "Enter your name, a valid email, and a password with at least 10 characters." });
  }
  try {
    if (await User.exists({ role: "admin" })) return res.status(409).json({ success: false, message: "Admin setup is already complete. Ask the existing admin to manage access." });
    if (await User.exists({ email: normalizedEmail })) return res.status(409).json({ success: false, message: "An account already exists for this email. Contact the administrator." });
    const usernameBase = normalizedEmail.split("@")[0].toLowerCase().replace(/[^a-z0-9._]/g, "").slice(0, 22) || "admin";
    const username = `${usernameBase}.${Date.now().toString(36)}`.slice(0, 30);
    const [firstName, ...lastParts] = name.trim().split(/\s+/);
    const user = await User.create({ username, firstName, lastName: lastParts.join(" ").slice(0, 30), email: normalizedEmail, password: await bcrypt.hash(password, 12), role: "admin", isVerified: true });
    setSessionCookie(res, user);
    return res.status(201).json({ success: true, user: { id: String(user._id), email: user.email, name: name.trim(), role: user.role } });
  } catch (error) {
    console.error("Admin registration failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not create the admin account." });
  }
});

router.post("/auth/login", loginLimiter, async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!email || !password) return res.status(400).json({ success: false, message: "Enter your email and password." });
  try {
    const user = await User.findOne({ email, role: "admin", isVerified: true }).select("+sessionVersion");
    if (!user || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ success: false, message: "Email or password is incorrect." });
    setSessionCookie(res, user);
    return res.json({ success: true, user: { id: String(user._id), email: user.email, name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username, role: user.role } });
  } catch (error) {
    console.error("Admin login failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not log in. Please try again." });
  }
});

router.post("/auth/forgot-password", resetLimiter, async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ success: false, message: "Enter a valid admin email address." });
  try {
    const admin = await User.findOne({ email, role: "admin", isVerified: true }).select("_id email").lean();
    if (admin) {
      const token = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      await User.updateOne({ _id: admin._id }, { $set: { resetTokenHash: tokenHash, resetTokenExpiresAt: new Date(Date.now() + 15 * 60 * 1000) } });
      const baseUrl = (process.env.DASHBOARD_URL || "http://localhost:5173").replace(/\/+$/, "");
      const resetUrl = new URL("/reset-password", baseUrl);
      resetUrl.hash = new URLSearchParams({ token }).toString();
      try { await sendPasswordResetEmail({ email: admin.email, resetUrl: resetUrl.toString() }); }
      catch (mailError) {
        await User.updateOne({ _id: admin._id, resetTokenHash: tokenHash }, { $unset: { resetTokenHash: "", resetTokenExpiresAt: "" } });
        console.error("Admin password reset email failed:", mailError.code || mailError.message);
        return res.status(502).json({ success: false, message: "Could not send the reset email. Check the server mail settings." });
      }
    }
    return res.json({ success: true, message: "If an admin account exists for this email, a reset link has been sent." });
  } catch (error) {
    console.error("Admin password reset request failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not process the password reset request." });
  }
});

router.get("/auth/me", requireSession, getAdminSession);
router.get("/overview", requireAdmin, getDashboardOverview);
router.get("/users/:userId/verification", requireAdmin, getAdminVerificationDocuments);
router.put("/users/:userId/verification/nid-fingerprint", requireAdmin, registerAdminNidFingerprint);
router.get("/users/:userId", requireAdmin, getAdminMemberDetail);
router.get("/users", requireAdmin, listDashboardUsers);
router.patch("/users/:userId/verification", requireAdmin, reviewIdentityVerification);
router.delete("/users/:userId", requireAdmin, financeActionLimiter, deleteAdminMember);
router.get("/settings", requireAdmin, getDashboardSettings);
router.put("/settings", requireAdmin, updateDashboardSettings);
router.get("/payments/overview", requireAdmin, getPaymentOverview);
router.get("/payments", requireAdmin, listAdminPayments);
router.patch("/payments/:paymentId/action", requireAdmin, financeActionLimiter, reviewAdminPayment);
router.get("/withdrawals", requireAdmin, listAdm
  
  inWithdrawals);
router.patch("/withdrawals/:withdrawalId/action", requireAdmin, financeActionLimiter, reviewAdminWithdrawal);
router.get("/commission-settings", requireAdmin, getCommissionSettings);
router.put("/commission-settings", requireAdmin, commissionLimiter, updateCommissionSettings);
router.get("/payment-audit", requireAdmin, listPaymentAuditLog);
router.get("/partners/applications", requireAdmin, listPartnerApplications);
router.patch("/partners/:profileId/review", requireAdmin, financeActionLimiter, reviewPartnerApplication);
router.get("/topups", requireAdmin, listAdminTopUps);
router.patch("/topups/:topUpId/review", requireAdmin, financeActionLimiter, reviewTopUpRequest);

export default router;
