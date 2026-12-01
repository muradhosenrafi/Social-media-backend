import mongoose from "mongoose";
import Wallet from "../model/walletSchema.js";
import TopUpRequest from "../model/topUpRequestSchema.js";
import WalletLedger from "../model/walletLedgerSchema.js";
import PaymentAuditLog from "../model/paymentAuditLogSchema.js";
import Booking from "../model/bookingSchema.js";
import Withdrawal from "../model/withdrawalSchema.js";
import User from "../model/userSchima.js";
import PartnerProfile from "../model/partnerProfileSchema.js";

const PAGE_SIZE = 20;

export async function getPaymentInstructions(req, res) {
  const method = req.query.method;
  if (!["bkash", "nagad", "bank"].includes(method)) return res.status(400).json({ success: false, message: "Choose bKash, Nagad, or bank transfer." });
  if (method === "bank") {
    const bank = { bankName: process.env.BANK_RECEIVING_BANK?.trim() || "", accountName: process.env.BANK_RECEIVING_ACCOUNT_NAME?.trim() || "", accountNumber: process.env.BANK_RECEIVING_ACCOUNT_NUMBER?.trim() || "", branch: process.env.BANK_RECEIVING_BRANCH?.trim() || "", routingNumber: process.env.BANK_RECEIVING_ROUTING_NUMBER?.trim() || "" };
    const configured = Boolean(bank.bankName && bank.accountName && bank.accountNumber && bank.branch);
    return res.json({ success: true, method, configured, bank: configured ? bank : null, message: configured ? "" : "Bank receiving details have not been configured yet." });
  }
  const fallbackNumber = "01810456068";
  const configuredNumber = method === "bkash" ? process.env.BKASH_RECEIVING_NUMBER?.trim() : process.env.NAGAD_RECEIVING_NUMBER?.trim();
  const receiverNumber = configuredNumber || fallbackNumber;
  return res.json({ success: true, method, configured: Boolean(receiverNumber), receiverNumber: receiverNumber || null });
}

