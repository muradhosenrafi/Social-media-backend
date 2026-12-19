import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import Booking from "../model/bookingSchema.js";
import PartnerProfile from "../model/partnerProfileSchema.js";
import Notification from "../model/notificationSchema.js";
import Payment from "../model/paymentSchema.js";
import Wallet from "../model/walletSchema.js";
import WalletLedger from "../model/walletLedgerSchema.js";
import CommissionSettings from "../model/commissionSettingsSchema.js";
import PaymentAuditLog from "../model/paymentAuditLogSchema.js";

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
    const bookings = await Booking.find(filter).sort({ scheduledAt: -1 }).limit(100).populate("client", "username firstName lastName avatar profileImage").populate("partner", "username firstName lastName avatar profileImage").populate("topUpRequestId", "status").populate("payment", "status amount partnerAmount commissionAmount clientConfirmedAt partnerConfirmedAt method provider").lean();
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
  if (!mongoose.isValidObjectId(req.params.bookingId)) return res.status(400).json({ success: false, message: "Booking ID is not valid." });
  const idempotencyKey = req.get("idempotency-key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 100) return res.status(400).json({ success: false, message: "A valid Idempotency-Key is required." });
  const session = await mongoose.startSession();
  let payment;
  try {
    await session.withTransaction(async () => {
      const booking = await Booking.findOne({ _id: req.params.bookingId, client: req.auth.userId, status: "accepted_waiting_payment", payment: null }).session(session);
      if (!booking) throw Object.assign(new Error("This booking is not awaiting payment or has already been paid."), { httpStatus: 409 });
      const amountPaisa = booking.serviceSnapshot.amountPaisa;
      if (!Number.isSafeInteger(amountPaisa) || amountPaisa < 100) throw Object.assign(new Error("The saved booking price is not valid for payment."), { httpStatus: 409 });
      const wallet = await Wallet.findOne({ user: req.auth.userId }).session(session);
      if (!wallet || wallet.availablePaisa < amountPaisa) throw Object.assign(new Error("Your wallet balance is not enough. Add wallet balance first."), { httpStatus: 409 });
      const settings = await CommissionSettings.findOne({ key: "main" }).session(session).lean();
      const commissionRateBps = settings?.commissionRateBps ?? 1000;
      const feeBps = settings?.providerFeeBps || 0;
      const taxBps = settings?.taxBps || 0;
      const commissionPaisa = Math.round(amountPaisa * commissionRateBps / 10000);
      const feePaisa = Math.round(amountPaisa * feeBps / 10000);
      const taxPaisa = Math.round(amountPaisa * taxBps / 10000);
      const partnerPaisa = Math.max(0, amountPaisa - commissionPaisa - feePaisa - taxPaisa);
      wallet.availablePaisa -= amountPaisa;
      wallet.heldPaisa += amountPaisa;
      await wallet.save({ session });
      payment = new Payment({ booking: booking._id, bookingReference: booking.reference, payer: booking.client, partner: booking.partner, amount: amountPaisa / 100, currency: "BDT", method: "other", provider: "datenexa_wallet", status: "HELD", heldAt: new Date(), commissionRateBps, commissionAmount: commissionPaisa / 100, providerFeeAmount: feePaisa / 100, taxAmount: taxPaisa / 100, partnerAmount: partnerPaisa / 100 });
      await payment.save({ session });
      booking.payment = payment._id;
      booking.status = "waiting_for_both_confirmations";
      await booking.save({ session });
      await WalletLedger.create([{ wallet: wallet._id, user: booking.client, kind: "booking_hold", referenceType: "booking", referenceId: booking._id, amountPaisa, idempotencyKey, balanceAfterPaisa: wallet.availablePaisa, note: `Reserved wallet funds for booking ${booking.reference}; release waits for both completion confirmations.` }], { session });
      await PaymentAuditLog.create([{ actor: booking.client, action: "booking_wallet_payment", entityType: "payment", entityId: payment._id, fromStatus: "NONE", toStatus: "HELD", evidenceReference: booking.reference, note: `Reserved ${amountPaisa} paisa from the client's admin-verified wallet balance.`, requestId: idempotencyKey }], { session });
    });
    return res.status(201).json({ success: true, payment: { id: String(payment._id), status: payment.status, amount: payment.amount, currency: payment.currency }, message: "Payment reserved from your DateNexa wallet. It will be credited to the partner after both sides confirm completion." });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This booking payment was already submitted." });
    console.error("Booking payment failed:", error.code || error.message);
    return res.status(503).json({ success: false, message: "Payment was not saved. MongoDB transaction support is required." });
  } finally { await session.endSession(); }
}

