import express from "express";
import multer from "multer";
import {
  createProfilePhotoSignature,
  deleteProfilePhoto,
  saveProfilePhoto,
  uploadProfilePhotoWithMulter,
} from "../../controllers/personalProfileController.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
const profilePhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter(_req, file, callback) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) return callback(new Error("Choose a JPG, PNG or WebP image."));
    return callback(null, true);
  },
});
const handlePhotoUpload = (req, res, next) => profilePhotoUpload.single("file")(req, res, (error) => {
  if (!error) return next();
  const tooLarge = error.code === "LIMIT_FILE_SIZE";
  return res.status(tooLarge ? 413 : 400).json({ success: false, message: tooLarge ? "Choose an image no larger than 10 MB." : error.message || "Could not read the image upload." });
});
router.use(requireSession);
router.post("/upload-signature", createProfilePhotoSignature);
router.post("/:photoType/upload", handlePhotoUpload, uploadProfilePhotoWithMulter);
router.patch("/:photoType", saveProfilePhoto);
router.delete("/:photoType", deleteProfilePhoto);

export default router;
