import express from "express";
import { listDirectoryUsers, searchUsers, suggestUsernames } from "../../controllers/directoryControllers.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
router.get("/search", requireSession, searchUsers);
router.get("/directory", requireSession, listDirectoryUsers);
router.get("/username-suggestions", suggestUsernames);

export default router;
