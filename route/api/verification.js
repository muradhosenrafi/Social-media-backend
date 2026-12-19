import express from "express";
import { rateLimit } from "express-rate-limit";
import { requireSession } from "../../utiles/session.js";
import { createCameraSession, getOwnIdentityStatus, receiveCameraSessionImage, submitIdentityDocuments, uploadCameraSessionImage } from "../../controllers/identityVerificationControllers.js";

const router = express.Router();
const submitLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 4, standardHeaders: true, legacyHeaders: false });
const cameraSessionLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 6, standardHeaders: true, legacyHeaders: false });
const cameraUploadLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false });

router.get("/me", requireSession, getOwnIdentityStatus);
router.post("/submit", requireSession, submitLimiter, submitIdentityDocuments);
router.post("/camera-sessions", requireSession, cameraSessionLimiter, createCameraSession);
router.post("/camera-sessions/:token/image", cameraUploadLimiter, uploadCameraSessionImage);
router.get("/camera-sessions/:token", requireSession, receiveCameraSessionImage);

export default router;
