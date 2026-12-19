import express from "express";
import { rateLimit } from "express-rate-limit";
import otpControllers, { resendOtpControllers } from "../../../controllers/otpControllers.js";
const _ = express.Router();
const verifyOtpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many code attempts. Please try again later." } });
const resendOtpLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 4, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many code requests. Please try again later." } });


_.post("/verify-otp", verifyOtpLimiter, otpControllers);
_.post("/resend-otp", resendOtpLimiter, resendOtpControllers);

export default _;
