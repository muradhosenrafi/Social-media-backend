import express from "express";
import { requireAdmin } from "../../middlewars/requireAdmin.js";
import { getAdminAttention, getPublicAttention, updateAdminAttention } from "../../controllers/attentionControllers.js";

const router = express.Router();

router.get("/", getPublicAttention);
router.get("/admin", requireAdmin, getAdminAttention);
router.put("/admin", requireAdmin, updateAdminAttention);

export default router;
