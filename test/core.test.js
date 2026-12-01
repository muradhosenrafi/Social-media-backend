import test from "node:test";
import assert from "node:assert/strict";
import User from "../model/userSchima.js";
import PartnerProfile from "../model/partnerProfileSchema.js";
import Booking from "../model/bookingSchema.js";
import Wallet from "../model/walletSchema.js";
import TopUpRequest from "../model/topUpRequestSchema.js";
import Withdrawal from "../model/withdrawalSchema.js";
import { calculateCommissionSplitPaisa } from "../services/financialMath.js";
import { getPaymentInstructions } from "../controllers/walletControllers.js";
import { paymentProvider } from "../services/paymentProviderAdapter.js";

test("account type defaults to client, accepts partner selection, and rejects unsupported roles", async () => {
  const client = new User({ username: "client.one", password: "password123" });
  assert.equal(client.accountType, "client");
  assert.notEqual(User.schema.path("accountType").options.immutable, true);
  const partner = new User({ username: "partner.one", password: "password123", accountType: "partner" });
  await assert.doesNotReject(partner.validate());
  const invalid = new User({ username: "partner.one", password: "password123", accountType: "admin" });
  const validationError = await invalid.validate().then(() => null, (error) => error);
  assert.match(validationError.errors.accountType.message, /`admin` is not a valid enum value/);
});

test("partner service prices must be integer paisa", async () => {
  const invalid = new PartnerProfile({ user: "507f191e810c19729de860ea", services: [{ name: "Consultation", pricePaisa: 101.5 }] });
  const validationError = await invalid.validate().then(() => null, (error) => error);
  assert.match(validationError.errors["services.0.pricePaisa"].message, /integer paisa/);
  const valid = new PartnerProfile({ user: "507f191e810c19729de860ea", services: [{ name: "Consultation", pricePaisa: 10200 }] });
  await assert.doesNotReject(valid.validate());
});

test("booking amount snapshot rejects floating point currency", async () => {
  const booking = new Booking({
    reference: "DN-TEST",
    client: "507f191e810c19729de860ea",
    partner: "507f191e810c19729de860eb",
    partnerProfile: "507f191e810c19729de860ec",
    serviceId: "507f191e810c19729de860ed",
    serviceSnapshot: { name: "Consultation", durationMinutes: 60, amountPaisa: 2000.5 },
    scheduledAt: new Date(Date.now() + 3600000),
  });
  const validationError = await booking.validate().then(() => null, (error) => error);
  assert.match(validationError.errors["serviceSnapshot.amountPaisa"].message, /integer paisa/);
});

test("wallet balances cannot be negative or fractional paisa", async () => {
  const wallet = new Wallet({ user: "507f191e810c19729de860ea", availablePaisa: -1, heldPaisa: 3.5 });
  const error = await wallet.validate().then(() => null, (validationError) => validationError);
  assert.ok(error.errors.availablePaisa);
  assert.ok(error.errors.heldPaisa);
});

test("partner withdrawals require an integer-paisa amount and payout destination", async () => {
  const withdrawal = new Withdrawal({ partner: "507f191e810c19729de860ea", idempotencyKey: "withdraw-once", amountPaisa: 75000, method: "bkash", destinationMasked: "••••6068", destinationDetails: { accountNumber: "01810456068" } });
  await assert.doesNotReject(withdrawal.validate());
  withdrawal.amountPaisa = 75000.5;
  const error = await withdrawal.validate().then(() => null, (validationError) => validationError);
  assert.ok(error.errors.amountPaisa);
});

