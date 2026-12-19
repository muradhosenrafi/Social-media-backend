import express from "express";
import { rateLimit } from "express-rate-limit";
import { getProfileFriends, listDirectoryUsers, listNearbyUsers, searchUsers, suggestUsernames } from "../../controllers/directoryControllers.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
const suggestionLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many username lookups. Please try again later." } });
router.get("/search", requireSession, searchUsers);
router.get("/directory", requireSession, listDirectoryUsers);
router.get("/nearby", requireSession, listNearbyUsers);
router.get("/:username/friends", requireSession, getProfileFriends);
router.get("/username-suggestions", suggestionLimiter, suggestUsernames);

export default router;
