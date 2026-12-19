import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import User from "../model/userSchima.js";
import { isTrustedOrigin } from "../middlewars/securityHeaders.js";

export const SESSION_COOKIE = "dateNexa_session";
export const SESSION_MAX_AGE = 7 * 24 * 60 * 60;
const SESSION_ISSUER = "datenexa-api";
const SESSION_AUDIENCE = "datenexa-web";

function sessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) throw new Error("SESSION_SECRET must contain at least 32 bytes.");
  return secret;
}

function sign(value) {
  return createHmac("sha256", sessionSecret()).update(value).digest("base64url");
}

function equalSignature(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string") return false;
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

export function createSession(userOrId, explicitVersion) {
  const userId = typeof userOrId === "object" ? userOrId?._id : userOrId;
  const version = explicitVersion || (typeof userOrId === "object" ? userOrId?.sessionVersion : null) || "legacy";
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    iss: SESSION_ISSUER,
    aud: SESSION_AUDIENCE,
    sub: String(userId),
    ver: String(version),
    iat: now,
    exp: now + SESSION_MAX_AGE,
    jti: randomUUID(),
  })).toString("base64url");
  const input = `${header}.${payload}`;
  return `${input}.${sign(input)}`;
}

export function verifySession(token) {
  if (typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  try {
    // Continue to accept currently active signed sessions until their original expiry.
    if (parts.length === 2) {
      const [payload, provided] = parts;
      if (!payload || !equalSignature(provided, sign(payload))) return null;
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      if (typeof claims.sub !== "string" || !claims.sub || !Number.isInteger(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000)) return null;
      return { userId: claims.sub, version: "legacy" };
    }

    if (parts.length !== 3 || parts.some((part) => !part)) return null;
    const [encodedHeader, encodedPayload, provided] = parts;
    const input = `${encodedHeader}.${encodedPayload}`;
    if (!equalSignature(provided, sign(input))) return null;
    const header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    const now = Math.floor(Date.now() / 1000);
    if (header.alg !== "HS256" || header.typ !== "JWT") return null;
    if (claims.iss !== SESSION_ISSUER || claims.aud !== SESSION_AUDIENCE) return null;
    if (typeof claims.sub !== "string" || !claims.sub || typeof claims.ver !== "string" || !claims.ver) return null;
    if (!Number.isInteger(claims.iat) || claims.iat > now + 60 || !Number.isInteger(claims.exp) || claims.exp <= now || claims.exp - claims.iat > SESSION_MAX_AGE) return null;
    if (typeof claims.jti !== "string" || claims.jti.length < 20) return null;
    return { userId: claims.sub, version: claims.ver };
  } catch {
    return null;
  }
}

export function setSessionCookie(res, userOrId) {
  res.cookie(SESSION_COOKIE, createSession(userOrId), {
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
  const claims = verifySession(token);
  if (!claims) return res.status(401).json({ success: false, message: "Please log in to continue." });

  User.findById(claims.userId).select("+sessionVersion").lean()
    .then((user) => {
      const currentVersion = user?.sessionVersion || "legacy";
      if (!user || currentVersion !== claims.version) return res.status(401).json({ success: false, message: "Your session expired. Please log in again." });
      const unsafeMethod = !["GET", "HEAD", "OPTIONS"].includes(req.method);
      const origin = req.get("origin");
      if (unsafeMethod && origin && !isTrustedOrigin(origin)) {
        return res.status(403).json({ success: false, message: "This request origin is not trusted." });
      }
      if (unsafeMethod && req.get("sec-fetch-site") === "cross-site") {
        return res.status(403).json({ success: false, message: "Cross-site requests are not allowed." });
      }
      res.set("Cache-Control", "private, no-store");
      req.auth = { userId: claims.userId, sessionVersion: claims.version };
      return next();
    })
    .catch((error) => {
      console.error("Session lookup failed:", error.code || error.message);
      return res.status(500).json({ success: false, message: "Could not verify the session." });
    });
}
