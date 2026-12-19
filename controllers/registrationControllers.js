import emailRegex from "../utiles/emailRegex.js";
import passwordRegex from "../utiles/passwordRegex.js";
import userSchema from "../model/userSchima.js";
import bcrypt from "bcrypt";
import otpGenerator from "otp-generator";
import emailSender from "../utiles/emailSender.js";
import { getIpLocation, needsGpsLocation } from "../utiles/ipLocation.js";
import { getGpsLocation } from "../utiles/gpsLocation.js";
import PartnerProfile from "../model/partnerProfileSchema.js";
import { createHash } from "node:crypto";


// this post method
const registionController = async (req, res) => {
  try {
    let {
      username,
      email,
      password,
      confirmPassword,
      firstName,
      lastName,
      gender,
      dob,
      phone,
      avatar,
      profileImage,
    } = req.body;
    // Account type is selected during registration. Partner mode is available
    // immediately; Admin approval is not required to use the partner dashboard.
    const accountType = req.body?.accountType === "partner" ? "partner" : req.body?.accountType === "client" || !req.body?.accountType ? "client" : null;
    if (!accountType) return res.status(400).json({ success: false, message: "Choose Client or Partner for your account type." });
    email = typeof email === "string" ? email.trim().toLowerCase() : "";
    username = typeof username === "string" ? username.trim().toLowerCase() : "";
    if (!/^[a-z0-9._]{3,30}$/.test(username)) {
      return res.status(400).json({ success: false, message: "Username must be 3–30 characters using letters, numbers, dots, or underscores." });
    }
    if (!email) {
      return res.status(400).json({ success: false, message: "Email is required to receive the registration code." });
    }
    if (!emailRegex(email)) {
      return res.status(400).json({ success: false, message: "Enter a valid email address." });
    }
    if (!password) {
      return res.status(400).json({ success: false, message: "Password is required." });
    }
    if (!passwordRegex(password)) {
      return res.status(400).json({ success: false, message: "Use a password with 8–64 characters, at least one letter and one number." });
    }
    if (password !== confirmPassword) return res.status(400).json({ success: false, message: "Password and confirmation do not match." });

    const existingUser = await userSchema.findOne({ email });
   if (existingUser) {
  return res.status(409).json({
    success: false,
    message: "Email already exists, please login",
  });
}

    const existingUsername = await userSchema.findOne({ username });
    if (existingUsername) {
      return res.status(409).json({ success: false, message: "That username is already taken. Choose another one." });
    }

    const hash = await bcrypt.hash(password, 10);

    const otp = otpGenerator.generate(6, {
      digits: true,
      lowerCaseAlphabets: false,
      upperCaseAlphabets: false,
      specialChars: false,
    });

    const otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const ipLocation = await getIpLocation(req.ip);
    const requiresGps = needsGpsLocation(ipLocation);
    const coordinates = req.body?.locationCoordinates;

    if (requiresGps && !coordinates && !req.body?.gpsUnavailable) {
      return res.status(200).json({
        success: false,
        requiresGps: true,
        message: "Allow location access to identify your area more accurately.",
      });
    }

    const gpsLocation = coordinates ? await getGpsLocation(coordinates) : null;
    const location = gpsLocation || ipLocation;

    const data = new userSchema({
      username,
      firstName,
      lastName,
      gender,
      dob,
      avatar,
      profileImage,
      email,
      phone,
      location: location || undefined,
      password: hash,
      otp: createHash("sha256").update(otp).digest("hex"),
      otpAttempts: 0,
      otpExpiresAt,
      isVerified: false,
      accountType,
    });

    await data.save();

    if (accountType === "partner") {
      try { await PartnerProfile.create({ user: data._id, status: "approved" }); }
      catch (profileError) {
        await userSchema.deleteOne({ _id: data._id, isVerified: false });
        throw profileError;
      }
    }

    // Email পাঠাবে success response দেওয়ার আগে।
    try {
      await emailSender({
        email: data.email,
        username: data.username,
        otp,
        otpExpiresAt: data.otpExpiresAt,
      });
    } catch (mailError) {
      console.error(
        "OTP email error:",
        mailError.code || mailError.message
      );

      // Email ব্যর্থ হলে নতুন pending account সরাবে,
      // যাতে আবার registration করা যায়।
      await userSchema.deleteOne({
        _id: data._id,
        isVerified: false,
      });
      if (accountType === "partner") await PartnerProfile.deleteOne({ user: data._id });

      return res.status(502).json({
        success: false,
        message: "Could not send the OTP email. Please try again.",
      });
    }

    return res.status(201).json({
      success: true,
      message: "Verification email sent. Please enter your OTP.",
      email: data.email,
      otpExpiresAt: data.otpExpiresAt,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: error.keyPattern?.username ? "That username is already taken. Choose another one." : "Email already exists.",
      });
    }

    console.error(
      "Registration error:",
      error.code || error.message
    );

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

export default registionController;
