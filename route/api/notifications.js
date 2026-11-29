import express from "express";
import { deleteNotification, listNotifications, markNotificationRead } from "../../controllers/notificationControllers.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
router.use(requireSession);
router.get("/", listNotifications);
router.patch("/:notificationId/read", markNotificationRead);
router.delete("/:notificationId", deleteNotification);

export default router;
