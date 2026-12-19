import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import DatingRequest from "../model/datingRequestSchema.js";
import DatingPost from "../model/datingPostSchema.js";
import Payment from "../model/paymentSchema.js";
import Wallet from "../model/walletSchema.js";
import WalletLedger from "../model/walletLedgerSchema.js";
import CommissionSettings from "../model/commissionSettingsSchema.js";
import PaymentAuditLog from "../model/paymentAuditLogSchema.js";
import User from "../model/userSchima.js";

function error(res, err) {
  if (err?.httpStatus) return res.status(err.httpStatus).json({ success: false, message: err.message });
  if (err?.code === 11000) return res.status(409).json({ success: false, message: "এই রিকোয়েস্টের payment আগেই তৈরি হয়েছে। পেমেন্ট তালিকা refresh করুন।" });
  console.error("Dating payment error:", err?.code || err?.message);
  return res.status(500).json({ success: false, message: "পেমেন্ট আপডেট করা যায়নি।" });
}

function requiredKey(req) {
  const key = (req.get("idempotency-key") || req.body?.idempotencyKey || "").trim();
  if (!key || key.length > 100) throw Object.assign(new Error("Idempotency-Key প্রয়োজন।"), { httpStatus: 400 });
  return key;
}

export async function payForAcceptedDatingRequest(req, res) {
  const session = await mongoose.startSession();
  try {
    const idempotencyKey = requiredKey(req);
    const requestId = req.body?.requestId;
    if (!mongoose.isValidObjectId(requestId)) return res.status(400).json({ success: false, message: "একটি সঠিক accepted request নির্বাচন করুন।" });
    let result;
    await session.withTransaction(async () => {
      const request = await DatingRequest.findOne({ _id: requestId, status: "accepted" }).session(session);
      if (!request) throw Object.assign(new Error("Accepted request পাওয়া যায়নি।"), { httpStatus: 404 });
      const post = await DatingPost.findById(request.post).session(session);
      const acceptedBudget = request.budgetSnapshot ?? post?.budget;
      if (!post || !Number.isFinite(Number(acceptedBudget)) || Number(acceptedBudget) <= 0) throw Object.assign(new Error("এই accepted request-এ সঠিক server price সেট করা নেই।"), { httpStatus: 409 });
      const parties = await User.find({ _id: { $in: [request.owner, request.requester] } }).select("_id accountType").session(session).lean();
      const client = parties.find((person) => person.accountType === "client");
      const partner = parties.find((person) => person.accountType === "partner");
      if (!client || !partner || String(client._id) !== String(req.auth.userId)) throw Object.assign(new Error("শুধু এই request-এর client-ই payment করতে পারবেন।"), { httpStatus: 403 });
      const prior = await Payment.findOne({ datingRequest: request._id }).session(session);
      if (prior) {
        result = { payment: prior, alreadyPaid: true };
        return;
      }
      const amountPaisa = Math.round(Number(acceptedBudget) * 100);
      if (!Number.isSafeInteger(amountPaisa) || amountPaisa < 1) throw Object.assign(new Error("পোস্টের payment amount গ্রহণযোগ্য নয়।"), { httpStatus: 409 });
      const wallet = await Wallet.findOne({ user: client._id }).session(session);
      if (!wallet || wallet.availablePaisa < amountPaisa) throw Object.assign(new Error("আপনার wallet balance যথেষ্ট নয়। আগে verified wallet top-up করুন।"), { httpStatus: 409 });
      const settings = await CommissionSettings.findOne({ key: "main" }).session(session).lean();
      const commissionRateBps = settings?.commissionRateBps ?? 1000;
      const commissionPaisa = Math.round(amountPaisa * commissionRateBps / 10000);
      const providerFeePaisa = Math.round(amountPaisa * (settings?.providerFeeBps || 0) / 10000);
      const taxPaisa = Math.round(amountPaisa * (settings?.taxBps || 0) / 10000);
      const partnerPaisa = Math.max(0, amountPaisa - commissionPaisa - providerFeePaisa - taxPaisa);
      wallet.availablePaisa -= amountPaisa;
      wallet.heldPaisa += amountPaisa;
      await wallet.save({ session });
      request.paymentStartedAt = new Date();
      await request.save({ session });
      const payment = new Payment({ datingRequest: request._id, bookingReference: `DN-DATE-${randomBytes(6).toString("hex").toUpperCase()}`, payer: client._id, partner: partner._id, amount: amountPaisa / 100, currency: "BDT", method: "other", provider: "datenexa_wallet", status: "HELD", heldAt: new Date(), commissionRateBps, commissionAmount: commissionPaisa / 100, providerFeeAmount: providerFeePaisa / 100, taxAmount: taxPaisa / 100, partnerAmount: partnerPaisa / 100 });
      await payment.save({ session });
      await WalletLedger.create([{ wallet: wallet._id, user: client._id, kind: "booking_hold", referenceType: "dating", referenceId: request._id, amountPaisa, idempotencyKey, balanceAfterPaisa: wallet.availablePaisa, note: `Reserved wallet funds for accepted dating request ${request._id}; release waits for both completion confirmations.` }], { session });
      await PaymentAuditLog.create([{ actor: client._id, action: "dating_wallet_payment", entityType: "payment", entityId: payment._id, fromStatus: "NONE", toStatus: "HELD", evidenceReference: payment.bookingReference, note: "Reserved from the client's DateNexa wallet; no external payment gateway was used.", requestId: idempotencyKey }], { session });
      result = { payment, alreadyPaid: false };
    });
    return res.status(result.alreadyPaid ? 200 : 201).json({ success: true, payment: { id: String(result.payment._id), status: result.payment.status, amount: result.payment.amount }, message: "Wallet payment held. Partner credit waits for both completion confirmations." });
  } catch (err) { return error(res, err); }
  finally { await session.endSession(); }
}