export async function getMyWallet(req, res) {
  try {
    const user = await User.findOne({ _id: req.auth.userId, role: "member", isVerified: true }).select("accountType").lean();
    if (!user || !["client", "partner"].includes(user.accountType || "client")) return res.status(403).json({ success: false, message: "A verified Client or Partner account is required." });
    const accountType = user.accountType || "client";
    const wallet = await Wallet.findOne({ user: req.auth.userId }).lean();
    const [topUps, withdrawals, ledger] = await Promise.all([
      accountType === "client" ? TopUpRequest.find({ client: req.auth.userId }).sort({ createdAt: -1 }).limit(50).lean() : Promise.resolve([]),
      accountType === "partner" ? Withdrawal.find({ partner: req.auth.userId }).sort({ createdAt: -1 }).limit(50).lean() : Promise.resolve([]),
      WalletLedger.find({ user: req.auth.userId }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    return res.set("Cache-Control", "private, no-store").json({ success: true, wallet: { availablePaisa: wallet?.availablePaisa || 0, heldPaisa: wallet?.heldPaisa || 0, refundCreditPaisa: wallet?.refundCreditPaisa || 0, currency: "BDT" }, topUps: topUps.map(serializeTopUp), withdrawals: withdrawals.map((item) => serializeWithdrawal(item, false)), ledger: ledger.map(serializeLedger) });
  } catch (error) {
    console.error("Wallet lookup failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load the wallet." });
  }
}

export async function createWithdrawalRequest(req, res) {
  const { amountPaisa, method, destination, bankName, accountName, branch, routingNumber } = req.body || {};
  const requestId = req.get("idempotency-key")?.trim();
  if (!requestId || requestId.length > 100) return res.status(400).json({ success: false, message: "A valid Idempotency-Key is required." });
  if (!Number.isSafeInteger(amountPaisa) || amountPaisa < 100 || amountPaisa > 100000000) return res.status(400).json({ success: false, message: "Enter a withdrawal amount between ৳1 and ৳1,000,000." });
  if (!["bkash", "nagad", "bank"].includes(method) || typeof destination !== "string") return res.status(400).json({ success: false, message: "Choose bKash, Nagad, or bank transfer and enter your payout account." });
  if (!await PartnerProfile.exists({ user: req.auth.userId, status: "approved" })) return res.status(403).json({ success: false, message: "An Admin-approved Partner profile is required before requesting a payout." });
  const cleanDestination = destination.trim().replace(/\s+/g, " ");
  const accountDigits = cleanDestination.replace(/\D/g, "");
  if (!/^[+A-Za-z0-9][+A-Za-z0-9\s-]{5,39}$/.test(cleanDestination) || accountDigits.length < 8) return res.status(400).json({ success: false, message: "Enter a valid receiving phone number or bank account number." });
  const details = { accountNumber: cleanDestination, bankName: typeof bankName === "string" ? bankName.trim().slice(0, 100) : "", accountName: typeof accountName === "string" ? accountName.trim().slice(0, 100) : "", branch: typeof branch === "string" ? branch.trim().slice(0, 100) : "", routingNumber: typeof routingNumber === "string" ? routingNumber.trim().slice(0, 40) : "" };
  if (method === "bank" && (!details.bankName || !details.accountName)) return res.status(400).json({ success: false, message: "Enter the bank name and account holder name." });
  const masked = `${"•".repeat(Math.max(0, accountDigits.length - 4))}${accountDigits.slice(-4)}`;
  const session = await mongoose.startSession();
  let withdrawal;
  try {
    await session.withTransaction(async () => {
      const wallet = await Wallet.findOne({ user: req.auth.userId }).session(session);
      if (!wallet || wallet.availablePaisa < amountPaisa) throw Object.assign(new Error("Your available wallet balance is not enough for this withdrawal."), { httpStatus: 409 });
      wallet.availablePaisa -= amountPaisa;
      wallet.heldPaisa += amountPaisa;
      await wallet.save({ session });
      withdrawal = new Withdrawal({ partner: req.auth.userId, idempotencyKey: requestId, amountPaisa, method, destinationMasked: masked, destinationDetails: details, status: "PENDING" });
      await withdrawal.save({ session });
      await WalletLedger.create([{ wallet: wallet._id, user: req.auth.userId, kind: "payout_hold", referenceType: "payout", referenceId: withdrawal._id, amountPaisa, idempotencyKey: `${withdrawal._id}:hold`, balanceAfterPaisa: wallet.availablePaisa, note: `Withdrawal request reserved via ${method}; amount is held pending Admin review.` }], { session });
      await PaymentAuditLog.create([{ actor: req.auth.userId, action: "withdrawal_request", entityType: "withdrawal", entityId: withdrawal._id, fromStatus: "NONE", toStatus: "PENDING", note: `Partner requested ${amountPaisa} paisa via ${method}.`, requestId }], { session });
    });
    return res.status(201).json({ success: true, withdrawal: serializeWithdrawal(withdrawal.toObject(), false), message: "Withdrawal request submitted. Admin will review and send the verified payout manually." });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This withdrawal request was already submitted." });
    console.error("Withdrawal request failed:", error.code || error.message);
    return res.status(503).json({ success: false, message: "Withdrawal was not submitted. MongoDB transaction support is required." });
  } finally { await session.endSession(); }
}

export async function createTopUpRequest(req, res) {
  const { bookingId, amountPaisa: submittedAmount, method, transactionReference, senderNumber } = req.body || {};
  const key = req.get("idempotency-key")?.trim();
  if (!key || key.length > 100) return res.status(400).json({ success: false, message: "A valid Idempotency-Key is required." });
  if (!["bkash", "nagad", "bank"].includes(method) || typeof transactionReference !== "string" || !transactionReference.trim() || transactionReference.trim().length > 160) return res.status(400).json({ success: false, message: "Choose bKash, Nagad, or bank transfer and enter the transaction/reference ID." });
  if (typeof senderNumber !== "string" || !/^\+?[0-9][0-9\s-]{7,18}$/.test(senderNumber.trim())) return res.status(400).json({ success: false, message: "Enter the sender phone or bank account number used for this transfer." });
  const hasBooking = bookingId !== undefined && bookingId !== null && bookingId !== "";
  if (hasBooking && !mongoose.isValidObjectId(bookingId)) return res.status(400).json({ success: false, message: "The booking reference is not valid." });
  if (!hasBooking && (!Number.isSafeInteger(submittedAmount) || submittedAmount < 100 || submittedAmount > 100000000)) return res.status(400).json({ success: false, message: "Enter a wallet top-up amount between ৳1 and ৳1,000,000." });
  const session = await mongoose.startSession();
  let request;
  try {
    await session.withTransaction(async () => {
      const booking = hasBooking ? await Booking.findOne({ _id: bookingId, client: req.auth.userId, status: "accepted_waiting_payment", topUpRequestId: null }).session(session) : null;
      if (hasBooking && !booking) throw Object.assign(new Error("This booking is not waiting for payment or already has a top-up request."), { httpStatus: 409 });
      const amountPaisa = booking ? booking.serviceSnapshot.amountPaisa : submittedAmount;
      if (!Number.isSafeInteger(amountPaisa) || amountPaisa < 100 || amountPaisa > 100000000) throw Object.assign(new Error("This booking amount is outside the supported payment range."), { httpStatus: 400 });
      request = new TopUpRequest({ client: req.auth.userId, booking: booking?._id || null, bookingReference: booking?.reference || "", idempotencyKey: key, amountPaisa, method, transactionReference: transactionReference.trim(), senderNumber: senderNumber.trim(), status: "pending" });
      await request.save({ session });
      if (booking) {
        booking.topUpRequestId = request._id;
        await booking.save({ session });
      }
    });
    return res.status(201).json({ success: true, topUp: serializeTopUp(request.toObject()) });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This transaction reference or request was already submitted." });
    console.error("Top-up request failed:", error.code || error.message);
    return res.status(503).json({ success: false, message: "The request was not saved. MongoDB transaction support is required." });
  } finally { await session.endSession(); }
}

export async function listAdminTopUps(req, res) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const status = ["pending", "approved", "rejected"].includes(req.query.status) ? req.query.status : undefined;
  const filter = status ? { status } : {};
  try {
    const [requests, total] = await Promise.all([
      TopUpRequest.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).populate("client", "username firstName lastName email").lean(),
      TopUpRequest.countDocuments(filter),
    ]);
    return res.set("Cache-Control", "private, no-store").json({ success: true, topUps: requests.map(serializeTopUp), pagination: { page, pageSize: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) } });
  } catch (error) {
    console.error("Admin top-up list failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load top-up requests." });
  }
}

