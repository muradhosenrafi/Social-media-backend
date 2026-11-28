import express from "express";
import { createDatingPost, listDatingPosters, listDatingPosts } from "../../controllers/datingPostControllers.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
router.use(requireSession);
router.get("/", listDatingPosts);
router.post("/", createDatingPost);
router.get("/posters", listDatingPosters);

export default router;