test("top-up requests require an integer-paisa amount", async () => {
  const topUp = new TopUpRequest({ client: "507f191e810c19729de860ea", booking: "507f191e810c19729de860eb", bookingReference: "DN-TEST", idempotencyKey: "once", amountPaisa: 100.1, method: "bkash", transactionReference: "TX-123", proofUrl: "https://proof.example/item" });
  const error = await topUp.validate().then(() => null, (validationError) => validationError);
  assert.ok(error.errors.amountPaisa);
  const mobileWalletTopUp = new TopUpRequest({ client: "507f191e810c19729de860ea", booking: "507f191e810c19729de860eb", bookingReference: "DN-MOBILE", idempotencyKey: "once-mobile", amountPaisa: 10000, method: "bkash", transactionReference: "TX-456", senderNumber: "+8801712345678" });
  await assert.doesNotReject(mobileWalletTopUp.validate());
  const walletTopUp = new TopUpRequest({ client: "507f191e810c19729de860ea", idempotencyKey: "once-wallet", amountPaisa: 25000, method: "nagad", transactionReference: "TX-WALLET", senderNumber: "01812345678" });
  await assert.doesNotReject(walletTopUp.validate());
  walletTopUp.verifiedAmountPaisa = 12000;
  await assert.doesNotReject(walletTopUp.validate());
  walletTopUp.verifiedAmountPaisa = 12000.5;
  const actualAmountError = await walletTopUp.validate().then(() => null, (validationError) => validationError);
  assert.ok(actualAmountError.errors.verifiedAmountPaisa);
});

test("provider adapter cannot enable live custody from environment configuration", async () => {
  assert.equal(paymentProvider.isConfigured, false);
  await assert.rejects(paymentProvider.holdFunds(), /Provider-side custody is unavailable/);
  await assert.rejects(paymentProvider.releaseSettlement(), /Provider settlement is unavailable/);
});

test("commission uses integer paisa and preserves the 10/90 split", () => {
  assert.deepEqual(calculateCommissionSplitPaisa(200000), { amountPaisa: 200000, commissionPaisa: 20000, partnerPaisa: 180000 });
  assert.deepEqual(calculateCommissionSplitPaisa(1), { amountPaisa: 1, commissionPaisa: 0, partnerPaisa: 1 });
  assert.throws(() => calculateCommissionSplitPaisa(2.5), /integer paisa/);
});

test("bKash and Nagad instructions return the DateNexa receiver and allow environment overrides", async () => {
  const previousBkash = process.env.BKASH_RECEIVING_NUMBER;
  const previousNagad = process.env.NAGAD_RECEIVING_NUMBER;
  async function response(method) {
    let body;
    await getPaymentInstructions({ query: { method } }, { json(value) { body = value; return value; }, status() { return this; } });
    return body;
  }
  try {
    delete process.env.BKASH_RECEIVING_NUMBER;
    delete process.env.NAGAD_RECEIVING_NUMBER;
    assert.equal((await response("bkash")).receiverNumber, "01810456068");
    assert.equal((await response("nagad")).receiverNumber, "01810456068");
    process.env.BKASH_RECEIVING_NUMBER = "01900000000";
    assert.equal((await response("bkash")).receiverNumber, "01900000000");
  } finally {
    if (previousBkash === undefined) delete process.env.BKASH_RECEIVING_NUMBER; else process.env.BKASH_RECEIVING_NUMBER = previousBkash;
    if (previousNagad === undefined) delete process.env.NAGAD_RECEIVING_NUMBER; else process.env.NAGAD_RECEIVING_NUMBER = previousNagad;
  }
});

test("bank instructions require configured receiving details", async () => {
  const names = ["BANK_RECEIVING_BANK", "BANK_RECEIVING_ACCOUNT_NAME", "BANK_RECEIVING_ACCOUNT_NUMBER", "BANK_RECEIVING_BRANCH", "BANK_RECEIVING_ROUTING_NUMBER"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  async function response() {
    let body;
    await getPaymentInstructions({ query: { method: "bank" } }, { json(value) { body = value; return value; }, status() { return this; } });
    return body;
  }
  try {
    for (const name of names) delete process.env[name];
    assert.equal((await response()).configured, false);
    process.env.BANK_RECEIVING_BANK = "Example Bank";
    process.env.BANK_RECEIVING_ACCOUNT_NAME = "DateNexa";
    process.env.BANK_RECEIVING_ACCOUNT_NUMBER = "1234567890";
    process.env.BANK_RECEIVING_BRANCH = "Dhaka";
    const configured = await response();
    assert.equal(configured.configured, true);
    assert.equal(configured.bank.accountNumber, "1234567890");
  } finally {
    for (const name of names) if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name];
  }
});