export async function reviewTopUpRequest(req, res) {
  const { action, evidenceReference, reason, verifiedExternally, verifiedAmountPaisa } = req.body || {};
  const evidence = typeof evidenceReference === "string" ? evidenceReference.trim().slice(0, 160) : "";
  const note = typeof reason === "string" ? reason.trim().slice(0, 1000) : "";
  const requestId = req.get("idempotency-key")?.trim();
  if (!mongoose.isValidObjectId(req.params.topUpId) || !["approve", "reject"].includes(action) || !note || !requestId || requestId.length > 100) return res.status(400).json({ success: false, message: "A valid top-up, action, reason, and Idempotency-Key are required." });
  if (action === "approve" && (verifiedExternally !== true || !evidence || !Number.isSafeInteger(verifiedAmountPaisa) || verifiedAmountPaisa < 100 || verifiedAmountPaisa > 100000000)) return res.status(400).json({ success: false, message: "Confirm the received transfer, enter the actual amount received, and provide its verification reference." });
  const session = await mongoose.startSession();
  let topUp;
  try {
    await session.withTransaction(async () => {
      const fromStatus = "pending";
      const toStatus = action === "approve" ? "approved" : "rejected";
      topUp = await TopUpRequest.findOneAndUpdate({ _id: req.params.topUpId, status: fromStatus }, { $set: { status: toStatus, reviewedBy: req.auth.userId, reviewedAt: new Date(), reviewReason: note } }, { new: true, session });
      if (!topUp) throw Object.assign(new Error("Top-up request was not found or was already reviewed."), { httpStatus: 409 });
      if (action === "approve") {
        topUp.verifiedAmountPaisa = verifiedAmountPaisa;
        await topUp.save({ session });
        let wallet = await Wallet.findOne({ user: topUp.client }).session(session);
        if (!wallet) wallet = new Wallet({ user: topUp.client });
        const nextBalance = wallet.availablePaisa + verifiedAmountPaisa;
        if (!Number.isSafeInteger(nextBalance)) throw Object.assign(new Error("Wallet balance limit would be exceeded."), { httpStatus: 409 });
        wallet.availablePaisa = nextBalance;
        await wallet.save({ session });
        await WalletLedger.create([{ wallet: wallet._id, user: topUp.client, kind: "topup", referenceType: "topup", referenceId: topUp._id, amountPaisa: verifiedAmountPaisa, idempotencyKey: requestId, balanceAfterPaisa: wallet.availablePaisa, note: `Admin verified ${topUp.method} payment; requested ${topUp.amountPaisa} paisa, received ${verifiedAmountPaisa} paisa.` }], { session });
      } else if (topUp.booking) await Booking.updateOne({ _id: topUp.booking, topUpRequestId: topUp._id }, { $set: { topUpRequestId: null } }, { session });
      await PaymentAuditLog.create([{ actor: req.auth.userId, action: `topup_${action}`, entityType: "topup", entityId: topUp._id, fromStatus, toStatus, evidenceReference: evidence || null, note, requestId }], { session });
    });
    return res.json({ success: true, topUp: serializeTopUp(topUp.toObject()) });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This top-up credit or admin action was already recorded." });
    console.error("Top-up review failed:", error.code || error.message);
    return res.status(503).json({ success: false, message: "The top-up was not changed. MongoDB transaction support is required for wallet credits." });
  } finally { await session.endSession(); }
}

