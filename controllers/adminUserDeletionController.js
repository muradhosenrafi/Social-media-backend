import { createHash } from "node:crypto";
import mongoose from "mongoose";
import User from "../model/userSchima.js";
import PersonalProfile from "../model/personalProfileSchema.js";
import PartnerProfile from "../model/partnerProfileSchema.js";
import VerificationSubmission from "../model/verificationSubmissionSchema.js";
import VerificationCameraSession from "../model/verificationCameraSessionSchema.js";
import UserPost from "../model/userPostSchema.js";
import UserFriend from "../model/userFriendSchema.js";
import Notification from "../model/notificationSchema.js";
import DatingPost from "../model/datingPostSchema.js";
import DatingRequest from "../model/datingRequestSchema.js";
import Booking from "../model/bookingSchema.js";
import Payment from "../model/paymentSchema.js";
import Wallet from "../model/walletSchema.js";
import WalletLedger from "../model/walletLedgerSchema.js";
import TopUpRequest from "../model/topUpRequestSchema.js";
import Withdrawal from "../model/withdrawalSchema.js";
import PaymentAuditLog from "../model/paymentAuditLogSchema.js";
import AdminDashboard from "../model/adminDashboardSchema.js";
import CommissionSettings from "../model/commissionSettingsSchema.js";

const ACTIVE_PAYMENT_STATUSES = ["PENDING_VERIFICATION", "VERIFIED", "HELD", "RELEASE_PENDING", "DISPUTED", "REFUND_PENDING"];
const ACTIVE_BOOKING_STATUSES = ["requested", "accepted_waiting_payment", "confirmed", "waiting_for_both_confirmations", "client_confirmed", "partner_confirmed", "admin_review_pending", "disputed", "release_approved"];

function signCloudinaryParams(params, secret) {
  const serialized = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join("&");
  return createHash("sha1").update(`${serialized}${secret}`).digest("hex");
}

async function destroyCloudinaryAsset(asset, config) {
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { invalidate: true, public_id: asset.publicId, timestamp };
  const response = await fetch(`https://api.cloudinary.com/v1_1/${config.cloudName}/${asset.resourceType || "image"}/destroy`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])),
      api_key: config.apiKey,
      signature: signCloudinaryParams(params, config.apiSecret),
    }),
  });
  const result = await response.json().catch(() => ({}));
  return response.ok && ["ok", "not found"].includes(result.result);
}

function cloudinaryCredentials() {
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey, CLOUDINARY_API_SECRET: apiSecret } = process.env;
  return cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : null;
}

function paymentBlocker(payment) {
  return payment && ACTIVE_PAYMENT_STATUSES.includes(payment.status);
}

