import mongoose from "mongoose";
import Payment from "../model/paymentSchema.js";
import Withdrawal from "../model/withdrawalSchema.js";
import PaymentAuditLog from "../model/paymentAuditLogSchema.js";
import CommissionSettings from "../model/commissionSettingsSchema.js";
import TopUpRequest from "../model/topUpRequestSchema.js";
import Wallet from "../model/walletSchema.js";
import WalletLedger from "../model/walletLedgerSchema.js";
import User from "../model/userSchima.js";
import { calculateCommissionSplitPaisa } from "../services/financialMath.js";

const PAGE_SIZE = 10;
const PAYMENT_STATUSES = new Set(["PENDING_VERIFICATION", "VERIFIED", "HELD", "RELEASE_PENDING", "RELEASED", "DISPUTED", "REFUND_PENDING", "REFUNDED", "REJECTED"]);

export async function getPaymentOverview(_req, res) {
  try {
    const [pendingVerification, held, released, refundRequests, withdrawalsPending, earnings, pendingTopUps, walletTotals] = await Promise.all([
      Payment.countDocuments({ status: "PENDING_VERIFICATION" }),
      Payment.aggregate([{ $match: { status: { $in: ["HELD", "RELEASE_PENDING"] } } }, { $group: { _id: null, amount: { $sum: "$amount" } } }]),
      Payment.aggregate([{ $match: { status: "RELEASED" } }, { $group: { _id: null, total: { $sum: "$partnerAmount" }, pending: { $sum: "$partnerAmount" } } }]),
      Payment.countDocuments({ status: "REFUND_PENDING" }),
      Withdrawal.countDocuments({ status: "PENDING" }),
      Payment.aggregate([{ $match: { status: { $in: ["HELD", "RELEASE_PENDING", "RELEASED"] } } }, { $group: { _id: null, total: { $sum: "$partnerAmount" }, commission: { $sum: "$commissionAmount" } } }]),
      TopUpRequest.countDocuments({ status: "pending" }),
      Wallet.aggregate([{ $group: { _id: null, availablePaisa: { $sum: "$availablePaisa" }, heldPaisa: { $sum: "$heldPaisa" }, refundCreditPaisa: { $sum: "$refundCreditPaisa" } } }]),
    ]);
    const recentTransactions = await Payment.find().sort({ createdAt: -1 }).limit(PAGE_SIZE).populate("payer", "firstName lastName username email accountType avatar profileImage").populate("partner", "firstName lastName username email accountType avatar profileImage").populate("refundRequestedBy", "firstName lastName username").populate("refundInitiatedBy", "firstName lastName username").populate({ path: "datingRequest", populate: { path: "post", select: "title budget" } }).lean();
    return res.json({ success: true, summary: { pendingVerification, pendingTopUps, walletAvailablePaisa: walletTotals[0]?.availablePaisa || 0, walletHeldPaisa: walletTotals[0]?.heldPaisa || 0, walletRefundCreditPaisa: walletTotals[0]?.refundCreditPaisa || 0, paymentHeld: held[0]?.amount || 0, partnerPayout: released[0]?.total || 0, refundRequests, withdrawalsPending, totalEarnings: earnings[0]?.total || 0, platformCommission: earnings[0]?.commission || 0, integrationStatus: "pending" }, recentTransactions: recentTransactions.map(serializePayment) });
  } catch (error) {
    console.error("Payment overview failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load payment data." });
  }
}

