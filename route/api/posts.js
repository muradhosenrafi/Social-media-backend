import express from "express";
import {
  createUploadSignature,
  createUserPost,
  deleteUserPost,
  listUserPosts,
  updateUserPost,
} from "../../controllers/userPostControllers.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
router.use(requireSession);
router.get("/", listUserPosts);
router.post("/upload-signature", createUploadSignature);
router.post("/", createUserPost);
router.patch("/:postId", updateUserPost);
router.delete("/:postId", deleteUserPost);

export default router;