export async function confirmBookingCompletion(req, res) {
  if (!mongoose.isValidObjectId(req.params.bookingId)) return res.status(400).json({ success: false, message: "Booking ID is not valid." });
  const requestId = req.get("idempotency-key")?.trim();
  if (!requestId || requestId.length > 100) return res.status(400).json({ success: false, message: "A valid Idempotency-Key is required." });
  const session = await mongoose.startSession();
  let booking;
  let released = false;
  try {
    await session.withTransaction(async () => {
      booking = await Booking.findById(req.params.bookingId).session(session);
      if (!booking || ![String(booking.client), String(booking.partner)].includes(String(req.auth.userId))) throw Object.assign(new Error("Booking was not found."), { httpStatus: 404 });
      if (booking.status === "disputed" || booking.dispute) throw Object.assign(new Error("A disputed booking is frozen."), { httpStatus: 409 });
      if (!["waiting_for_both_confirmations", "client_confirmed", "partner_confirmed"].includes(booking.status) || !booking.payment) throw Object.assign(new Error("Completion confirmation requires a payment reserved in the wallet."), { httpStatus: 409 });
      const payment = await Payment.findOne({ _id: booking.payment, booking: booking._id, status: "HELD" }).session(session);
      if (!payment) throw Object.assign(new Error("The booking payment is not held or has already been released."), { httpStatus: 409 });
      const field = String(booking.client) === String(req.auth.userId) ? "clientConfirmedAt" : "partnerConfirmedAt";
      if (booking[field]) throw Object.assign(new Error("Your completion confirmation is already recorded."), { httpStatus: 409 });
      const fromStatus = booking.status;
      booking[field] = new Date();
      payment[field] = booking[field];
      if (booking.clientConfirmedAt && booking.partnerConfirmedAt) {
        const grossPaisa = Math.round(payment.amount * 100);
        const partnerPaisa = Math.round(payment.partnerAmount * 100);
        const clientWallet = await Wallet.findOne({ user: booking.client }).session(session);
        if (!clientWallet || clientWallet.heldPaisa < grossPaisa) throw Object.assign(new Error("The reserved wallet balance could not be reconciled; payment release is paused."), { httpStatus: 409 });
        let partnerWallet = await Wallet.findOne({ user: booking.partner }).session(session);
        if (!partnerWallet) partnerWallet = new Wallet({ user: booking.partner });
        clientWallet.heldPaisa -= grossPaisa;
        partnerWallet.availablePaisa += partnerPaisa;
        if (!Number.isSafeInteger(partnerWallet.availablePaisa)) throw Object.assign(new Error("Partner wallet balance limit would be exceeded."), { httpStatus: 409 });
        await clientWallet.save({ session });
        await partnerWallet.save({ session });
        await WalletLedger.create([
          { wallet: clientWallet._id, user: booking.client, kind: "booking_release", referenceType: "booking", referenceId: payment._id, amountPaisa: grossPaisa, idempotencyKey: `${payment._id}:client-release`, balanceAfterPaisa: clientWallet.availablePaisa, note: `Booking ${booking.reference} completed by both parties; reserved balance settled.` },
          { wallet: partnerWallet._id, user: booking.partner, kind: "booking_release", referenceType: "booking", referenceId: booking._id, amountPaisa: partnerPaisa, idempotencyKey: `${payment._id}:partner-release`, balanceAfterPaisa: partnerWallet.availablePaisa, note: `Partner earnings for booking ${booking.reference} after 10% commission and configured deductions.` },
        ], { session });
        payment.status = "RELEASED";
        payment.reviewNote = "Released to the partner's DateNexa wallet after both completion confirmations.";
        booking.status = "completed";
        released = true;
      } else booking.status = field === "clientConfirmedAt" ? "client_confirmed" : "partner_confirmed";
      await payment.save({ session });
      await booking.save({ session });
      await PaymentAuditLog.create([{ actor: req.auth.userId, action: released ? "booking_completion_release" : "booking_completion_confirmed", entityType: "payment", entityId: payment._id, fromStatus: "HELD", toStatus: payment.status, evidenceReference: booking.reference, note: released ? "Both client and partner confirmed; partner wallet was credited." : `${field === "clientConfirmedAt" ? "Client" : "Partner"} confirmed completion; funds remain held for the other party.`, requestId }], { session });
    });
    return res.json({ success: true, booking: serializeBooking(booking.toObject()), released, message: released ? "Both sides confirmed. Partner wallet was credited." : "Your confirmation is saved. The payment remains held until the other person confirms." });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This confirmation was already processed." });
    console.error("Booking confirmation failed:", error.code || error.message);
    return res.status(503).json({ success: false, message: "Confirmation was not saved. MongoDB transaction support is required." });
  } finally { await session.endSession(); }
}

