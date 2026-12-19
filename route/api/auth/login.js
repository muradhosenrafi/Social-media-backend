import express from "express";
import { rateLimit } from "express-rate-limit";
import loginController, { verifyLoginOtp } from "../../../controllers/loginControllers.js";

const _ = express.Router();

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many login attempts. Please wait and try again." } });
const loginOtpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many code attempts. Please wait and try again." } });
_.post("/login", loginLimiter, loginController);
_.post("/verify-login-otp", loginOtpLimiter, verifyLoginOtp);

export default _;