export async function listAdminPayments(req, res) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const filter = {};
  if (typeof req.query.status === "string") {
    const requestedStatuses = req.query.status.split(",").filter((status) => PAYMENT_STATUSES.has(status));
    if (requestedStatuses.length === 1) filter.status = requestedStatuses[0];
    else if (requestedStatuses.length > 1) filter.status = { $in: requestedStatuses };
  }
  if (req.query.provider === "datenexa_wallet") filter.provider = "datenexa_wallet";
  if (req.query.refundEligible === "true") {
    filter.$and = [{ $or: [{ clientConfirmedAt: null }, { partnerConfirmedAt: null }] }];
  }
  try {
  if (typeof req.query.q === "string" && req.query.q.trim()) {
    const escaped = req.query.q.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const search = new RegExp(escaped, "i");
    const matchedUsers = await User.find({ $or: [{ email: search }, { username: search }, { firstName: search }, { lastName: search }] }).select("_id").limit(100).lean();
    const userIds = matchedUsers.map((user) => user._id);
    filter.$or = [{ bookingReference: search }, { providerTransactionId: search }, ...(userIds.length ? [{ payer: { $in: userIds } }, { partner: { $in: userIds } }] : [])];
  }
    const [records, total] = await Promise.all([
      Payment.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).populate("payer", "firstName lastName username email accountType avatar profileImage").populate("partner", "firstName lastName username email accountType avatar profileImage").populate("refundRequestedBy", "firstName lastName username").populate("refundInitiatedBy", "firstName lastName username").populate({ path: "datingRequest", populate: { path: "post", select: "title budget" } }).lean(),
      Payment.countDocuments(filter),
    ]);
    const payerIds = records.map((record) => record.payer?._id).filter(Boolean);
    const payerWallets = await Wallet.find({ user: { $in: payerIds } }).select("user availablePaisa").lean();
    const payerWalletByUser = new Map(payerWallets.map((wallet) => [String(wallet.user), wallet.availablePaisa]));
    res.set("Cache-Control", "private, no-store");
    return res.json({ success: true, payments: records.map((record) => ({ ...serializePayment(record), payerWalletAvailablePaisa: payerWalletByUser.get(String(record.payer?._id)) || 0 })), pagination: { page, pageSize: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) } });
  } catch (error) {
    console.error("Payment list failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load payments." });
  }
}

