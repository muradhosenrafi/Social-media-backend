import userSchema from "../model/userSchima.js";
import otpGenerator from "otp-generator";
import emailSender from "../utiles/emailSender.js";
import { setSessionCookie } from "../utiles/session.js";
import { createHash, timingSafeEqual } from "node:crypto";

const otpControllers = async (req, res) => {
  try {
    const { email } = req.body;
    const otp = req.body.otp ?? req.body.code;

    if (typeof email !== "string" || !/^\d{6}$/.test(String(otp || "").trim())) {
      return res.status(400).json({
        success: false,
        message: "email and otp required",
      });
    }

    const user = await userSchema.findOne({ email }).select("+otp +otpAttempts +sessionVersion");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found or OTP expired. Please register again.",
      });
    }

    if (user.isVerified) {
      return res.status(400).json({
        success: false,
        message: "Email already verified. Please login.",
      });
    }

    if (!user.otpExpiresAt || user.otpExpiresAt < new Date()) {
      return res.status(400).json({
        success: false,
        message: "OTP expired. Please register again.",
      });
    }

    const submittedHash = createHash("sha256").update(String(otp).trim()).digest();
    const storedHash = /^[a-f0-9]{64}$/i.test(user.otp || "") ? Buffer.from(user.otp, "hex") : null;
    const matchesHash = storedHash && storedHash.length === submittedHash.length && timingSafeEqual(storedHash, submittedHash);
    const matchesLegacyOtp = user.otp === String(otp).trim();
    if (!matchesHash && !matchesLegacyOtp) {
      if ((user.otpAttempts || 0) >= 10) return res.status(429).json({ success: false, message: "Too many incorrect codes. Request a new verification email." });
      const updated = await userSchema.updateOne({ _id: user._id, $or: [{ otpAttempts: { $lt: 10 } }, { otpAttempts: { $exists: false } }] }, { $inc: { otpAttempts: 1 } });
      if (!updated.modifiedCount) return res.status(429).json({ success: false, message: "Too many incorrect codes. Request a new verification email." });
      return res.status(400).json({
        success: false,
        message: "Invalid OTP.",
      });
    }

    user.isVerified = true;
    user.otp = undefined;
    user.otpAttempts = 0;
    user.otpExpiresAt = undefined;
    await user.save();
    setSessionCookie(res, user);

    return res.status(200).json({
      success: true,
      message: "Email verified successfully.",
      user: {
        id: user._id,
        username: user.username,
        email: user.email || "",
        phone: user.phone || "",
        phoneVerified: user.phoneVerified === true,
        firstName: user.firstName || "",
        lastName: user.lastName || "",
        gender: user.gender || "",
        dob: user.dob || null,
        relationship: user.relationship || "single",
        datingRole: user.datingRole || "member",
        accountType: user.accountType || "client",
        partnerStatus: user.accountType === "partner" ? "pending" : null,
        avatar: user.avatar || user.profileImage || null,
        location: user.location || null,
      },
    });
  } catch (error) {
    console.error("OTP error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

export const resendOtpControllers = async (req, res) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!email) {
      return res.status(400).json({ success: false, message: "Email is required." });
    }

    const user = await userSchema.findOne({ email }).select("+otp +otpAttempts");
    if (!user || user.isVerified) {
      return res.status(404).json({ success: false, message: "Pending account not found. Please register again." });
    }

    const otp = otpGenerator.generate(6, {
      digits: true,
      lowerCaseAlphabets: false,
      upperCaseAlphabets: false,
      specialChars: false,
    });
    user.otp = createHash("sha256").update(otp).digest("hex");
    user.otpAttempts = 0;
    user.otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
    await user.save();
    await emailSender({ email: user.email, username: user.username, otp, otpExpiresAt: user.otpExpiresAt });

    return res.status(200).json({ success: true, message: "A new verification code was sent." });
  } catch (error) {
    console.error("OTP resend error:", error.code || error.message);
    return res.status(502).json({ success: false, message: "Could not send a new verification code." });
  }
};

export default otpControllers;