export async function cancelBookingBeforePayment(req, res) {
  if (!mongoose.isValidObjectId(req.params.bookingId)) return res.status(400).json({ success: false, message: "Booking ID is not valid." });
  const requestId = req.get("idempotency-key")?.trim();
  if (!requestId || requestId.length > 100) return res.status(400).json({ success: false, message: "A valid Idempotency-Key is required." });
  try {
    const booking = await Booking.findOneAndUpdate({ _id: req.params.bookingId, client: req.auth.userId, status: { $in: ["requested", "accepted_waiting_payment"] }, topUpRequestId: null, payment: null }, { $set: { status: "cancelled" } }, { new: true, runValidators: true });
    if (!booking) return res.status(409).json({ success: false, message: "This booking cannot be cancelled here. If a transfer was submitted or payment was made, contact support for a review." });
    return res.json({ success: true, booking: serializeBooking(booking.toObject()), message: "Booking cancelled before payment." });
  } catch (error) {
    console.error("Booking cancellation failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not cancel this booking." });
  }
}

export async function raiseBookingDispute(req, res) {
  if (!mongoose.isValidObjectId(req.params.bookingId)) return res.status(400).json({ success: false, message: "Booking ID is not valid." });
  try {
    const session = await mongoose.startSession();
    let booking;
    try {
      await session.withTransaction(async () => {
        booking = await Booking.findOneAndUpdate({ _id: req.params.bookingId, $or: [{ client: req.auth.userId }, { partner: req.auth.userId }], status: { $in: ["waiting_for_both_confirmations", "client_confirmed", "partner_confirmed"] } }, { $set: { status: "disputed", dispute: true } }, { new: true, session });
        if (!booking) throw Object.assign(new Error("This booking cannot be disputed in its current state."), { httpStatus: 409 });
        const payment = await Payment.findOneAndUpdate({ booking: booking._id, status: "HELD" }, { $set: { status: "DISPUTED" } }, { new: true, session });
        if (!payment) throw Object.assign(new Error("The reserved booking payment was not found."), { httpStatus: 409 });
        await PaymentAuditLog.create([{ actor: req.auth.userId, action: "booking_disputed", entityType: "payment", entityId: payment._id, fromStatus: "HELD", toStatus: "DISPUTED", evidenceReference: booking.reference, note: "Funds remain reserved pending admin review." }], { session });
      });
    } finally { await session.endSession(); }
    return res.json({ success: true, booking: serializeBooking(booking.toObject()) });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    console.error("Booking dispute failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not raise the dispute." });
  }
}

function serializeBooking(booking) {
  const client = booking.client && typeof booking.client === "object" ? { id: String(booking.client._id), username: booking.client.username, name: [booking.client.firstName, booking.client.lastName].filter(Boolean).join(" "), avatar: booking.client.avatar || booking.client.profileImage || null } : undefined;
  const partner = booking.partner && typeof booking.partner === "object" ? { id: String(booking.partner._id), username: booking.partner.username, name: [booking.partner.firstName, booking.partner.lastName].filter(Boolean).join(" "), avatar: booking.partner.avatar || booking.partner.profileImage || null } : undefined;
  const payment = booking.payment && typeof booking.payment === "object" ? { id: String(booking.payment._id), status: booking.payment.status, amount: booking.payment.amount, partnerAmount: booking.payment.partnerAmount, commissionAmount: booking.payment.commissionAmount, method: booking.payment.method, provider: booking.payment.provider } : null;
  return { id: String(booking._id), reference: booking.reference, client, partner, service: booking.serviceSnapshot, scheduledAt: booking.scheduledAt, status: booking.status, topUpStatus: booking.topUpRequestId?.status || null, payment, clientConfirmedAt: booking.clientConfirmedAt, partnerConfirmedAt: booking.partnerConfirmedAt, dispute: booking.dispute, createdAt: booking.createdAt };
}