export async function reviewAdminPayment(req, res) {
  const { action, evidenceReference, note, providerCustodyConfirmed } = req.body || {};
  const normalizedEvidence = typeof evidenceReference === "string" ? evidenceReference.trim().slice(0, 160) : "";
  const normalizedNote = typeof note === "string" ? note.trim().slice(0, 1000) : "";
  if (!mongoose.isValidObjectId(req.params.paymentId)) return res.status(400).json({ success: false, message: "Payment ID is not valid." });
  const validActions = new Set(["verify", "hold", "reject", "dispute", "return_to_hold", "authorize_release", "refund_approve", "refund_reject", "refund_issue"]);
  if (action === "return_to_hold" && !normalizedNote) return res.status(400).json({ success: false, message: "Add an Admin review note before returning a disputed payment to hold." });
  if (!validActions.has(action)) return res.status(400).json({ success: false, message: "Choose a valid payment action." });
  if (["hold", "authorize_release"].includes(action)) return res.status(503).json({ success: false, paymentEnabled: false, message: "Provider custody and settlement are disabled because no approved payment adapter is configured. No funds were held or released." });
  if (["verify", "hold", "reject"].includes(action) && !normalizedEvidence && !normalizedNote) return res.status(400).json({ success: false, message: "Add a provider reference or review note for the audit log." });
  if (["refund_approve", "refund_reject", "refund_issue"].includes(action) && normalizedNote.length < 5) return res.status(400).json({ success: false, message: "Add an Admin decision note of at least 5 characters for this refund." });
  if (action === "hold" && (providerCustodyConfirmed !== true || !normalizedEvidence)) return res.status(400).json({ success: false, message: "Confirm provider-side custody and enter its confirmation reference before recording a hold." });
  if (action === "verify" && !normalizedEvidence) return res.status(400).json({ success: false, message: "Enter the transaction ID or provider verification reference." });
  try {
    const requestId = req.get("idempotency-key")?.trim();
    if (!requestId || requestId.length > 100) return res.status(400).json({ success: false, message: "A valid Idempotency-Key is required for this financial action." });
    if (await PaymentAuditLog.exists({ actor: req.auth.userId, requestId })) return res.status(409).json({ success: false, message: "This action was already processed. Refresh the payment record." });
    if (["refund_approve", "refund_reject", "refund_issue"].includes(action)) {
      const session = await mongoose.startSession();
      let reviewedPayment;
      try {
        await session.withTransaction(async () => {
          const payment = await Payment.findById(req.params.paymentId).session(session);
          if (!payment) throw Object.assign(new Error("Payment was not found."), { httpStatus: 404 });
          if (payment.provider !== "datenexa_wallet") throw Object.assign(new Error("Only DateNexa wallet payments can be refunded to the member's main balance."), { httpStatus: 409 });
          if (payment.clientConfirmedAt && payment.partnerConfirmedAt) throw Object.assign(new Error("Both parties confirmed completion; this payment is no longer refundable."), { httpStatus: 409 });
          const refundEligibleStatuses = ["HELD", "RELEASE_PENDING", "DISPUTED"];
          if (action === "refund_issue" && !refundEligibleStatuses.includes(payment.status)) throw Object.assign(new Error("This payment is not eligible for a direct wallet refund."), { httpStatus: 409 });
          if (["refund_approve", "refund_reject"].includes(action) && payment.status !== "REFUND_PENDING") throw Object.assign(new Error("This payment is not waiting for a refund decision."), { httpStatus: 409 });
          const fromStatus = payment.status;
          if (action === "refund_issue") {
            payment.preRefundStatus = payment.status;
            payment.refundReason = normalizedNote;
            payment.refundInitiatedBy = req.auth.userId;
            payment.refundInitiatedAt = new Date();
          }
          const amountPaisa = Math.round(payment.amount * 100);
          if (!Number.isSafeInteger(amountPaisa) || amountPaisa < 1) throw Object.assign(new Error("Payment amount is invalid."), { httpStatus: 409 });
          if (action === "refund_approve" || action === "refund_issue") {
            const payerWallet = await Wallet.findOne({ user: payment.payer }).session(session);
            if (!payerWallet) throw Object.assign(new Error("Payer wallet not found. Refund remains pending for manual review."), { httpStatus: 409 });
            const originalStatus = action === "refund_issue" ? payment.status : payment.preRefundStatus;
            const refundFeePaisa = Math.round(amountPaisa * 0.1);
            const refundAmountPaisa = amountPaisa - refundFeePaisa;
            if (["HELD", "RELEASE_PENDING", "DISPUTED"].includes(originalStatus)) {
              if (payerWallet.heldPaisa < amountPaisa) throw Object.assign(new Error("Held balance does not cover this refund. Request remains pending for manual review."), { httpStatus: 409 });
              payerWallet.heldPaisa -= amountPaisa;
            } else if (originalStatus === "RELEASED") {
              const partnerWallet = await Wallet.findOne({ user: payment.partner }).session(session);
              if (!partnerWallet || partnerWallet.availablePaisa < refundAmountPaisa) throw Object.assign(new Error("Partner available balance cannot cover this refund after the 10% deduction. Request remains pending for manual review."), { httpStatus: 409 });
              partnerWallet.availablePaisa -= refundAmountPaisa;
              await partnerWallet.save({ session });
              await WalletLedger.create([{ wallet: partnerWallet._id, user: payment.partner, kind: "refund_debit", referenceType: "refund", referenceId: payment._id, amountPaisa: refundAmountPaisa, idempotencyKey: `${requestId}:debit`, balanceAfterPaisa: partnerWallet.availablePaisa, note: "Partner wallet debited for a 90% refund to the payer; 10% retained." }], { session });
            } else {
              throw Object.assign(new Error("Original payment state is missing. Request remains pending for manual review."), { httpStatus: 409 });
            }
            payerWallet.availablePaisa += refundAmountPaisa;
            await payerWallet.save({ session });
            await WalletLedger.create([{ wallet: payerWallet._id, user: payment.payer, kind: "refund_credit", referenceType: "refund", referenceId: payment._id, amountPaisa: refundAmountPaisa, idempotencyKey: `${requestId}:credit`, balanceAfterPaisa: payerWallet.availablePaisa, note: "90% refund credited to the payer main DateNexa wallet; 10% retained." }], { session });
            payment.status = "REFUNDED";
            payment.preRefundStatus = originalStatus;
            payment.refundAmount = refundAmountPaisa / 100;
            payment.refundFeeAmount = refundFeePaisa / 100;
            if (action === "refund_issue") {
              payment.refundReason = normalizedNote;
              payment.refundInitiatedBy = req.auth.userId;
              payment.refundInitiatedAt = new Date();
            }
          } else {
            if (!["HELD", "RELEASED", "DISPUTED"].includes(payment.preRefundStatus)) throw Object.assign(new Error("Original payment state is missing. Request remains pending for manual review."), { httpStatus: 409 });
            payment.status = payment.preRefundStatus;
          }
          payment.reviewedBy = req.auth.userId;
          payment.reviewNote = normalizedNote;
          await payment.save({ session });
          const auditNote = ["refund_approve", "refund_issue"].includes(action) ? `${normalizedNote} | 10% fee retained; 90% credited to payer wallet.` : normalizedNote;
          await PaymentAuditLog.create([{ actor: req.auth.userId, action, entityType: "payment", entityId: payment._id, fromStatus, toStatus: payment.status, evidenceReference: payment.bookingReference, note: auditNote, requestId }], { session });
          reviewedPayment = payment;
        });
      } finally { await session.endSession(); }
      return res.json({ success: true, payment: serializePayment(reviewedPayment.toObject()) });
    }
    const payment = await Payment.findById(req.params.paymentId);
    if (!payment) return res.status(404).json({ success: false, message: "Payment was not found." });
    const fromStatus = payment.status;
    let toStatus;
    const updates = { reviewedBy: req.auth.userId, reviewNote: normalizedNote };
    if (action === "verify" && fromStatus === "PENDING_VERIFICATION") {
      toStatus = "VERIFIED";
      const commissionRateBps = 1000;
      const split = calculateCommissionSplitPaisa(Math.round(payment.amount * 100));
      const commissionAmount = split.commissionPaisa / 100;
      const providerFeeAmount = 0;
      const taxAmount = 0;
      Object.assign(updates, { verifiedAt: new Date(), providerTransactionId: payment.providerTransactionId || normalizedEvidence, providerCheckReference: normalizedEvidence, commissionRateBps, commissionAmount, providerFeeAmount, taxAmount, partnerAmount: split.partnerPaisa / 100 });
    } else if (action === "hold" && fromStatus === "VERIFIED") {
      toStatus = "HELD";
      Object.assign(updates, { heldAt: new Date(), custodyReference: normalizedEvidence });
    } else if (action === "reject" && fromStatus === "PENDING_VERIFICATION") {
      toStatus = "REJECTED";
    } else if (action === "dispute" && ["HELD", "RELEASE_PENDING"].includes(fromStatus)) {
      toStatus = "DISPUTED";
    } else if (action === "return_to_hold" && fromStatus === "DISPUTED" && payment.provider === "datenexa_wallet") {
      toStatus = "HELD";
      Object.assign(updates, { heldAt: payment.heldAt || new Date(), reviewNote: normalizedNote });
    } else if (action === "authorize_release" && fromStatus === "HELD") {
      if (!payment.clientConfirmedAt || !payment.partnerConfirmedAt) return res.status(409).json({ success: false, message: "Both client and partner completion confirmations are required before settlement." });
      return res.status(409).json({ success: false, message: "A live provider settlement adapter is not configured. No funds were released." });
    } else {
      return res.status(409).json({ success: false, message: `Cannot ${action.replaceAll("_", " ")} a payment in ${fromStatus} status.` });
    }
    payment.set({ ...updates, status: toStatus });
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        if (action === "return_to_hold") {
          const heldWallet = await Wallet.findOne({ user: payment.payer }).session(session);
          const amountPaisa = Math.round(payment.amount * 100);
          if (!heldWallet || !Number.isSafeInteger(amountPaisa) || heldWallet.heldPaisa < amountPaisa) throw Object.assign(new Error("The wallet no longer contains the full reserved amount. Payment remains disputed for review."), { httpStatus: 409 });
        }
        await payment.save({ session });
        await PaymentAuditLog.create([{ actor: req.auth.userId, action, entityType: "payment", entityId: payment._id, fromStatus, toStatus, evidenceReference: normalizedEvidence || null, note: normalizedNote, requestId }], { session });
      });
    } finally { await session.endSession(); }
    return res.json({ success: true, payment: serializePayment(payment.toObject()) });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "A duplicate transaction or action reference was detected. No change was saved." });
    console.error("Payment review failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update the payment. Review the audit log before retrying." });
  }
}

