import { isIP } from "node:net";

function isPrivateAddress(address) {
  const ip = address.replace(/^::ffff:/i, "");

  if (isIP(ip) === 4) {
    const octets = ip.split(".").map(Number);
    return (
      octets[0] === 10 ||
      octets[0] === 127 ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168) ||
      (octets[0] === 169 && octets[1] === 254) ||
      octets[0] === 0
    );
  }

  if (isIP(ip) === 6) {
    const normalized = ip.toLowerCase();
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe80:")
    );
  }

  return true;
}

export async function getIpLocation(address) {
  const token = process.env.IPINFO_TOKEN?.trim();
  const ip = typeof address === "string" ? address.trim() : "";

  if (!token || !ip || isPrivateAddress(ip)) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);

  try {
    const response = await fetch(
      `https://ipinfo.io/${encodeURIComponent(ip)}/json?token=${encodeURIComponent(token)}`,
      { signal: controller.signal }
    );
    if (!response.ok) return null;

    const result = await response.json();
    const division =
      typeof result.region === "string" ? result.region.trim() : "";
    const district =
      typeof result.city === "string" ? result.city.trim() : "";
    const country =
      typeof result.country === "string" ? result.country.trim() : "";

    if (!division && !district) return null;

    return {
      division: division || undefined,
      district: district || undefined,
      country: country || undefined,
      source: "ipinfo",
      detectedAt: new Date(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeArea(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\bdivision\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export function needsGpsLocation(location) {
  if (!location) return Boolean(process.env.GEOAPIFY_API_KEY?.trim());

  return (
    location.country?.toUpperCase() === "BD" &&
    normalizeArea(location.division) === "dhaka" &&
    normalizeArea(location.division) === normalizeArea(location.district) &&
    Boolean(process.env.GEOAPIFY_API_KEY?.trim())
  );
}