function serializeTopUp(item) {
  const client = item.client && typeof item.client === "object" ? { id: String(item.client._id), username: item.client.username, name: [item.client.firstName, item.client.lastName].filter(Boolean).join(" ") } : undefined;
  return { id: String(item._id), client, bookingReference: item.bookingReference || null, amountPaisa: item.amountPaisa, verifiedAmountPaisa: item.verifiedAmountPaisa ?? null, method: item.method, transactionReference: item.transactionReference, senderNumber: item.senderNumber, proofUrl: item.proofUrl, status: item.status, reviewedAt: item.reviewedAt, reviewReason: item.reviewReason, createdAt: item.createdAt };
}
function serializeLedger(item) { return { id: String(item._id), kind: item.kind, referenceType: item.referenceType, referenceId: String(item.referenceId), amountPaisa: item.amountPaisa, currency: item.currency, balanceAfterPaisa: item.balanceAfterPaisa, note: item.note, createdAt: item.createdAt }; }
function serializeWithdrawal(item, includeDestination) {
  return { id: String(item._id), amountPaisa: item.amountPaisa, method: item.method, destinationMasked: item.destinationMasked, ...(includeDestination ? { destinationDetails: item.destinationDetails } : {}), status: item.status, payoutReference: item.payoutReference, note: item.note, createdAt: item.createdAt, reviewedAt: item.reviewedAt };
}
