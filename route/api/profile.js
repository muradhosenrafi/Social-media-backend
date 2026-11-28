import express from "express";
import updateProfileController from "../../controllers/profileController.js";
import { requireSession } from "../../utiles/session.js";
import { getProfileByUsername } from "../../controllers/directoryControllers.js";

const router = express.Router();
router.get("/by-username/:username", requireSession, getProfileByUsername);
router.patch("/:id", requireSession, (req, res, next) => {
  if (req.auth.userId !== req.params.id) return res.status(403).json({ success: false, message: "You can only edit your own profile." });
  next();
}, updateProfileController);

export default router;
