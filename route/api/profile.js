import express from "express";
import updateProfileController from "../../controllers/profileController.js";

const router = express.Router();
router.patch("/:id", updateProfileController);

export default router;
