import express from "express";
import { rateLimit } from "express-rate-limit";
import {
  createUploadSignature,
  createUserPost,
  deleteUserPost,
  listUserPosts,
  updateUserPost,
} from "../../controllers/userPostControllers.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
const postMutationLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false });
router.use(requireSession);
router.get("/", listUserPosts);
router.post("/upload-signature", postMutationLimiter, createUploadSignature);
router.post("/", postMutationLimiter, createUserPost);
router.patch("/:postId", postMutationLimiter, updateUserPost);
router.delete("/:postId", postMutationLimiter, deleteUserPost);

export default router;
