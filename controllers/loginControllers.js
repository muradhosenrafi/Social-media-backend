import emailRegex from "../utiles/emailRegex.js";
import userSchema from "../model/userSchima.js";
import bcrypt from "bcrypt";
import { getIpLocation, needsGpsLocation } from "../utiles/ipLocation.js";
import { getGpsLocation } from "../utiles/gpsLocation.js";
import { setSessionCookie } from "../utiles/session.js";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import emailSender from "../utiles/emailSender.js";
import { decryptTotpSecret, verifyTotp } from "../utiles/totp.js";

const loginOtpHash = (userId, otp) => createHmac("sha256", process.env.SESSION_SECRET).update(`datenexa:login-otp:${userId}:${otp}`).digest("hex");

function publicUser(user, location = user.location) {
  return {
    id: user._id,
    email: user.email,
    phone: user.phone || "",
    phoneVerified: user.phoneVerified === true,
    username: user.username,
    firstName: user.firstName || "",
    lastName: user.lastName || "",
    gender: user.gender || "",
    dob: user.dob || null,
    relationship: user.relationship || "single",
    accountType: user.accountType || "client",
    avatar: user.avatar || user.profileImage || null,
    location: location || null,
  };
}

const loginController = async (req, res) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";

    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }
    if (!emailRegex(email)) {
      return res.status(400).json({ message: "Valid email is required" });
    }
    if (!password) {
      return res.status(400).json({ message: "Password is required" });
    }
    // Login validates credentials against the saved hash. Do not re-apply the
    // current registration policy to existing accounts; only bound input size.
    if (Buffer.byteLength(password, "utf8") > 64) {
      return res.status(400).json({ message: "Password is too long." });
    }

    // email database e ache kina check
    const user = await userSchema.findOne({ email }).select("+sessionVersion +twoFactorSecret");

    if (!user) {
      return res
        .status(404)
        .json({ message: "Email not found. Please register first." });
    }

    // password match kora
    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({ message: "Incorrect password." });
    }

    if (!user.isVerified) {
      return res.status(403).json({ success: false, message: "Verify your email before logging in." });
    }

    let location = user.location || (await getIpLocation(req.ip));
    const coordinates = req.body?.locationCoordinates;
    const requiresGps =
      user.location?.source !== "geoapify-gps" && needsGpsLocation(location);

    if (requiresGps && !coordinates && !req.body?.gpsUnavailable) {
      return res.status(200).json({
        success: false,
        requiresGps: true,
        message: "Allow location access to identify your area more accurately.",
      });
    }

    if (coordinates) {
      location = (await getGpsLocation(coordinates)) || location;
    }

    if (
      location &&
      (!user.location || (coordinates && location.source === "geoapify-gps"))
    ) {
      user.location = location;
      await user.save();
    }

    if (user.twoFactorEnabled) {
      if (user.twoFactorSecret) {
        res.set("Cache-Control", "no-store");
        return res.status(200).json({
          success: true,
          requiresTwoFactor: true,
          twoFactorMethod: "authenticator",
          email: user.email,
          message: "Enter the current code from your authenticator app.",
        });
      }
      const otp = String(randomInt(100000, 1000000));
      user.loginOtpHash = loginOtpHash(user._id, otp);
      user.loginOtpExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
      user.loginOtpAttempts = 0;
      await user.save();
      try {
        await emailSender({ email: user.email, username: user.username, otp, otpExpiresAt: user.loginOtpExpiresAt, purpose: "login" });
      } catch (mailError) {
        user.loginOtpHash = undefined;
        user.loginOtpExpiresAt = undefined;
        user.loginOtpAttempts = 0;
        await user.save();
        console.error("Login 2FA email failed:", mailError.code || mailError.message);
        return res.status(502).json({ success: false, message: "Could not send the login code. Check email settings and try again." });
      }
      res.set("Cache-Control", "no-store");
      return res.status(200).json({ success: true, requiresTwoFactor: true, email: user.email, message: "Enter the code sent to your email." });
    }

    // login successful
    setSessionCookie(res, user);
    return res.status(200).json({
      success: true,
      message: "Login successful",
      user: publicUser(user, location),
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server error. Please try again." });
  }
};

export async function verifyLoginOtp(req, res) {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const otp = typeof req.body?.otp === "string" ? req.body.otp.trim() : "";
  if (!emailRegex(email) || !/^\d{6}$/.test(otp)) return res.status(400).json({ success: false, message: "Enter the account email and 6-digit login code." });
  try {
    const user = await userSchema.findOne({ email, isVerified: true, twoFactorEnabled: true }).select("+sessionVersion +twoFactorSecret +twoFactorLastCounter +loginOtpHash +loginOtpExpiresAt +loginOtpAttempts");
    if (!user) return res.status(410).json({ success: false, message: "The login code expired. Sign in again to request a new code." });
    if (user.twoFactorSecret) {
      const secret = decryptTotpSecret(user.twoFactorSecret);
      const counter = verifyTotp(secret, otp);
      if (counter === null) return res.status(400).json({ success: false, message: "That authenticator code is incorrect or expired." });
      const updated = await userSchema.updateOne({
        _id: user._id,
        $or: [
          { twoFactorLastCounter: { $lt: counter } },
          { twoFactorLastCounter: { $exists: false } },
        ],
      }, { $set: { twoFactorLastCounter: counter } });
      if (!updated.modifiedCount) return res.status(400).json({ success: false, message: "That authenticator code was already used. Wait for the next code." });
      setSessionCookie(res, user);
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, message: "Login successful.", user: publicUser(user) });
    }
    if (!user.loginOtpHash || !user.loginOtpExpiresAt || user.loginOtpExpiresAt <= new Date()) return res.status(410).json({ success: false, message: "The login code expired. Sign in again to request a new code." });
    if ((user.loginOtpAttempts || 0) >= 5) return res.status(429).json({ success: false, message: "Too many incorrect codes. Sign in again to request a new code." });
    const expected = Buffer.from(user.loginOtpHash, "hex");
    const actual = Buffer.from(loginOtpHash(user._id, otp), "hex");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      const updated = await userSchema.updateOne({ _id: user._id, loginOtpAttempts: { $lt: 5 } }, { $inc: { loginOtpAttempts: 1 } });
      if (!updated.modifiedCount) return res.status(429).json({ success: false, message: "Too many incorrect codes. Sign in again to request a new code." });
      return res.status(400).json({ success: false, message: "The login code is incorrect." });
    }
    user.loginOtpHash = undefined;
    user.loginOtpExpiresAt = undefined;
    user.loginOtpAttempts = 0;
    await user.save();
    setSessionCookie(res, user);
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, message: "Login successful.", user: publicUser(user) });
  } catch (error) {
    console.error("Login OTP verification failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not verify the login code." });
  }
}

export default loginController;
