import express from "express";
import Registration from "./auth/registion.js";
import Login from "./auth/login.js";
import Otp from "./auth/otp.js"
import passwordResetRoutes from "./auth/passwordReset.js";



const _ = express.Router();

_.use("/auth", Registration);
_.use("/auth", Login);
_.use("/auth", Otp);
_.use("/auth", passwordResetRoutes);

export default _;
