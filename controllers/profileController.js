import mongoose from "mongoose";
import User from "../model/userSchima.js";
import VerificationSubmission from "../model/verificationSubmissionSchema.js";

function validDateOfBirth(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  let age = new Date().getUTCFullYear() - year;
  const now = new Date();
  if (now.getUTCMonth() < month - 1 || (now.getUTCMonth() === month - 1 && now.getUTCDate() < day)) age -= 1;
  return age >= 18 ? date : null;
}

export default async function updateProfileController(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ success: false, message: "Invalid user ID." });

    const user = await User.findById(id);
    if (!user) return res.status(404).json({ success: false, message: "Profile not found." });
    const previousIdentity = { firstName: user.firstName || "", lastName: user.lastName || "", dob: user.dob?.getTime?.() || null, gender: user.gender || "" };

    const { firstName, lastName, dob, gender, relationship, datingRole, email, phone } = req.body ?? {};
    if (phone !== undefined) return res.status(403).json({ success: false, message: "Phone numbers can only be changed through SMS verification." });
    if (firstName !== undefined) {
      if (typeof firstName !== "string" || !firstName.trim() || firstName.trim().length > 30) return res.status(400).json({ success: false, message: "Enter a valid first name." });
      user.firstName = firstName.trim();
    }
    if (lastName !== undefined) {
      if (typeof lastName !== "string" || !lastName.trim() || lastName.trim().length > 30) return res.status(400).json({ success: false, message: "Enter a valid last name." });
      user.lastName = lastName.trim();
    }
    if (dob !== undefined) {
      const parsedDob = validDateOfBirth(dob);
      if (!parsedDob) return res.status(400).json({ success: false, message: "Enter a valid date of birth. You must be at least 18." });
      user.dob = parsedDob;
    }
    if (gender !== undefined) {
      if (!["male", "female", "other"].includes(gender)) return res.status(400).json({ success: false, message: "Choose a valid gender." });
      user.gender = gender;
    }
    if (relationship !== undefined) {
      if (!["single", "in_relationship", "married"].includes(relationship)) return res.status(400).json({ success: false, message: "Choose a valid relationship status." });
      user.relationship = relationship;
    }
    if (datingRole !== undefined) {
      if (!["host", "guest", "member"].includes(datingRole)) return res.status(400).json({ success: false, message: "Choose a valid dating role." });
      user.datingRole = datingRole;
    }
    if (email !== undefined) return res.status(403).json({ success: false, message: "Email addresses cannot be changed here." });
    const identityChanged = previousIdentity.firstName !== (user.firstName || "") || previousIdentity.lastName !== (user.lastName || "") || previousIdentity.dob !== (user.dob?.getTime?.() || null) || previousIdentity.gender !== (user.gender || "");
    if (identityChanged) {
      user.identityVerified = false;
      await VerificationSubmission.updateOne(
        { user: user._id, status: { $in: ["pending", "verified"] } },
        { $set: { status: "unverified", reviewedAt: new Date(), reviewedBy: null, reviewNote: "Profile identity details changed. Please submit new documents for review." } },
      );
    }
    await user.save();
    return res.status(200).json({
      success: true,
      user: {
        id: user._id,
        username: user.username,
        firstName: user.firstName || "",
        lastName: user.lastName || "",
        gender: user.gender || "",
        dob: user.dob || null,
        relationship: user.relationship || "single",
        datingRole: user.datingRole || "member",
        email: user.email || "",
        phone: user.phone || "",
        phoneVerified: user.phoneVerified === true,
        avatar: user.avatar || user.profileImage || null,
        location: user.location || null,
      },
    });
  } catch (error) {
    console.error("Profile update error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not update the profile." });
  }
}
