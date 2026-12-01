import express from "express";
import { rateLimit } from "express-rate-limit";
import { getMyPartnerApplication, getMyPartnerProfile, listApprovedPartners, submitPartnerApplication, updateMyPartnerProfile } from "../../controllers/partnerControllers.js";
import { requireAccountType } from "../../middlewars/requireAccountType.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
const profileLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
router.get("/directory", requireSession, listApprovedPartners);
router.get("/application", requireAccountType("client"), getMyPartnerApplication);
router.post("/application", requireAccountType("client"), profileLimiter, submitPartnerApplication);
router.get("/me", requireAccountType("partner"), getMyPartnerProfile);
router.put("/me", requireAccountType("partner"), profileLimiter, updateMyPartnerProfile);
export default router;
