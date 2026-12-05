import express from "express";
import { rateLimit } from "express-rate-limit";
import { createTopUpRequest, createWithdrawalRequest, getMyWallet, getPaymentInstructions } from "../../controllers/walletControllers.js";
import { requireAccountType } from "../../middlewars/requireAccountType.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
const topUpLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
router.get("/", requireSession, getMyWallet);
router.get("/instructions", requireSession, getPaymentInstructions);
router.post("/topups", requireAccountType("client"), topUpLimiter, createTopUpRequest);
router.post("/withdrawals", requireAccountType("partner"), topUpLimiter, createWithdrawalRequest);
export default router;
