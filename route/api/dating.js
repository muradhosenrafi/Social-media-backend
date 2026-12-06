import express from "express";
import {
  commentDatingPost,
  createDatingDashboardPost,
  listDatingDashboardPosts,
  listDatingPayments,
  requestDatingPost,
  respondDatingRequest,
  shareDatingPost,
  toggleLikeDatingPost,
} from "../../controllers/datingDashboardControllers.js";
import { requireVerifiedMember } from "../../middlewars/requireVerifiedMember.js";

const router = express.Router();

router.use(requireVerifiedMember);

router.get("/posts", listDatingDashboardPosts);
router.post("/posts", createDatingDashboardPost);
router.post("/posts/:id/request", requestDatingPost);
router.post("/posts/:id/like", toggleLikeDatingPost);
router.post("/posts/:id/comment", commentDatingPost);
router.post("/posts/:id/share", shareDatingPost);
router.patch("/requests/:id", respondDatingRequest);
router.get("/payments", listDatingPayments);

export default router;
