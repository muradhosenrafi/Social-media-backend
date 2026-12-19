import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import route from "./route/index.js";
import mongoos from "./db/mongoos.js";
import { isTrustedOrigin, requireTrustedMutationOrigin, securityHeaders } from "./middlewars/securityHeaders.js";
import { verifySession } from "./utiles/session.js";

// Load this backend's own .env even when the server is started from the project root.
dotenv.config({ path: fileURLToPath(new URL("./.env", import.meta.url)), override: true });

const app = express();
app.disable("x-powered-by");
const port = Number(process.env.PORT || 5001);
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);

function apiRateLimitKey(req) {
  const cookie = (req.headers.cookie || "").split(";").map((part) => part.trim())
    .find((part) => part.startsWith("dateNexa_session="));
  if (cookie) {
    try {
      const token = decodeURIComponent(cookie.slice("dateNexa_session=".length));
      const session = verifySession(token);
      if (session?.userId) return `user:${session.userId}`;
    } catch {}
  }
  return `ip:${ipKeyGenerator(req.ip || "0.0.0.0")}`;
}

if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
  app.set("trust proxy", trustProxyHops);
}

// middleware
app.use(securityHeaders);
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || isTrustedOrigin(origin)) return callback(null, true);
    return callback(new Error("Origin is not allowed by CORS."));
  },
  credentials: true,
}));
app.use("/api", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  keyGenerator: apiRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many requests. Please wait and try again." },
}));
app.use("/api", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  keyGenerator: apiRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => ["GET", "HEAD", "OPTIONS"].includes(req.method),
  message: { success: false, message: "Too many changes were requested. Please wait and try again." },
}));
app.use("/api", requireTrustedMutationOrigin);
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
    if (process.env.NODE_ENV === "production") {
      if (Buffer.byteLength(process.env.SESSION_SECRET || "", "utf8") < 32) throw new Error("Production requires a SESSION_SECRET with at least 32 bytes.");
      for (const name of ["FRONTEND_URL", "DASHBOARD_URL"]) {
        let configured;
        try { configured = new URL(process.env[name]); } catch { throw new Error(`Production requires a valid ${name}.`); }
        if (configured.protocol !== "https:") throw new Error(`Production ${name} must use HTTPS.`);
      }
    }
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
