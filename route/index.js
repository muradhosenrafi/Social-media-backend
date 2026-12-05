import express from "express";
import Authentication from "./api/index.js";

const _ = express.Router();

_.use("/api", Authentication);

export default _;