export async function listAdminWithdrawals(req, res) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const filter = {};
  if (["PENDING", "APPROVED", "PAID", "REJECTED"].includes(req.query.status)) filter.status = req.query.status;
  try {
    const [records, total] = await Promise.all([
      Withdrawal.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).populate("partner", "firstName lastName username avatar profileImage").lean(),
      Withdrawal.countDocuments(filter),
    ]);
    const withdrawalIds = records.map((item) => item._id);
    const partnerIds = records.map((item) => item.partner?._id).filter(Boolean);
    const [wallets, holdEntries] = await Promise.all([
      Wallet.find({ user: { $in: partnerIds } }).select("user availablePaisa heldPaisa").lean(),
      WalletLedger.find({ referenceType: "payout", referenceId: { $in: withdrawalIds }, kind: "payout_hold" }).select("referenceId amountPaisa").lean(),
    ]);
    const walletByUser = new Map(wallets.map((wallet) => [String(wallet.user), wallet]));
    const holdByWithdrawal = new Map(holdEntries.map((entry) => [String(entry.referenceId), entry.amountPaisa]));
    return res.json({ success: true, withdrawals: records.map((item) => {
      const wallet = walletByUser.get(String(item.partner?._id));
      const reservedPaisa = holdByWithdrawal.get(String(item._id)) || 0;
      return { id: String(item._id), partner: formatUser(item.partner), amount: item.amountPaisa / 100, amountPaisa: item.amountPaisa, currency: item.currency, method: item.method, destinationMasked: item.destinationMasked, destinationDetails: item.destinationDetails, status: item.status, payoutReference: item.payoutReference, walletAvailablePaisa: wallet?.availablePaisa || 0, walletHeldPaisa: wallet?.heldPaisa || 0, reservedPaisa, reserveVerified: reservedPaisa === item.amountPaisa, createdAt: item.createdAt };
    }), pagination: { page, pageSize: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) } });
  } catch (error) {
    console.error("Withdrawal list failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load withdrawal requests." });
  }
}

