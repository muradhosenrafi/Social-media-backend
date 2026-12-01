import User from "../model/userSchima.js";
import mongoose from "mongoose";
import PersonalProfile from "../model/personalProfileSchema.js";
import UserFriend from "../model/userFriendSchema.js";

function profileSummary(user, personalProfile = null) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username;
  const dob = user.dob ? new Date(user.dob) : null;
  const birthday = dob && !Number.isNaN(dob.getTime())
    ? `${String(dob.getUTCDate()).padStart(2, "0")}/${String(dob.getUTCMonth() + 1).padStart(2, "0")}/${dob.getUTCFullYear()}`
    : "";
  const division = String(user.location?.division || "").replace(/\s+division$/i, "").trim();
  const location = user.location
    ? [division && `${division} Division`, user.location.thana || user.location.district || user.location.city].filter(Boolean).join(", ")
    : "";

  return {
    id: String(user._id),
    name,
    firstName: user.firstName || "",
    lastName: user.lastName || "",
    username: user.username,
    verified: user.identityVerified === true,
    avatar: personalProfile?.profilePhoto?.secureUrl || user.avatar || user.profileImage || null,
    cover: personalProfile?.coverPhoto?.secureUrl || user.coverImage || null,
    profilePhoto: personalProfile?.profilePhoto || null,
    coverPhoto: personalProfile?.coverPhoto || null,
    coverPosition: personalProfile?.coverPosition || { x: 50, y: 50 },
    birthday,
    gender: user.gender || "",
    relationship: user.relationship || "single",
    location,
  };
}

const BANGLA_ROMAN = {
  "অ": "o", "আ": "a", "ই": "i", "ঈ": "i", "উ": "u", "ঊ": "u", "ঋ": "ri", "এ": "e", "ঐ": "oi", "ও": "o", "ঔ": "ou",
  "া": "a", "ি": "i", "ী": "i", "ু": "u", "ূ": "u", "ৃ": "ri", "ে": "e", "ৈ": "oi", "ো": "o", "ৌ": "ou",
  "ক": "k", "খ": "kh", "গ": "g", "ঘ": "gh", "ঙ": "ng", "চ": "ch", "ছ": "chh", "জ": "j", "ঝ": "jh", "ঞ": "n",
  "ট": "t", "ঠ": "th", "ড": "d", "ঢ": "dh", "ণ": "n", "ত": "t", "থ": "th", "দ": "d", "ধ": "dh", "ন": "n",
  "প": "p", "ফ": "f", "ব": "b", "ভ": "bh", "ম": "m", "য": "j", "র": "r", "ল": "l", "শ": "sh", "ষ": "sh", "স": "s", "হ": "h", "ড়": "r", "ঢ়": "rh", "য়": "y", "ং": "ng", "ঃ": "h", "ঁ": "n",
};

function usernamePart(value) {
  const source = String(value || "");
  let romanized = "";
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "্") continue;
    if (char === "\u09cd") continue;
    const mapped = BANGLA_ROMAN[char];
    if (mapped) {
      romanized += mapped;
      if (/[ক-হড়ঢ়য়]/.test(char) && index + 1 < source.length && /[ক-হড়ঢ়য়]/.test(source[index + 1])) romanized += "a";
      continue;
    }
    romanized += char;
  }
  return romanized
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "");
}

export async function suggestUsernames(req, res) {
  try {
    const first = usernamePart(req.query.firstName);
    const last = usernamePart(req.query.lastName);
    if (!String(req.query.firstName || "").trim() || !String(req.query.lastName || "").trim()) {
      return res.json({ success: true, suggestions: [] });
    }

    const base = `${first}.${last}`.replace(/\.+/g, ".").replace(/^\.|\.$/g, "").slice(0, 24);
    const stems = [...new Set(first && last ? [
      base,
      `${first}${last}`.slice(0, 24),
      `${first}_${last}`.slice(0, 24),
    ] : ["dateuser"])].filter((value) => value.length >= 3);
    const candidates = new Set();
    for (const stem of stems) {
      candidates.add(stem);
      for (let suffix = 2; suffix <= 30 && candidates.size < 60; suffix += 1) {
        candidates.add(`${stem}${suffix}`.slice(0, 30));
      }
    }

    const taken = new Set(await User.find({ username: { $in: [...candidates] } }).distinct("username"));
    const suggestions = [...candidates].filter((username) => !taken.has(username)).slice(0, 5);
    return res.json({ success: true, suggestions });
  } catch (error) {
    console.error("Username suggestion error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not suggest usernames." });
  }
}

