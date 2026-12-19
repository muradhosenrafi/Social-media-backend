import express from "express";
import { rateLimit } from "express-rate-limit";
import registrationController from "../../../controllers/registrationControllers.js";

const _ = express.Router();

const registrationLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many registration attempts. Please try again later." } });
_.post(["/registration", "/register"], registrationLimiter, registrationController);

export default _;
