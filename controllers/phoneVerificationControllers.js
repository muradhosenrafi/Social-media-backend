import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import User from "../model/userSchima.js";
import { sendPhoneOtpSms } from "../utiles/smsGateway.js";

function normalizeBangladeshPhone(value) {
  if (typeof value !== "string") return null;
  const digits = value.replace(/[\s()-]/g, "");
  const local = digits.startsWith("+880") ? `0${digits.slice(4)}` : digits.startsWith("880") ? `0${digits.slice(3)}` : digits;
  return /^01[3-9]\d{8}$/.test(local) ? `88${local}` : null;
}

const hashOtp = (userId, phone, otp) => createHmac("sha256", process.env.SESSION_SECRET).update(`${userId}:${phone}:${otp}`).digest("hex");

export async function requestPhoneOtp(req, res) {
  const phone = normalizeBangladeshPhone(req.body?.phone);
  if (!phone) return res.status(400).json({ success: false, message: "Enter a valid Bangladesh mobile number." });

  try {
    const user = await User.findById(req.auth.userId).select("+phoneOtpHash +phoneOtpExpiresAt +phoneOtpAttempts +phoneOtpSentAt +pendingPhone");
    if (!user || user.role === "admin") return res.status(404).json({ success: false, message: "Member account not found." });
    if (user.phoneVerified) return res.status(409).json({ success: false, message: "Your phone number is verified and locked." });
    if (user.phoneOtpSentAt && Date.now() - user.phoneOtpSentAt.getTime() < 60_000) {
      return res.status(429).json({ success: false, message: "Wait one minute before requesting another code." });
    }
    const existing = await User.exists({ phone, phoneVerified: true, _id: { $ne: user._id } });
    if (existing) return res.status(409).json({ success: false, message: "This phone number is already verified on another account." });

    const otp = String(randomInt(100000, 1000000));
    user.pendingPhone = phone;
    user.phoneOtpHash = hashOtp(user._id, phone, otp);
    user.phoneOtpExpiresAt = new Date(Date.now() + 5 * 60_000);
    user.phoneOtpAttempts = 0;
    user.phoneOtpSentAt = new Date();
    await user.save();

    try {
      await sendPhoneOtpSms({ phone, otp });
    } catch (error) {
      user.pendingPhone = undefined;
      user.phoneOtpHash = undefined;
      user.phoneOtpExpiresAt = undefined;
      user.phoneOtpAttempts = 0;
      user.phoneOtpSentAt = undefined;
      await user.save();
      if (error.code === "SMS_NOT_CONFIGURED") return res.status(503).json({ success: false, message: "Phone OTP SMS is not configured. Add the SMS gateway API key and sender ID to backend/.env." });
      console.error("Phone OTP SMS failed:", error.code || error.message);
      return res.status(502).json({ success: false, message: "Could not send the SMS code. Check the gateway account and try again." });
    }

    res.set("Cache-Control", "no-store");
    return res.json({ success: true, message: "A verification code was sent by SMS. It expires in 5 minutes." });
  } catch (error) {
    console.error("Phone OTP request failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not start phone verification." });
  }
}

export async function verifyPhoneOtp(req, res) {
  const otp = typeof req.body?.otp === "string" ? req.body.otp.trim() : "";
  if (!/^\d{6}$/.test(otp)) return res.status(400).json({ success: false, message: "Enter the 6-digit SMS code." });

  try {
    const user = await User.findById(req.auth.userId).select("+phoneOtpHash +phoneOtpExpiresAt +phoneOtpAttempts +pendingPhone");
    if (!user || user.role === "admin") return res.status(404).json({ success: false, message: "Member account not found." });
    if (user.phoneVerified) return res.status(409).json({ success: false, message: "Your phone number is already verified and locked." });
    if (!user.pendingPhone || !user.phoneOtpHash || !user.phoneOtpExpiresAt || user.phoneOtpExpiresAt <= new Date()) {
      return res.status(410).json({ success: false, message: "The code expired. Request a new one." });
    }
    if (user.phoneOtpAttempts >= 5) return res.status(429).json({ success: false, message: "Too many incorrect attempts. Request a new code." });

    const expected = Buffer.from(user.phoneOtpHash, "hex");
    const actual = Buffer.from(hashOtp(user._id, user.pendingPhone, otp), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      user.phoneOtpAttempts += 1;
      await user.save();
      return res.status(400).json({ success: false, message: "That code is incorrect." });
    }

    user.phone = user.pendingPhone;
    user.phoneVerified = true;
    user.phoneVerifiedAt = new Date();
    user.pendingPhone = undefined;
    user.phoneOtpHash = undefined;
    user.phoneOtpExpiresAt = undefined;
    user.phoneOtpAttempts = 0;
    user.phoneOtpSentAt = undefined;
    await user.save();
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, message: "Phone number verified and locked.", user: { id: String(user._id), phone: user.phone, phoneVerified: true } });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This phone number is already verified on another account." });
    console.error("Phone OTP verification failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not verify the phone number." });
  }
}
