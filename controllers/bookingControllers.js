import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import Booking from "../model/bookingSchema.js";
import PartnerProfile from "../model/partnerProfileSchema.js";
import Notification from "../model/notificationSchema.js";

export async function createBookingRequest(req, res) {
  const { partnerId, serviceId, scheduledAt } = req.body || {};
  if (!mongoose.isValidObjectId(partnerId) || !mongoose.isValidObjectId(serviceId) || typeof scheduledAt !== "string") return res.status(400).json({ success: false, message: "Choose a valid partner, service, and booking time." });
  const idempotencyKey = req.get("idempotency-key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 100) return res.status(400).json({ success: false, message: "A valid Idempotency-Key is required." });
  const date = new Date(scheduledAt);
  if (!Number.isFinite(date.getTime()) || date <= new Date() || date > new Date(Date.now() + 365 * 86400000)) return res.status(400).json({ success: false, message: "Choose a future booking time within the next year." });
  try {
    const profile = await PartnerProfile.findOne({ user: partnerId, status: "approved" }).lean();
    if (!profile) return res.status(404).json({ success: false, message: "Approved partner was not found." });
    const service = profile.services.find((item) => String(item._id) === String(serviceId) && item.active);
    if (!service) return res.status(404).json({ success: false, message: "Active partner service was not found." });
    const booking = await Booking.create({ reference: `DN-${randomBytes(9).toString("hex").toUpperCase()}`, client: req.auth.userId, idempotencyKey, partner: partnerId, partnerProfile: profile._id, serviceId: service._id, serviceSnapshot: { name: service.name, durationMinutes: service.durationMinutes, amountPaisa: service.pricePaisa }, scheduledAt: date });
    return res.status(201).json({ success: true, booking: serializeBooking(booking.toObject()) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This booking request was already submitted. Refresh your booking history." });
    console.error("Booking request failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not create the booking request." });
  }
}

export async function listMyBookings(req, res) {
  try {
    const filter = req.auth.accountType === "partner" ? { partner: req.auth.userId } : { client: req.auth.userId };
    const bookings = await Booking.find(filter).sort({ scheduledAt: -1 }).limit(100).populate("client", "username firstName lastName avatar profileImage").populate("partner", "username firstName lastName avatar profileImage").populate("topUpRequestId", "status").lean();
    return res.json({ success: true, bookings: bookings.map(serializeBooking) });
  } catch (error) {
    console.error("Booking history failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load bookings." });
  }
}

export async function respondToBooking(req, res) {
  const { action } = req.body || {};
  if (!mongoose.isValidObjectId(req.params.bookingId) || !["accept", "reject"].includes(action)) return res.status(400).json({ success: false, message: "Choose a valid booking action." });
  try {
    const profile = await PartnerProfile.exists({ user: req.auth.userId, status: "approved" });
    if (!profile) return res.status(403).json({ success: false, message: "Only an approved partner can respond to bookings." });
    const fromStatus = "requested";
    const status = action === "accept" ? "accepted_waiting_payment" : "rejected";
    const session = await mongoose.startSession();
    let booking;
    try {
      await session.withTransaction(async () => {
        booking = await Booking.findOneAndUpdate({ _id: req.params.bookingId, partner: req.auth.userId, status: fromStatus }, { $set: { status } }, { new: true, runValidators: true, session });
        if (!booking) throw Object.assign(new Error("Booking was not found or has already been answered."), { httpStatus: 409 });
        if (action === "accept") {
          const scheduledTime = new Intl.DateTimeFormat("en-BD", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }).format(booking.scheduledAt);
          await Notification.create([{ recipient: booking.client, actor: req.auth.userId, type: "booking", title: "Partner accepted your booking", message: `Your partner accepted ${booking.serviceSnapshot.name} for ${scheduledTime} (Bangladesh time).`, href: "/dashboard" }], { session });
        }
      });
    } finally { await session.endSession(); }
    return res.json({ success: true, booking: serializeBooking(booking.toObject()) });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    console.error("Booking response failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update the booking request." });
  }
}

export async function payForBooking(req, res) {
  return res.status(503).json({ success: false, paymentEnabled: false, message: "Booking payment is disabled until an approved provider adapter can verify and hold real funds. No wallet or database balance can substitute for provider custody." });
}

export async function confirmBookingCompletion(req, res) {
  if (!mongoose.isValidObjectId(req.params.bookingId)) return res.status(400).json({ success: false, message: "Booking ID is not valid." });
  try {
    const booking = await Booking.findById(req.params.bookingId);
    if (!booking || ![String(booking.client), String(booking.partner)].includes(String(req.auth.userId))) return res.status(404).json({ success: false, message: "Booking was not found." });
    if (booking.status === "disputed" || booking.dispute) return res.status(409).json({ success: false, message: "A disputed booking is frozen." });
    if (booking.status !== "confirmed" && !["waiting_for_both_confirmations", "client_confirmed", "partner_confirmed"].includes(booking.status)) return res.status(409).json({ success: false, message: "Completion confirmation requires a provider-confirmed payment hold." });
    const field = String(booking.client) === String(req.auth.userId) ? "clientConfirmedAt" : "partnerConfirmedAt";
    if (booking[field]) return res.status(409).json({ success: false, message: "Your completion confirmation is already recorded." });
    booking[field] = new Date();
    booking.status = booking.clientConfirmedAt && booking.partnerConfirmedAt ? "admin_review_pending" : field === "clientConfirmedAt" ? "client_confirmed" : "partner_confirmed";
    await booking.save();
    return res.json({ success: true, booking: serializeBooking(booking.toObject()) });
  } catch (error) {
    console.error("Booking confirmation failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not record completion confirmation." });
  }
}

export async function raiseBookingDispute(req, res) {
  if (!mongoose.isValidObjectId(req.params.bookingId)) return res.status(400).json({ success: false, message: "Booking ID is not valid." });
  try {
    const booking = await Booking.findOneAndUpdate({ _id: req.params.bookingId, $or: [{ client: req.auth.userId }, { partner: req.auth.userId }], status: { $in: ["confirmed", "waiting_for_both_confirmations", "client_confirmed", "partner_confirmed", "admin_review_pending"] } }, { $set: { status: "disputed", dispute: true } }, { new: true });
    if (!booking) return res.status(409).json({ success: false, message: "This booking cannot be disputed in its current state." });
    return res.json({ success: true, booking: serializeBooking(booking.toObject()) });
  } catch (error) {
    console.error("Booking dispute failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not raise the dispute." });
  }
}

function serializeBooking(booking) {
  const client = booking.client && typeof booking.client === "object" ? { id: String(booking.client._id), username: booking.client.username, name: [booking.client.firstName, booking.client.lastName].filter(Boolean).join(" "), avatar: booking.client.avatar || booking.client.profileImage || null } : undefined;
  const partner = booking.partner && typeof booking.partner === "object" ? { id: String(booking.partner._id), username: booking.partner.username, name: [booking.partner.firstName, booking.partner.lastName].filter(Boolean).join(" "), avatar: booking.partner.avatar || booking.partner.profileImage || null } : undefined;
  return { id: String(booking._id), reference: booking.reference, client, partner, service: booking.serviceSnapshot, scheduledAt: booking.scheduledAt, status: booking.status, topUpStatus: booking.topUpRequestId?.status || null, clientConfirmedAt: booking.clientConfirmedAt, partnerConfirmedAt: booking.partnerConfirmedAt, dispute: booking.dispute, createdAt: booking.createdAt };
}