export async function getProfileByUsername(req, res) {
  try {
    const username = String(req.params.username || "").trim().toLowerCase();
    const fields = "username firstName lastName dob gender relationship location avatar profileImage coverImage identityVerified";
    let user = await User.findOne({ username }).select(fields);
    // Old profile links used display names instead of usernames. Resolve a full
    // first/last name only when it uniquely identifies one database account.
    if (!user && username.includes(" ")) {
      const parts = username.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const matches = await User.find({
          firstName: new RegExp(`^${escapeRegex(parts[0])}$`, "i"),
          lastName: new RegExp(`^${escapeRegex(parts.slice(1).join(" "))}$`, "i"),
        }).select(fields).limit(2);
        if (matches.length === 1) user = matches[0];
      }
    }
    if (!user) return res.status(404).json({ success: false, message: "Profile not found." });
    const personalProfile = await PersonalProfile.findOne({ user: user._id }).lean();
    return res.json({ success: true, profile: profileSummary(user, personalProfile) });
  } catch (error) {
    console.error("Profile lookup error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load the profile." });
  }
}

export async function getProfileFriends(req, res) {
  try {
    const username = String(req.params.username || "").trim().toLowerCase();
    const cursor = String(req.query.cursor || "");
    if (cursor && !mongoose.Types.ObjectId.isValid(cursor)) return res.status(400).json({ success: false, message: "Invalid page cursor." });
    const profileUser = await User.findOne({ username, isVerified: true }).select("_id").lean();
    if (!profileUser) return res.status(404).json({ success: false, message: "Profile not found." });

    const query = { $or: [{ userA: profileUser._id }, { userB: profileUser._id }], status: "accepted" };
    if (cursor) query._id = { $gt: new mongoose.Types.ObjectId(cursor) };
    const records = await UserFriend.find(query).sort({ _id: 1 }).limit(4)
      .populate("userA", "username firstName lastName avatar profileImage")
      .populate("userB", "username firstName lastName avatar profileImage").lean();
    const hasMore = records.length > 3;
    const page = records.slice(0, 3);
    const people = page.map((record) => {
      const user = String(record.userA?._id) === String(profileUser._id) ? record.userB : record.userA;
      return user ? {
        id: String(user._id), username: user.username,
        name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username,
        avatar: user.avatar || user.profileImage || null,
      } : null;
    }).filter(Boolean);

    const ids = people.map((person) => new mongoose.Types.ObjectId(person.id));
    const viewerRelations = ids.length ? await UserFriend.find({
      status: { $in: ["pending", "accepted"] },
      $or: ids.flatMap((id) => [
        { userA: req.auth.userId, userB: id },
        { userA: id, userB: req.auth.userId },
      ]),
    }).select("userA userB requestedBy status").lean() : [];
    const relationshipByUser = new Map();
    for (const relation of viewerRelations) {
      const otherId = String(relation.userA) === String(req.auth.userId) ? String(relation.userB) : String(relation.userA);
      relationshipByUser.set(otherId, relation.status === "accepted" ? { status: "friend" } : {
        status: String(relation.requestedBy) === String(req.auth.userId) ? "outgoing" : "incoming",
        requestId: String(relation._id),
      });
    }
    const friends = people.map((person) => ({ ...person, ...(relationshipByUser.get(person.id) || { status: "none" }) }));
    const friendCount = await UserFriend.countDocuments({
      $or: [{ userA: profileUser._id }, { userB: profileUser._id }],
      status: "accepted",
    });
    return res.json({ success: true, friends, friendCount, nextCursor: hasMore ? String(page[page.length - 1]._id) : null });
  } catch (error) {
    console.error("Profile friends error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load this profile's friends." });
  }
}

