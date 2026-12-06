import User from "../model/userSchima.js";
import { requireSession } from "../utiles/session.js";

/**
 * Reuses existing session and verification flags (isVerified + identityVerified)
 * to protect Dating dashboard endpoints without duplicating auth or verification logic.
 */
export function requireVerifiedMember(req, res, next) {
  return requireSession(req, res, async () => {
    try {
      const user = await User.findOne({
        _id: req.auth.userId,
        role: "member",
        isVerified: true,
        identityVerified: true,
      })
        .select("username firstName lastName avatar profileImage accountType identityVerified")
        .lean();

      if (!user) {
        return res.status(403).json({
          success: false,
          message: "ডেটিং ড্যাশবোর্ড ব্যবহার করতে আগে পরিচয় যাচাই সম্পন্ন করুন।",
        });
      }

      req.auth.accountType = user.accountType === "partner" ? "partner" : "client";
      req.auth.user = user;
      return next();
    } catch (error) {
      console.error("Verified member check failed:", error.code || error.message);
      return res.status(500).json({
        success: false,
        message: "ব্যবহারকারীর যাচাই তথ্য পরীক্ষা করা যায়নি।",
      });
    }
  });
}
