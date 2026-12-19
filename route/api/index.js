import express from "express";
import Registration from "./auth/registion.js";
import Login from "./auth/login.js";
import Otp from "./auth/otp.js"
import passwordResetRoutes from "./auth/passwordReset.js";
import securityRoutes from "./auth/security.js";
import sessionRoutes from "./auth/session.js";
import profileRoutes from "./profile.js";
import userRoutes from "./users.js";
import friendRoutes from "./friends.js";
import datingPostRoutes from "./datingPosts.js";
import datingRoutes from "./dating.routes.js";
import postRoutes from "./posts.js";
import personalProfileRoutes from "./personalProfile.js";
import notificationRoutes from "./notifications.js";
import adminRoutes from "./admin.js";
import attentionRoutes from "./attention.js";
import verificationRoutes from "./verification.js";
import partnerRoutes from "./partners.js";
import bookingRoutes from "./bookings.js";
import walletRoutes from "./wallet.js";



const _ = express.Router();

_.use("/auth", Registration);
_.use("/auth", Login);
_.use("/auth", Otp);
_.use("/auth", passwordResetRoutes);
_.use("/auth", securityRoutes);
_.use("/auth", sessionRoutes);
_.use("/profile", profileRoutes);
_.use("/users", userRoutes);
_.use("/friends", friendRoutes);
_.use("/dating-posts", datingPostRoutes);
_.use("/dating", datingRoutes);
_.use("/posts", postRoutes);
_.use("/personal-profile", personalProfileRoutes);
_.use("/notifications", notificationRoutes);
_.use("/admin", adminRoutes);
_.use("/attention", attentionRoutes);
_.use("/verification", verificationRoutes);
_.use("/partners", partnerRoutes);
_.use("/bookings", bookingRoutes);
_.use("/wallet", walletRoutes);

export default _;
