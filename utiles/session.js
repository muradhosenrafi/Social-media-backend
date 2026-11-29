import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "dateNexa_session";
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60;

function sessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters.");
  return secret;
}

function signature(payload) {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

export function createSession(userId) {
  const payload = Buffer.from(JSON.stringify({
    sub: String(userId),
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE,
  })).toString("base64url");
  return `${payload}.${signature(payload)}`;
}

export function verifySession(token) {
  if (typeof token !== "string") return null;
  const [payload, providedSignature, extra] = token.split(".");
  if (!payload || !providedSignature || extra) return null;
  try {
    const expected = Buffer.from(signature(payload));
    const actual = Buffer.from(providedSignature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof claims.sub !== "string" || !claims.sub || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return claims.sub;
  } catch {
    return null;
  }
}

export function setSessionCookie(res, userId) {
  res.cookie(SESSION_COOKIE, createSession(userId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE * 1000,
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}

export function requireSession(req, res, next) {
  const cookieHeader = req.headers.cookie || "";
  const encoded = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  let token = null;
  try { token = encoded ? decodeURIComponent(encoded.slice(SESSION_COOKIE.length + 1)) : null; } catch {}
  const userId = verifySession(token);
  if (!userId) return res.status(401).json({ success: false, message: "Please log in to continue." });
  const origin = req.get("origin");
  const allowedOrigins = [process.env.FRONTEND_URL || "http://localhost:3000", process.env.DASHBOARD_URL || "http://localhost:5173"].map((value) => value.replace(/\/+$/, ""));
  if (req.method !== "GET" && origin && !allowedOrigins.includes(origin)) {
    return res.status(403).json({ success: false, message: "Request origin is not allowed." });
  }
  req.auth = { userId };
  next();
}
