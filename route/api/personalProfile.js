import express from "express";
import {
  createProfilePhotoSignature,
  deleteProfilePhoto,
  saveProfilePhoto,
} from "../../controllers/personalProfileController.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
router.use(requireSession);
router.post("/upload-signature", createProfilePhotoSignature);
router.patch("/:photoType", saveProfilePhoto);
router.delete("/:photoType", deleteProfilePhoto);

export default router;
