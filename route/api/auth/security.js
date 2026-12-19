import express from "express";
import { rateLimit } from "express-rate-limit";
import { beginTwoFactorSetup, changePassword, confirmTwoFactorSetup, getSecuritySettings, logoutAllSessions, updateTwoFactor } from "../../../controllers/securityControllers.js";
import { requireSession } from "../../../utiles/session.js";

const router = express.Router();
const passwordLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const securityLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

router.get("/security", requireSession, getSecuritySettings);
router.put("/security/password", requireSession, passwordLimiter, changePassword);
router.put("/security/two-factor", requireSession, securityLimiter, updateTwoFactor);
router.post("/security/two-factor/setup", requireSession, securityLimiter, beginTwoFactorSetup);
router.post("/security/two-factor/confirm", requireSession, securityLimiter, confirmTwoFactorSetup);
router.post("/logout-all", requireSession, securityLimiter, logoutAllSessions);

export default router;
