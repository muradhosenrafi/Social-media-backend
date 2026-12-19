import mongoose from "mongoose";
import PartnerProfile from "../model/partnerProfileSchema.js";
import User from "../model/userSchima.js";
import PaymentAuditLog from "../model/paymentAuditLogSchema.js";

export async function listApprovedPartners(req, res) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(30, Math.max(1, Number.parseInt(req.query.limit, 10) || 12));
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  try {
    const profiles = await PartnerProfile.find({ status: "approved" }).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).populate("user", "username firstName lastName avatar profileImage location identityVerified").lean();
    const search = q.toLocaleLowerCase();
    const items = profiles.map(serializeProfile).filter((profile) => profile.services.some((service) => service.active) && (!search || `${profile.name} ${profile.username} ${profile.bio} ${profile.services.map((item) => item.name).join(" ")}`.toLocaleLowerCase().includes(search)));
    return res.set("Cache-Control", "private, no-store").json({ success: true, partners: items, pagination: { page, limit, count: items.length } });
  } catch (error) {
    console.error("Partner directory failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load the partner directory." });
  }
}

export async function updateMyPartnerProfile(req, res) {
  const { bio, services, availability } = req.body || {};
  if (typeof bio !== "string" || bio.trim().length < 20 || bio.length > 2000 || !Array.isArray(services) || services.length < 1 || services.length > 20 || !Array.isArray(availability) || availability.length > 70) return res.status(400).json({ success: false, message: "Add an introduction of at least 20 characters and at least one service, with valid availability." });
  const cleanServices = [];
  for (const service of services) {
    const pricePaisa = service?.pricePaisa;
    if (typeof service?.name !== "string" || !service.name.trim() || service.name.trim().length > 100 || !Number.isSafeInteger(pricePaisa) || pricePaisa <= 0 || pricePaisa > 100_000_000 || !Number.isInteger(service.durationMinutes ?? 60) || (service.durationMinutes ?? 60) < 15 || (service.durationMinutes ?? 60) > 1440) return res.status(400).json({ success: false, message: "Each service needs a name, integer-paisa price, and duration from 15 minutes to 24 hours." });
    cleanServices.push({ name: service.name.trim(), description: typeof service.description === "string" ? service.description.trim().slice(0, 1000) : "", pricePaisa, durationMinutes: service.durationMinutes ?? 60, active: service.active !== false });
  }
  const cleanAvailability = availability.map((slot) => ({ dayOfWeek: slot?.dayOfWeek, startMinute: slot?.startMinute, endMinute: slot?.endMinute }));
  if (cleanAvailability.some((slot) => !Number.isInteger(slot.dayOfWeek) || slot.dayOfWeek < 0 || slot.dayOfWeek > 6 || !Number.isInteger(slot.startMinute) || slot.startMinute < 0 || slot.startMinute >= 1440 || !Number.isInteger(slot.endMinute) || slot.endMinute <= slot.startMinute || slot.endMinute > 1440)) return res.status(400).json({ success: false, message: "Availability must use valid weekdays and minute ranges." });
  try {
    const profile = await PartnerProfile.findOneAndUpdate({ user: req.auth.userId, status: { $in: ["pending", "approved"] } }, { $set: { bio: bio.trim(), services: cleanServices, availability: cleanAvailability, status: "approved", reviewedBy: null, reviewedAt: null, reviewReason: "" } }, { new: true, runValidators: true });
    if (!profile) return res.status(404).json({ success: false, message: "Partner application was not found." });
    return res.json({ success: true, profile: serializeProfile(profile.toObject()) });
  } catch (error) {
    console.error("Partner profile update failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update the partner profile." });
  }
}

export async function getMyPartnerApplication(req, res) {
  try {
    const profile = await PartnerProfile.findOne({ user: req.auth.userId }).lean();
    return res.json({ success: true, application: profile ? serializeProfile(profile) : null });
  } catch (error) {
    console.error("Partner application lookup failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load the partner application." });
  }
}

export async function submitPartnerApplication(req, res) {
  const { bio, services } = req.body || {};
  if (typeof bio !== "string" || bio.trim().length < 20 || bio.trim().length > 2000 || !Array.isArray(services) || services.length < 1 || services.length > 20) {
    return res.status(400).json({ success: false, message: "Add an introduction and at least one service to apply as a partner." });
  }
  const cleanServices = [];
  for (const service of services) {
    const pricePaisa = service?.pricePaisa;
    const durationMinutes = service?.durationMinutes ?? 60;
    if (typeof service?.name !== "string" || !service.name.trim() || service.name.trim().length > 100 || !Number.isSafeInteger(pricePaisa) || pricePaisa <= 0 || pricePaisa > 100_000_000 || !Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 1440) {
      return res.status(400).json({ success: false, message: "Each service needs a name, valid price, and duration from 15 minutes to 24 hours." });
    }
    cleanServices.push({ name: service.name.trim(), description: typeof service.description === "string" ? service.description.trim().slice(0, 1000) : "", pricePaisa, durationMinutes, active: true });
  }
  try {
    const session = await mongoose.startSession();
    let application;
    let wasExisting = false;
    try {
      await session.withTransaction(async () => {
        const existing = await PartnerProfile.findOne({ user: req.auth.userId }).session(session);
        if (existing && existing.status !== "rejected") throw Object.assign(new Error("A partner profile already exists for this account."), { httpStatus: 409 });
        wasExisting = Boolean(existing);
        if (existing) {
          application = await PartnerProfile.findOneAndUpdate({ _id: existing._id, status: "rejected" }, { $set: { bio: bio.trim(), services: cleanServices, status: "approved", reviewedBy: null, reviewedAt: null, reviewReason: "" } }, { new: true, runValidators: true, session });
        } else {
          [application] = await PartnerProfile.create([{ user: req.auth.userId, bio: bio.trim(), services: cleanServices, status: "approved" }], { session });
        }
        const promotion = await User.updateOne({ _id: req.auth.userId, role: "member", isVerified: true, accountType: "client" }, { $set: { accountType: "partner" } }, { session });
        if (promotion.modifiedCount !== 1) throw Object.assign(new Error("This account cannot be changed to Partner. Refresh your session and try again."), { httpStatus: 409 });
      });
    } finally { await session.endSession(); }
    return res.status(wasExisting ? 200 : 201).json({ success: true, application: serializeProfile(application.toObject()) });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "A partner application already exists for this account." });
    console.error("Partner application submission failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not submit the partner application." });
  }
}