export async function reviewAdminWithdrawal(req, res) {
  const { action, payoutReference, note, confirmManualTransfer } = req.body || {};
  const reference = typeof payoutReference === "string" ? payoutReference.trim().slice(0, 160) : "";
  const cleanNote = typeof note === "string" ? note.trim().slice(0, 1000) : "";
  if (!mongoose.isValidObjectId(req.params.withdrawalId) || !["approve", "reject", "mark_paid"].includes(action)) return res.status(400).json({ success: false, message: "Withdrawal request or action is not valid." });
  if (action === "mark_paid" && (!reference || confirmManualTransfer !== true)) return res.status(400).json({ success: false, message: "Confirm that the manual transfer was sent and enter its transaction reference." });
  try {
    const requestId = req.get("idempotency-key")?.trim();
    if (!requestId || requestId.length > 100) return res.status(400).json({ success: false, message: "A valid Idempotency-Key is required for this financial action." });
    if (await PaymentAuditLog.exists({ actor: req.auth.userId, requestId })) return res.status(409).json({ success: false, message: "This action was already processed. Refresh the withdrawal request." });
    const withdrawal = await Withdrawal.findById(req.params.withdrawalId);
    if (!withdrawal) return res.status(404).json({ success: false, message: "Withdrawal request was not found." });
    const fromStatus = withdrawal.status;
    const transitions = { approve: ["PENDING", "APPROVED"], reject: ["PENDING", "REJECTED"], mark_paid: ["APPROVED", "PAID"] };
    const [requiredStatus, nextStatus] = transitions[action];
    if (fromStatus !== requiredStatus) return res.status(409).json({ success: false, message: `Cannot ${action.replaceAll("_", " ")} a withdrawal in ${fromStatus} status.` });
    withdrawal.status = nextStatus;
    withdrawal.reviewedBy = req.auth.userId;
    withdrawal.reviewedAt = new Date();
    withdrawal.note = cleanNote;
    if (action === "mark_paid") withdrawal.payoutReference = reference;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        if (action === "reject" || action === "mark_paid") {
          const holdEntry = await WalletLedger.findOne({ referenceType: "payout", referenceId: withdrawal._id, kind: "payout_hold" }).session(session);
          if (!holdEntry || holdEntry.amountPaisa !== withdrawal.amountPaisa) throw Object.assign(new Error("The withdrawal does not have a matching reserved wallet ledger entry. No payout status was changed."), { httpStatus: 409 });
          const wallet = await Wallet.findOne({ user: withdrawal.partner }).session(session);
          if (!wallet || wallet.heldPaisa < withdrawal.amountPaisa) throw Object.assign(new Error("The partner wallet hold could not be reconciled. No payout status was changed."), { httpStatus: 409 });
          wallet.heldPaisa -= withdrawal.amountPaisa;
          if (action === "reject") wallet.availablePaisa += withdrawal.amountPaisa;
          await wallet.save({ session });
          await WalletLedger.create([{ wallet: wallet._id, user: withdrawal.partner, kind: action === "reject" ? "payout_release" : "payout", referenceType: "payout", referenceId: withdrawal._id, amountPaisa: withdrawal.amountPaisa, idempotencyKey: requestId, balanceAfterPaisa: wallet.availablePaisa, note: action === "reject" ? "Withdrawal rejected; reserved wallet amount returned." : `Admin recorded manual ${withdrawal.method} payout ${reference}.` }], { session });
        }
        await withdrawal.save({ session });
        await PaymentAuditLog.create([{ actor: req.auth.userId, action, entityType: "withdrawal", entityId: withdrawal._id, fromStatus, toStatus: nextStatus, evidenceReference: reference || null, note: cleanNote, requestId }], { session });
      });
    } finally { await session.endSession(); }
    return res.json({ success: true, withdrawal: { id: String(withdrawal._id), status: withdrawal.status, payoutReference: withdrawal.payoutReference, amountPaisa: withdrawal.amountPaisa } });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This withdrawal action was already recorded." });
    console.error("Withdrawal review failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update the withdrawal request." });
  }
}