export async function deleteAdminMember(req, res) {
  const { userId } = req.params;
  if (!mongoose.isValidObjectId(userId)) return res.status(400).json({ success: false, message: "Invalid member ID." });

  try {
    const user = await User.findById(userId).select("_id role username").lean();
    if (!user) return res.status(404).json({ success: false, message: "Member was not found." });
    if (user.role === "admin" || String(user._id) === String(req.auth.userId)) {
      return res.status(403).json({ success: false, message: "Admin accounts cannot be deleted from this screen." });
    }

    const id = user._id;
    const [wallet, payments, bookings, topups, withdrawals, profile, posts, datingPosts] = await Promise.all([
      Wallet.findOne({ user: id }).lean(),
      Payment.find({ $or: [{ payer: id }, { partner: id }] }).select("_id status").lean(),
      Booking.find({ $or: [{ client: id }, { partner: id }] }).select("_id status").lean(),
      TopUpRequest.find({ client: id }).select("_id status").lean(),
      Withdrawal.find({ partner: id }).select("_id status").lean(),
      PersonalProfile.findOne({ user: id }).lean(),
      UserPost.find({ user: id }).select("media").lean(),
      DatingPost.find({ $or: [{ author: id }, { user: id }] }).select("_id media").lean(),
    ]);

    if (wallet && [wallet.availablePaisa, wallet.heldPaisa, wallet.refundCreditPaisa].some((amount) => Number(amount || 0) > 0)) {
      return res.status(409).json({ success: false, message: "Settle or withdraw this member’s wallet balance before deleting the account." });
    }
    if (payments.some(paymentBlocker)) {
      return res.status(409).json({ success: false, message: "Resolve this member’s pending, held, disputed, or refund payment before deleting the account." });
    }
    if (bookings.some((booking) => ACTIVE_BOOKING_STATUSES.includes(booking.status))) {
      return res.status(409).json({ success: false, message: "Complete or cancel this member’s active booking before deleting the account." });
    }
    if (topups.some((topup) => topup.status === "pending") || withdrawals.some((withdrawal) => ["PENDING", "APPROVED"].includes(withdrawal.status))) {
      return res.status(409).json({ success: false, message: "Resolve pending top-up or withdrawal requests before deleting the account." });
    }

    const assets = [profile?.profilePhoto, profile?.coverPhoto, ...posts.map((post) => post.media), ...datingPosts.map((post) => post.media)]
      .filter((asset) => asset?.publicId)
      .filter((asset, index, all) => all.findIndex((candidate) => candidate.publicId === asset.publicId && candidate.resourceType === asset.resourceType) === index);
    if (assets.length) {
      const config = cloudinaryCredentials();
      if (!config) return res.status(503).json({ success: false, message: "Uploaded media cannot be erased because Cloudinary server credentials are missing." });
      for (const asset of assets) {
        if (!(await destroyCloudinaryAsset(asset, config))) {
          return res.status(502).json({ success: false, message: "Could not erase all uploaded media. No database records were deleted; retry the deletion." });
        }
      }
    }

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const currentUser = await User.findOne({ _id: id, role: { $ne: "admin" } }).session(session).lean();
        if (!currentUser) throw Object.assign(new Error("Member was not found or cannot be deleted."), { statusCode: 404 });
        const currentWallet = await Wallet.findOne({ user: id }).session(session).lean();
        const activePayments = await Payment.exists({ $or: [{ payer: id }, { partner: id }], status: { $in: ACTIVE_PAYMENT_STATUSES } }).session(session);
        const activeBookings = await Booking.exists({ $or: [{ client: id }, { partner: id }], status: { $in: ACTIVE_BOOKING_STATUSES } }).session(session);
        const pendingTopUps = await TopUpRequest.exists({ client: id, status: "pending" }).session(session);
        const pendingWithdrawals = await Withdrawal.exists({ partner: id, status: { $in: ["PENDING", "APPROVED"] } }).session(session);
        if (currentWallet && [currentWallet.availablePaisa, currentWallet.heldPaisa, currentWallet.refundCreditPaisa].some((amount) => Number(amount || 0) > 0)) throw Object.assign(new Error("Settle or withdraw this member’s wallet balance before deleting the account."), { statusCode: 409 });
        if (activePayments || activeBookings || pendingTopUps || pendingWithdrawals) throw Object.assign(new Error("Resolve this member’s active payment, booking, top-up, or withdrawal before deleting the account."), { statusCode: 409 });

        const relatedBookings = await Booking.find({ $or: [{ client: id }, { partner: id }] }).select("_id").session(session).lean();
        const relatedDatingPosts = await DatingPost.find({ $or: [{ author: id }, { user: id }] }).select("_id").session(session).lean();
        const relatedPayments = await Payment.find({ $or: [{ payer: id }, { partner: id }] }).select("_id").session(session).lean();
        const relatedWithdrawals = await Withdrawal.find({ partner: id }).select("_id").session(session).lean();
        const relatedTopUps = await TopUpRequest.find({ client: id }).select("_id").session(session).lean();
        const walletDoc = await Wallet.findOne({ user: id }).select("_id").session(session).lean();
        const datingPostIds = relatedDatingPosts.map((post) => post._id);
        const relatedRequests = await DatingRequest.find({ $or: [{ requester: id }, { owner: id }, { post: { $in: datingPostIds } }] }).select("_id").session(session).lean();
        const requestIds = relatedRequests.map((request) => request._id);
        const paymentIds = relatedPayments.map((payment) => payment._id);
        const bookingIds = relatedBookings.map((booking) => booking._id);
        const withdrawalIds = relatedWithdrawals.map((withdrawal) => withdrawal._id);
        const topUpIds = relatedTopUps.map((topup) => topup._id);

        await Notification.deleteMany({ $or: [{ recipient: id }, { actor: id }, { relatedRequest: id }, { relatedDatingRequest: { $in: requestIds } }] }, { session });
        await UserFriend.deleteMany({ $or: [{ userA: id }, { userB: id }, { requestedBy: id }] }, { session });
        await DatingRequest.deleteMany({ _id: { $in: requestIds } }, { session });
        await DatingPost.deleteMany({ _id: { $in: datingPostIds } }, { session });
        await DatingPost.updateMany({ _id: { $nin: datingPostIds } }, { $pull: { likes: id, comments: { user: id } } }, { session });
        await UserPost.deleteMany({ user: id }, { session });
        await VerificationSubmission.deleteMany({ user: id }, { session });
        await VerificationCameraSession.deleteMany({ user: id }, { session });
        await PersonalProfile.deleteMany({ user: id }, { session });
        await PartnerProfile.deleteMany({ user: id }, { session });
        await WalletLedger.deleteMany({ $or: [{ user: id }, ...(walletDoc ? [{ wallet: walletDoc._id }] : [])] }, { session });
        await Wallet.deleteMany({ user: id }, { session });
        await Payment.deleteMany({ _id: { $in: paymentIds } }, { session });
        await Booking.deleteMany({ _id: { $in: bookingIds } }, { session });
        await Withdrawal.deleteMany({ _id: { $in: withdrawalIds } }, { session });
        await TopUpRequest.deleteMany({ _id: { $in: topUpIds } }, { session });
        await PaymentAuditLog.deleteMany({ $or: [{ actor: id }, { entityId: { $in: [...paymentIds, ...withdrawalIds, ...topUpIds] } }] }, { session });
        await PartnerProfile.updateMany({ reviewedBy: id }, { $set: { reviewedBy: null } }, { session });
        await VerificationSubmission.updateMany({ reviewedBy: id }, { $set: { reviewedBy: null } }, { session });
        await TopUpRequest.updateMany({ reviewedBy: id }, { $set: { reviewedBy: null } }, { session });
        await Withdrawal.updateMany({ reviewedBy: id }, { $set: { reviewedBy: null } }, { session });
        await Payment.updateMany({ reviewedBy: id, $nor: [{ _id: { $in: paymentIds } }] }, { $set: { reviewedBy: null } }, { session });
        await AdminDashboard.updateMany({ updatedBy: id }, { $set: { updatedBy: null } }, { session });
        await CommissionSettings.updateMany({ updatedBy: id }, { $set: { updatedBy: null } }, { session });
        await User.deleteOne({ _id: id, role: { $ne: "admin" } }, { session });
      });
    } finally {
      await session.endSession();
    }

    return res.json({ success: true, deletedUserId: String(id), message: "Member account and related personal data were permanently deleted." });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    console.error("Admin member deletion failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not completely delete this member. No partial database deletion was committed." });
  }
}