export async function searchUsers(req, res) {
  try {
    const query = String(req.query.q || "").trim().slice(0, 40);
    if (!query) return res.json({ success: true, users: [] });
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matcher = new RegExp(escaped, "i");
    const users = await User.find({
      $or: [
        { username: matcher },
        { firstName: matcher },
        { lastName: matcher },
      ],
    })
      .select("username firstName lastName avatar profileImage identityVerified")
      .sort({ username: 1 })
      .limit(20)
      .lean();

    return res.json({
      success: true,
      users: users.map((user) => ({
        id: String(user._id),
        username: user.username,
        name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username,
        avatar: user.avatar || user.profileImage || null,
        verified: user.identityVerified === true,
      })),
    });
  } catch (error) {
    console.error("User search error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not search users." });
  }
}

export async function listDirectoryUsers(req, res) {
  try {
    const pageSize = 30;
    const cursor = String(req.query.cursor || "");
    if (cursor && !mongoose.Types.ObjectId.isValid(cursor)) {
      return res.status(400).json({ success: false, message: "Invalid page cursor." });
    }

    const filter = { isVerified: true, _id: { $ne: req.auth.userId } };
    if (cursor) filter._id.$gt = new mongoose.Types.ObjectId(cursor);

    const rows = await User.find(filter)
      .select("username firstName lastName avatar profileImage identityVerified")
      .sort({ _id: 1 })
      .limit(pageSize + 1)
      .lean();
    const hasMore = rows.length > pageSize;
    const users = rows.slice(0, pageSize);
    return res.json({
      success: true,
      users: users.map((user) => ({
        id: String(user._id),
        username: user.username,
        name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username,
        avatar: user.avatar || user.profileImage || null,
        verified: user.identityVerified === true,
      })),
      nextCursor: hasMore ? String(users[users.length - 1]._id) : null,
    });
  } catch (error) {
    console.error("User directory error:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load registered users." });
  }
}

function locationMatcher(value) {
  const normalized = String(value || "").trim().replace(/\s+division$/i, "");
  if (!normalized) return null;
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}(?:\\s+division)?$`, "i");
}

export async function listNearbyUsers(req, res) {
  try {
    const current = await User.findById(req.auth.userId).select("location").lean();
    const location = current?.location;
    if (!location) return res.json({ success: true, users: [] });

    const matchingLocations = [];
    const division = locationMatcher(location.division);
    if (division) matchingLocations.push({ "location.division": division });

    const sameArea = {};
    for (const field of ["district", "thana", "city"]) {
      const matcher = locationMatcher(location[field]);
      if (matcher) sameArea[`location.${field}`] = matcher;
    }
    if (Object.keys(sameArea).length) matchingLocations.push(sameArea);
    if (!matchingLocations.length) return res.json({ success: true, users: [] });

    const users = await User.find({
      _id: { $ne: req.auth.userId },
      isVerified: true,
      role: { $ne: "admin" },
      $or: matchingLocations,
    }).select("username firstName lastName avatar profileImage identityVerified location").sort({ createdAt: -1, _id: 1 }).limit(24).lean();

    const photos = users.length ? await PersonalProfile.find({ user: { $in: users.map((user) => user._id) } }).select("user profilePhoto.secureUrl").lean() : [];
    const photoByUser = new Map(photos.map((item) => [String(item.user), item.profilePhoto?.secureUrl || null]));
    return res.json({
      success: true,
      users: users.map((user) => ({
        id: String(user._id),
        username: user.username,
        name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username,
        avatar: photoByUser.get(String(user._id)) || user.avatar || user.profileImage || null,
        verified: user.identityVerified === true,
      })),
    });
  } catch (error) {
    console.error("Nearby profile lookup failed:", error.code || error.message);
    return res.status(500).json({ success: false, message: "Could not load nearby profiles." });
  }
}
