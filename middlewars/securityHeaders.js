export function securityHeaders(_req, res, next) {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=(self)",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  });
  if (process.env.NODE_ENV === "production") res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
}

export function isTrustedOrigin(origin) {
  if (typeof origin !== "string" || !origin) return false;
  const normalizedOrigin = origin.trim().replace(/\/+$/, "");
  const configured = [process.env.FRONTEND_URL, process.env.DASHBOARD_URL, ...(process.env.TRUSTED_ORIGINS || "").split(",")]
    .filter(Boolean)
    .map((value) => value.trim().replace(/\/+$/, ""));
  const aliases = new Set(configured);
  for (const value of configured) {
    try {
      const parsed = new URL(value);
      if (["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) {
        for (const hostname of ["localhost", "127.0.0.1", "[::1]"]) {
          aliases.add(`${parsed.protocol}//${hostname}${parsed.port ? `:${parsed.port}` : ""}`);
        }
      }
    } catch {}
  }
  if (aliases.has(normalizedOrigin)) return true;

  if (process.env.NODE_ENV !== "production") {
    try {
      const parsed = new URL(normalizedOrigin);
      const octets = parsed.hostname.split(".").map(Number);
      const isPrivateIpv4 = octets.length === 4 && octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255) && (
        octets[0] === 10 ||
        (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
        (octets[0] === 192 && octets[1] === 168)
      );
      if (parsed.protocol === "http:" && ["3000", "5173"].includes(parsed.port) && isPrivateIpv4) return true;
    } catch {}
  }
  return false;
}

export function requireTrustedMutationOrigin(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  if ((origin && !isTrustedOrigin(origin)) || req.get("sec-fetch-site") === "cross-site") {
    return res.status(403).json({ success: false, message: "This API accepts changes only from a trusted DateNexa website." });
  }
  next();
}
