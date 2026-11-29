import express from "express";
import { rateLimit } from "express-rate-limit";
import updateProfileController from "../../controllers/profileController.js";
import { requestPhoneOtp, verifyPhoneOtp } from "../../controllers/phoneVerificationControllers.js";
import { requireSession } from "../../utiles/session.js";
import { getProfileByUsername } from "../../controllers/directoryControllers.js";

const router = express.Router();
const phoneOtpRequestLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const phoneOtpVerifyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
router.post("/phone/request-otp", requireSession, phoneOtpRequestLimiter, requestPhoneOtp);
router.post("/phone/verify-otp", requireSession, phoneOtpVerifyLimiter, verifyPhoneOtp);
router.get("/by-username/:username", requireSession, getProfileByUsername);
router.patch("/:id", requireSession, (req, res, next) => {
  if (req.auth.userId !== req.params.id) return res.status(403).json({ success: false, message: "You can only edit your own profile." });
  next();
}, updateProfileController);

export default router;