export async function confirmDatingPaymentCompletion(req, res) {
  const session = await mongoose.startSession();
  try {
    const requestId = requiredKey(req);
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Payment ID সঠিক নয়।" });
    let released = false;
    let status;
    await session.withTransaction(async () => {
      const payment = await Payment.findById(req.params.id).session(session);
      if (!payment || !payment.datingRequest) throw Object.assign(new Error("Dating payment পাওয়া যায়নি।"), { httpStatus: 404 });
      if (![String(payment.payer), String(payment.partner)].includes(String(req.auth.userId))) throw Object.assign(new Error("এই payment-এ আপনার অংশগ্রহণ নেই।"), { httpStatus: 403 });
      if (payment.status === "RELEASED") { status = payment.status; released = true; return; }
      if (payment.status !== "HELD") throw Object.assign(new Error("এই payment held অবস্থায় নেই; support-এ যোগাযোগ করুন।"), { httpStatus: 409 });
      const isClient = String(payment.payer) === String(req.auth.userId);
      const field = isClient ? "clientConfirmedAt" : "partnerConfirmedAt";
      if (!payment[field]) payment[field] = new Date();
      if (payment.clientConfirmedAt && payment.partnerConfirmedAt) {
        const amountPaisa = Math.round(payment.amount * 100);
        const partnerPaisa = Math.round(payment.partnerAmount * 100);
        const clientWallet = await Wallet.findOne({ user: payment.payer }).session(session);
        if (!clientWallet || clientWallet.heldPaisa < amountPaisa) throw Object.assign(new Error("Held wallet balance could not be reconciled. Release paused for review."), { httpStatus: 409 });
        let partnerWallet = await Wallet.findOne({ user: payment.partner }).session(session);
        if (!partnerWallet) [partnerWallet] = await Wallet.create([{ user: payment.partner }], { session });
        clientWallet.heldPaisa -= amountPaisa;
        partnerWallet.availablePaisa += partnerPaisa;
        await clientWallet.save({ session });
        await partnerWallet.save({ session });
        payment.status = "RELEASED";
        payment.reviewNote = "Released to partner DateNexa wallet after both parties confirmed completion.";
        await WalletLedger.create([
          { wallet: clientWallet._id, user: payment.payer, kind: "booking_release", referenceType: "dating", referenceId: payment._id, amountPaisa, idempotencyKey: `${payment._id}:client-release`, balanceAfterPaisa: clientWallet.availablePaisa, note: "Dating request held funds settled after mutual completion confirmation." },
          { wallet: partnerWallet._id, user: payment.partner, kind: "booking_release", referenceType: "dating", referenceId: payment.datingRequest, amountPaisa: partnerPaisa, idempotencyKey: `${payment._id}:partner-release`, balanceAfterPaisa: partnerWallet.availablePaisa, note: "Partner wallet credited net of configured deductions after mutual confirmation." },
        ], { session, ordered: true });
        released = true;
      }
      await payment.save({ session });
      status = payment.status;
      await PaymentAuditLog.create([{ actor: req.auth.userId, action: released ? "dating_completion_release" : "dating_completion_confirmed", entityType: "payment", entityId: payment._id, fromStatus: "HELD", toStatus: status, evidenceReference: payment.bookingReference, note: released ? "Both parties confirmed; net amount credited to partner wallet." : "One party confirmed; funds remain held for the other party.", requestId }], { session });
    });
    return res.json({ success: true, status, released, message: released ? "দুই পক্ষই confirm করেছেন। Partner wallet-এ net amount release হয়েছে।" : "আপনার confirmation সংরক্ষিত; অন্যজন confirm না করা পর্যন্ত টাকা hold থাকবে।" });
  } catch (err) { return error(res, err); }
  finally { await session.endSession(); }
}

