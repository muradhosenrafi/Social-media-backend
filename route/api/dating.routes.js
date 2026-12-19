import express from "express";
import {
  cancelAcceptedDating,
  commentDatingPost,
  confirmDatingPaymentCompletion,
  payForAcceptedDatingRequest,
  raiseDatingPaymentDispute,
  requestDatingPaymentRefund,
  createDatingDashboardPost,
  listDatingDashboardPosts,
  listDatingPayments,
  requestDatingPost,
  respondDatingRequest,
  shareDatingPost,
  toggleLikeDatingPost,
} from "../../controllers/index.js";
import { requireVerifiedMember } from "../../middlewars/index.js";

const router = express.Router();

router.use(requireVerifiedMember);

router.get("/posts", listDatingDashboardPosts);
router.post("/posts", createDatingDashboardPost);
router.post("/posts/:id/request", requestDatingPost);
router.post("/posts/:id/like", toggleLikeDatingPost);
router.post("/posts/:id/comment", commentDatingPost);
router.post("/posts/:id/share", shareDatingPost);
router.patch("/requests/:id", respondDatingRequest);
router.post("/requests/:id/cancel", cancelAcceptedDating);
router.get("/payments", listDatingPayments);
router.post("/payments/confirm", payForAcceptedDatingRequest);
router.post("/payments/:id/confirm-completion", confirmDatingPaymentCompletion);
router.post("/payments/:id/dispute", raiseDatingPaymentDispute);
router.post("/payments/:id/refund", requestDatingPaymentRefund);

export default router;
