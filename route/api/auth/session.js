import express from "express";
import User from "../../../model/userSchima.js";
import { clearSessionCookie, requireSession } from "../../../utiles/session.js";
import { randomUUID } from "node:crypto";

const router = express.Router();

router.get("/me", requireSession, async (req, res) => {
  try {
  const user = await User.findById(req.auth.userId).select("+sessionVersion");
    if (!user) return res.status(401).json({ success: false, message: "Session is no longer valid." });
    return res.json({
      success: true,
      user: {
        id: user._id,
        username: user.username,
        email: user.email || "",
        phone: user.phone || "",
        phoneVerified: user.phoneVerified === true,
        firstName: user.firstName || "",
        lastName: user.lastName || "",
        gender: user.gender || "",
        dob: user.dob || null,
        relationship: user.relationship || "single",
        datingRole: user.datingRole || "member",
        accountType: user.accountType || "client",
        identityVerified: user.identityVerified === true,
        avatar: user.avatar || user.profileImage || null,
        location: user.location || null,
      },
    });
  } catch (error) {
    console.error("Session lookup error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not check the session." });
  }
});

router.post("/logout", requireSession, async (req, res) => {
  await User.updateOne({ _id: req.auth.userId }, { $set: { sessionVersion: randomUUID() } });
  clearSessionCookie(res);
  return res.json({ success: true });
});

export default router;
