import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import User from "../model/userSchima.js";
import passwordRegex from "../utiles/passwordRegex.js";
import { clearSessionCookie, setSessionCookie } from "../utiles/session.js";
import { authenticatorUri, decryptTotpSecret, encryptTotpSecret, generateTotpSecret, verifyTotp } from "../utiles/totp.js";

export async function getSecuritySettings(req, res) {
  try {
    const user = await User.findOne({ _id: req.auth.userId, role: "member", isVerified: true }).select("twoFactorEnabled +twoFactorSecret").lean();
    if (!user) return res.status(404).json({ success: false, message: "Member account not found." });
    res.set("Cache-Control", "private, no-store");
    return res.json({ success: true, twoFactorEnabled: user.twoFactorEnabled === true, twoFactorMethod: user.twoFactorSecret ? "authenticator" : user.twoFactorEnabled ? "email" : null });
  } catch (error) {
    console.error("Security settings lookup failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load security settings." });
  }
}

export async function changePassword(req, res) {
  const { currentPassword, newPassword, confirmPassword } = req.body || {};
  if (typeof currentPassword !== "string" || !currentPassword || typeof newPassword !== "string" || !passwordRegex(newPassword)) {
    return res.status(400).json({ success: false, message: "Use a new password with 8–64 characters, at least one letter and one number." });
  }
  if (newPassword !== confirmPassword) return res.status(400).json({ success: false, message: "New password and confirmation do not match." });
  try {
    const user = await User.findOne({ _id: req.auth.userId, role: "member", isVerified: true }).select("+password +sessionVersion");
    if (!user) return res.status(404).json({ success: false, message: "Member account not found." });
    if (!(await bcrypt.compare(currentPassword, user.password))) return res.status(400).json({ success: false, message: "Current password is incorrect." });
    if (await bcrypt.compare(newPassword, user.password)) return res.status(400).json({ success: false, message: "Choose a password different from your current password." });
    user.password = await bcrypt.hash(newPassword, 12);
    user.sessionVersion = randomUUID();
    user.loginOtpHash = undefined;
    user.loginOtpExpiresAt = undefined;
    user.loginOtpAttempts = 0;
    await user.save();
    setSessionCookie(res, user);
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, message: "Password updated. Other device sessions have been signed out." });
  } catch (error) {
    console.error("Password change failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update the password." });
  }
}

export async function updateTwoFactor(req, res) {
  const enabled = req.body?.enabled;
  const currentPassword = req.body?.currentPassword;
  if (typeof enabled !== "boolean" || typeof currentPassword !== "string" || !currentPassword) {
    return res.status(400).json({ success: false, message: "Confirm your current password and choose whether to enable two-step verification." });
  }
  try {
    const user = await User.findOne({ _id: req.auth.userId, role: "member", isVerified: true }).select("+password twoFactorEnabled +twoFactorSecret +twoFactorPendingSecret +twoFactorPendingExpiresAt +twoFactorLastCounter +loginOtpHash +loginOtpExpiresAt +loginOtpAttempts");
    if (!user) return res.status(404).json({ success: false, message: "Member account not found." });
    if (!(await bcrypt.compare(currentPassword, user.password))) return res.status(400).json({ success: false, message: "Current password is incorrect." });
    if (enabled) return res.status(409).json({ success: false, message: "Set up and verify an authenticator app before turning on two-step verification." });
    user.twoFactorEnabled = enabled;
    user.twoFactorSecret = undefined;
    user.twoFactorPendingSecret = undefined;
    user.twoFactorPendingExpiresAt = undefined;
    user.twoFactorLastCounter = undefined;
    user.loginOtpHash = undefined;
    user.loginOtpExpiresAt = undefined;
    user.loginOtpAttempts = 0;
    await user.save();
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, twoFactorEnabled: false, message: "Authenticator two-step verification is disabled." });
  } catch (error) {
    console.error("Two-step verification update failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update two-step verification." });
  }
}

export async function beginTwoFactorSetup(req, res) {
  const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
  if (!currentPassword) return res.status(400).json({ success: false, message: "Enter your current password to set up two-step verification." });
  try {
    const user = await User.findOne({ _id: req.auth.userId, role: "member", isVerified: true })
      .select("email +password twoFactorEnabled +twoFactorSecret +twoFactorPendingSecret +twoFactorPendingExpiresAt");
    if (!user) return res.status(404).json({ success: false, message: "Member account not found." });
    if (!(await bcrypt.compare(currentPassword, user.password))) return res.status(400).json({ success: false, message: "Current password is incorrect." });
    if (user.twoFactorEnabled && user.twoFactorSecret) return res.status(409).json({ success: false, message: "Authenticator two-step verification is already enabled." });
    const secret = generateTotpSecret();
    user.twoFactorPendingSecret = encryptTotpSecret(secret);
    user.twoFactorPendingExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();
    res.set("Cache-Control", "no-store");
    return res.json({
      success: true,
      secret,
      otpauthUri: authenticatorUri(secret, user.email),
      message: "Scan the QR code in your authenticator app, then enter its 6-digit code.",
    });
  } catch (error) {
    console.error("Authenticator setup start failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not start authenticator setup." });
  }
}

export async function confirmTwoFactorSetup(req, res) {
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ success: false, message: "Enter the 6-digit code shown in your authenticator app." });
  try {
    const user = await User.findOne({ _id: req.auth.userId, role: "member", isVerified: true })
      .select("+twoFactorPendingSecret +twoFactorPendingExpiresAt +twoFactorSecret +twoFactorLastCounter");
    if (!user?.twoFactorPendingSecret || !user.twoFactorPendingExpiresAt || user.twoFactorPendingExpiresAt <= new Date()) return res.status(409).json({ success: false, message: "Authenticator setup expired. Start setup again to get a fresh QR code." });
    const secret = decryptTotpSecret(user.twoFactorPendingSecret);
    const counter = verifyTotp(secret, code);
    if (counter === null) return res.status(400).json({ success: false, message: "That code is incorrect or expired. Check your phone time and try the latest code." });
    user.twoFactorSecret = user.twoFactorPendingSecret;
    user.twoFactorPendingSecret = undefined;
    user.twoFactorPendingExpiresAt = undefined;
    user.twoFactorLastCounter = counter;
    user.twoFactorEnabled = true;
    user.loginOtpHash = undefined;
    user.loginOtpExpiresAt = undefined;
    user.loginOtpAttempts = 0;
    await user.save();
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, twoFactorEnabled: true, twoFactorMethod: "authenticator", message: "Authenticator two-step verification is enabled." });
  } catch (error) {
    console.error("Authenticator setup confirmation failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not confirm authenticator setup." });
  }
}

export async function logoutAllSessions(req, res) {
  try {
    const result = await User.updateOne({ _id: req.auth.userId, role: "member" }, { $set: { sessionVersion: randomUUID(), loginOtpHash: null, loginOtpExpiresAt: null, loginOtpAttempts: 0 } });
    if (!result.matchedCount) return res.status(404).json({ success: false, message: "Member account not found." });
    clearSessionCookie(res);
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, message: "Signed out from all devices. Please log in again." });
  } catch (error) {
    console.error("Logout all sessions failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not sign out other sessions." });
  }
}
