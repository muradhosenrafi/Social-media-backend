function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+division$/i, "")
    .trim();
}

export async function getGpsLocation(coordinates) {
  const key = process.env.GEOAPIFY_API_KEY?.trim();
  const latitude = Number(coordinates?.latitude);
  const longitude = Number(coordinates?.longitude);

  if (
    !key ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  const url = new URL("https://api.geoapify.com/v1/geocode/reverse");
  url.searchParams.set("lat", String(latitude));
  url.searchParams.set("lon", String(longitude));
  url.searchParams.set("format", "json");
  url.searchParams.set("lang", "en");
  url.searchParams.set("apiKey", key);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;

    const result = await response.json();
    const address = result.results?.[0];
    if (!address) return null;

    const division = address.state || "";
    const district =
      address.state_district || address.county || address.district || "";
    const isDhakaDivision =
      address.country_code?.toLowerCase() === "bd" &&
      normalize(division) === "dhaka";
    const isDhakaDistrict =
      isDhakaDivision &&
      (normalize(district).replace(/\s+district$/, "") === "dhaka" ||
        normalize(address.city) === "dhaka");
    const thana = isDhakaDistrict
      ? address.suburb || address.city_district || ""
      : "";

    if (!division && !district) return null;

    return {
      division: division || undefined,
      district: district || undefined,
      city: address.city || undefined,
      thana: thana || undefined,
      country: address.country || undefined,
      source: "geoapify-gps",
      detectedAt: new Date(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
