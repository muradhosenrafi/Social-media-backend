import express from "express";
import registrationController from "../../../controllers/registrationControllers.js";

const _ = express.Router();

_.post(["/registration", "/register"], registrationController);

export default _;
