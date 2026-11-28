import express from "express";
import {
  cancelFriendRequest,
  getFriendState,
  removeFriend,
  respondToFriendRequest,
  sendFriendRequest,
} from "../../controllers/friendControllers.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
router.use(requireSession);
router.get("/", getFriendState);
router.post("/requests/:userId", sendFriendRequest);
router.patch("/requests/:requestId", respondToFriendRequest);
router.delete("/requests/:requestId", cancelFriendRequest);
router.delete("/:userId", removeFriend);

export default router;