export async function getMyPartnerProfile(req, res) {
  try {
    await PartnerProfile.updateOne({ user: req.auth.userId, status: "pending" }, { $set: { status: "approved", reviewedBy: null, reviewedAt: null, reviewReason: "" } });
    const profile = await PartnerProfile.findOne({ user: req.auth.userId }).populate("user", "username firstName lastName avatar profileImage").lean();
    if (!profile) return res.status(404).json({ success: false, message: "Partner application was not found." });
    return res.json({ success: true, profile: serializeProfile(profile) });
  } catch (error) {
    console.error("Partner profile lookup failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load the partner profile." });
  }
}

export async function listPartnerApplications(_req, res) {
  try {
    const applications = await PartnerProfile.find({ status: "pending" }).sort({ createdAt: 1 }).populate("user", "username firstName lastName email createdAt isVerified accountType").lean();
    return res.json({ success: true, applications: applications.filter((item) => item.user?.isVerified && ["client", "partner"].includes(item.user?.accountType || "client")).map(serializeProfile) });
  } catch (error) {
    console.error("Partner applications lookup failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load partner applications." });
  }
}

export async function reviewPartnerApplication(req, res) {
  const { action, reason } = req.body || {};
  const cleanReason = typeof reason === "string" ? reason.trim().slice(0, 1000) : "";
  if (!mongoose.isValidObjectId(req.params.profileId) || !["approve", "reject", "suspend", "reinstate"].includes(action) || !cleanReason) return res.status(400).json({ success: false, message: "A valid action and review reason are required." });
  const requestId = req.get("idempotency-key")?.trim();
  if (!requestId || requestId.length > 100) return res.status(400).json({ success: false, message: "A valid Idempotency-Key is required for this admin action." });
  try {
    const session = await mongoose.startSession();
    let result;
    try {
      await session.withTransaction(async () => {
        const profile = await PartnerProfile.findById(req.params.profileId).session(session);
        if (!profile) throw Object.assign(new Error("Partner application was not found."), { httpStatus: 404 });
        const applicant = await User.findOne({ _id: profile.user, role: "member", accountType: { $in: ["client", "partner"] }, isVerified: true }).select("_id accountType").session(session).lean();
        if (!applicant) throw Object.assign(new Error("Only a verified member can apply as a partner."), { httpStatus: 409 });
        const allowed = { approve: ["pending", "approved"], reject: ["pending", "rejected"], suspend: ["approved", "suspended"], reinstate: ["suspended", "approved"] };
        const [fromStatus, toStatus] = allowed[action];
        if (profile.status !== fromStatus) throw Object.assign(new Error(`Cannot ${action} an application in ${profile.status} status.`), { httpStatus: 409 });
        if (action === "approve" && (profile.bio.trim().length < 20 || !profile.services.some((service) => service.active))) throw Object.assign(new Error("The Partner must complete an introduction and add at least one active service before approval."), { httpStatus: 409 });
        profile.status = toStatus;
        profile.reviewedBy = req.auth.userId;
        profile.reviewedAt = new Date();
        profile.reviewReason = cleanReason;
        await profile.save({ session });
        if (action === "approve" && applicant.accountType !== "partner") {
          const promoted = await User.updateOne({ _id: applicant._id, accountType: "client", role: "member", isVerified: true }, { $set: { accountType: "partner" } }, { session });
          if (!promoted.modifiedCount) throw Object.assign(new Error("The applicant account could not be promoted to Partner."), { httpStatus: 409 });
        }
        await PaymentAuditLog.create([{ actor: req.auth.userId, action: `partner_${action}`, entityType: "partner", entityId: profile._id, fromStatus, toStatus, note: cleanReason, requestId }], { session });
        result = serializeProfile(profile.toObject());
      });
    } finally { await session.endSession(); }
    return res.json({ success: true, profile: result });
  } catch (error) {
    if (error.httpStatus) return res.status(error.httpStatus).json({ success: false, message: error.message });
    if (error.code === 11000) return res.status(409).json({ success: false, message: "This admin action was already processed. Refresh the application." });
    console.error("Partner application review failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not record the partner review." });
  }
}

function serializeProfile(profile) {
  const user = profile.user || {};
  return { id: String(profile._id), userId: user._id ? String(user._id) : undefined, username: user.username, name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || "Partner", avatar: user.avatar || user.profileImage || null, location: user.location || null, identityVerified: user.identityVerified === true, status: profile.status, bio: profile.bio || "", services: (profile.services || []).map((item) => ({ id: String(item._id), name: item.name, description: item.description, pricePaisa: item.pricePaisa, durationMinutes: item.durationMinutes, active: item.active })), availability: profile.availability || [], reviewReason: profile.reviewReason || "", reviewedAt: profile.reviewedAt, createdAt: profile.createdAt };
}