export async function getCommissionSettings(_req, res) {
  try {
    const settings = await CommissionSettings.findOneAndUpdate({ key: "main" }, { $setOnInsert: { key: "main" } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
    return res.json({ success: true, settings: serializeCommission(settings) });
  } catch (error) {
    console.error("Commission settings read failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load commission settings." });
  }
}

export async function updateCommissionSettings(req, res) {
  const { commissionPercent, providerFeePercent, taxPercent } = req.body || {};
  const valid = [commissionPercent, providerFeePercent, taxPercent].every((value) => Number.isFinite(value) && value >= 0 && value <= 100);
  if (!valid || commissionPercent !== 10 || providerFeePercent !== 0 || taxPercent !== 0) return res.status(400).json({ success: false, message: "The DateNexa business model is fixed at 10% commission and 90% partner share, with no additional configured deductions." });
  try {
    let settings;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        settings = await CommissionSettings.findOneAndUpdate({ key: "main" }, { $set: { commissionRateBps: 1000, providerFeeBps: 0, taxBps: 0, updatedBy: req.auth.userId } }, { upsert: true, new: true, runValidators: true, session }).lean();
        await PaymentAuditLog.create([{ actor: req.auth.userId, action: "update_commission", entityType: "commission", entityId: settings._id, note: `Commission ${commissionPercent}%; provider fee ${providerFeePercent}%; tax ${taxPercent}%.` }], { session });
      });
    } finally { await session.endSession(); }
    return res.json({ success: true, settings: serializeCommission(settings) });
  } catch (error) {
    console.error("Commission settings update failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not save commission settings." });
  }
}

export async function listPaymentAuditLog(req, res) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  try {
    const [logs, total] = await Promise.all([PaymentAuditLog.find().sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).populate("actor", "firstName lastName username").lean(), PaymentAuditLog.countDocuments()]);
    return res.json({ success: true, logs: logs.map((log) => ({ id: String(log._id), actor: formatUser(log.actor), action: log.action, entityType: log.entityType, entityId: String(log.entityId), fromStatus: log.fromStatus, toStatus: log.toStatus, evidenceReference: log.evidenceReference, note: log.note, createdAt: log.createdAt })), pagination: { page, pageSize: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) } });
  } catch (error) {
    console.error("Payment audit lookup failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load payment activity." });
  }
}

function formatUser(user) { return user ? { id: String(user._id), name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || "Member", username: user.username || "", email: user.email || "", accountType: user.accountType || "", avatar: user.avatar || user.profileImage || null } : null; }
function serializePayment(payment) { return { id: String(payment._id), bookingReference: payment.bookingReference, paymentType: payment.datingRequest ? "dating" : payment.booking ? "booking" : "manual", postTitle: payment.datingRequest?.post?.title || "", payer: formatUser(payment.payer), partner: formatUser(payment.partner), amount: payment.amount, currency: payment.currency, method: payment.method, provider: payment.provider, providerTransactionId: payment.providerTransactionId, proofUrl: payment.proofUrl, status: payment.status, clientConfirmedAt: payment.clientConfirmedAt, partnerConfirmedAt: payment.partnerConfirmedAt, commissionAmount: payment.commissionAmount, partnerAmount: payment.partnerAmount, providerFeeAmount: payment.providerFeeAmount, taxAmount: payment.taxAmount, providerCheckReference: payment.providerCheckReference, custodyReference: payment.custodyReference, reviewNote: payment.reviewNote, refundReason: payment.refundReason, refundRequestedAt: payment.refundRequestedAt, refundRequestedBy: formatUser(payment.refundRequestedBy), refundInitiatedAt: payment.refundInitiatedAt, refundInitiatedBy: formatUser(payment.refundInitiatedBy), refundAmount: payment.refundAmount, refundFeeAmount: payment.refundFeeAmount, preRefundStatus: payment.preRefundStatus, createdAt: payment.createdAt, updatedAt: payment.updatedAt }; }
function serializeCommission(settings) { return { commissionPercent: settings.commissionRateBps / 100, providerFeePercent: settings.providerFeeBps / 100, taxPercent: settings.taxBps / 100 }; }
