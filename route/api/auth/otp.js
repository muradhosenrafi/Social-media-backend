import express from "express";
import otpControllers, { resendOtpControllers } from "../../../controllers/otpControllers.js";
const _ = express.Router();



_.post("/verify-otp", otpControllers);
_.post("/resend-otp", resendOtpControllers);

export default _;
