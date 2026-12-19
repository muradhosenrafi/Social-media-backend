import express from "express";
import { rateLimit } from "express-rate-limit";
import { cancelBookingBeforePayment, confirmBookingCompletion, createBookingRequest, listMyBookings, payForBooking, raiseBookingDispute, respondToBooking } from "../../controllers/bookingControllers.js";
import { requireAccountType } from "../../middlewars/requireAccountType.js";
import { requireSession } from "../../utiles/session.js";

const router = express.Router();
const bookingLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
router.post("/", requireAccountType("client"), bookingLimiter, createBookingRequest);
router.get("/client", requireAccountType("client"), listMyBookings);
router.get("/partner", requireAccountType("partner"), listMyBookings);
router.patch("/:bookingId/respond", requireAccountType("partner"), bookingLimiter, respondToBooking);
router.post("/:bookingId/pay", requireAccountType("client"), bookingLimiter, payForBooking);
router.delete("/:bookingId", requireAccountType("client"), bookingLimiter, cancelBookingBeforePayment);
router.post("/:bookingId/confirm-completion", requireSession, bookingLimiter, confirmBookingCompletion);
router.post("/:bookingId/dispute", requireSession, bookingLimiter, raiseBookingDispute);
export default router;
