import User from "../model/userSchima.js";
import { requireSession } from "../utiles/session.js";

export function requireAccountType(accountType) {
  return (req, res, next) => requireSession(req, res, async () => {
    try {
      const user = await User.findOne({ _id: req.auth.userId, role: "member", isVerified: true }).select("accountType").lean();
      if (!user) return res.status(403).json({ success: false, message: "A verified member account is required." });
      if ((user.accountType || "client") !== accountType) return res.status(403).json({ success: false, message: `${accountType === "client" ? "Client" : "Partner"} account access is required.` });
      req.auth.accountType = user.accountType || "client";
      next();
    } catch (error) {
      console.error("Account type authorization failed:", error.code || error.message);
      return res.status(500).json({ success: false, message: "Could not verify account access." });
    }
  });
}
