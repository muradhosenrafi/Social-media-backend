import User from "../model/userSchima.js";
import { requireSession } from "../utiles/session.js";

export function requireAdmin(req, res, next) {
  requireSession(req, res, async () => {
    try {
      const admin = await User.findOne({ _id: req.auth.userId, role: "admin", isVerified: true }).select("_id").lean();
      if (!admin) return res.status(403).json({ success: false, message: "Admin access is required." });
      next();
    } catch (error) {
      console.error("Admin authorization failed:", error.code || error.message);
      return res.status(500).json({ success: false, message: "Could not verify admin access." });
    }
  });
}