export async function raiseDatingPaymentDispute(req, res) {
  const session = await mongoose.startSession();
  try {
    const requestId = requiredKey(req);
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Payment ID সঠিক নয়।" });
    let status;
    await session.withTransaction(async () => {
      const payment = await Payment.findById(req.params.id).session(session);
      if (!payment || !payment.datingRequest) throw Object.assign(new Error("Dating payment পাওয়া যায়নি।"), { httpStatus: 404 });
      if (![String(payment.payer), String(payment.partner)].includes(String(req.auth.userId))) throw Object.assign(new Error("এই payment-এ আপনার অংশগ্রহণ নেই।"), { httpStatus: 403 });
      if (payment.status !== "HELD") throw Object.assign(new Error("শুধু held payment-এর জন্য dispute করা যাবে।"), { httpStatus: 409 });
      payment.status = "DISPUTED";
      payment.reviewNote = "A client or partner reported an issue. Held wallet funds are paused pending admin review.";
      await payment.save({ session });
      await PaymentAuditLog.create([{ actor: req.auth.userId, action: "dating_payment_disputed", entityType: "payment", entityId: payment._id, fromStatus: "HELD", toStatus: "DISPUTED", evidenceReference: payment.bookingReference, note: "A participant requested admin review; wallet funds remain held.", requestId }], { session });
      status = payment.status;
    });
    return res.json({ success: true, status, message: "Issue Admin review-এ পাঠানো হয়েছে; held টাকা release হয়নি।" });
  } catch (err) { return error(res, err); }
  finally { await session.endSession(); }
}

export async function requestDatingPaymentRefund(req, res) {
  const session = await mongoose.startSession();
  try {
    const requestId = requiredKey(req);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 1000) : "";
    if (reason.length < 10) return res.status(400).json({ success: false, message: "Refund reason needs at least 10 characters." });
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Payment ID সঠিক নয়।" });
    let status;
    await session.withTransaction(async () => {
      const payment = await Payment.findById(req.params.id).session(session);
      if (!payment || !payment.datingRequest) throw Object.assign(new Error("Dating payment পাওয়া যায়নি।"), { httpStatus: 404 });
      if (![String(payment.payer), String(payment.partner)].includes(String(req.auth.userId))) throw Object.assign(new Error("এই payment-এ আপনার অংশগ্রহণ নেই।"), { httpStatus: 403 });
      if (payment.status === "REFUND_PENDING" && String(payment.refundRequestedBy) === String(req.auth.userId) && payment.refundRequestId === requestId) { status = payment.status; return; }
      if (payment.provider !== "datenexa_wallet") throw Object.assign(new Error("এই payment-এর refund এখানে করা যাবে না; support-এ যোগাযোগ করুন।"), { httpStatus: 409 });
      if (!["HELD", "DISPUTED"].includes(payment.status)) throw Object.assign(new Error("এই payment release হলে refund request করা যাবে না।"), { httpStatus: 409 });
      if (payment.clientConfirmedAt && payment.partnerConfirmedAt) throw Object.assign(new Error("দুই পক্ষই completion confirm করেছেন; এই payment আর refund করা যাবে না।"), { httpStatus: 409 });
      const fromStatus = payment.status;
      payment.preRefundStatus = fromStatus;
      payment.refundRequestedBy = req.auth.userId;
      payment.refundRequestedAt = new Date();
      payment.refundRequestId = requestId;
      payment.refundReason = reason;
      payment.status = "REFUND_PENDING";
      await payment.save({ session });
      await PaymentAuditLog.create([{ actor: req.auth.userId, action: "refund_requested", entityType: "payment", entityId: payment._id, fromStatus, toStatus: "REFUND_PENDING", evidenceReference: payment.bookingReference, note: reason, requestId }], { session });
      status = payment.status;
    });
    return res.status(201).json({ success: true, status, message: "Refund request Admin review-এ পাঠানো হয়েছে। সিদ্ধান্ত না হওয়া পর্যন্ত payment settlement বন্ধ থাকবে।" });
  } catch (err) { return error(res, err); }
  finally { await session.endSession(); }
}
