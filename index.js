import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import route from "./route/index.js";
import mongoos from "./db/mongoos.js";

// Load this backend's own .env even when the server is started from the project root.
dotenv.config({ path: fileURLToPath(new URL("./.env", import.meta.url)), override: true });

const app = express();
const port = Number(process.env.PORT || 5001);
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);

if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
  app.set("trust proxy", trustProxyHops);
}

// middleware
const allowedOrigins = [process.env.FRONTEND_URL || "http://localhost:3000", process.env.DASHBOARD_URL || "http://localhost:5173"]
  .map((origin) => origin.replace(/\/+$/, ""));

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin is not allowed by CORS."));
  },
  credentials: true,
}));
app.use("/api/verification/submit", express.json({ limit: "12mb" }));
app.use("/api/verification/camera-sessions", express.json({ limit: "6mb" }));
app.use(express.json({ limit: "200kb" }));
app.use(route);

app.get("/", (req, res) => {
  res.send("Hello World!");
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.message === "Origin is not allowed by CORS.") {
    return res.status(403).json({ success: false, message: error.message });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ success: false, message: "The request is too large. Keep each verification image under 4 MB." });
  }
  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, message: "The request body is invalid JSON. Please refresh and try again." });
  }
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
  return res.status(status).json({ success: false, message: status < 500 ? error.message : "The server could not process this request." });
});

async function start() {
  try {
    await mongoos();
    app.listen(port, () => {
      console.log(`DateNexa API listening on port ${port}.`);
    });
  } catch (error) {
    console.error("Database connection failed; API server was not started:", error.message);
    process.exitCode = 1;
  }
}

start();
