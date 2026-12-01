import emailRegex from "../utiles/emailRegex.js";
import passwordRegex from "../utiles/passwordRegex.js";
import userSchema from "../model/userSchima.js";
import bcrypt from "bcrypt";
import { getIpLocation, needsGpsLocation } from "../utiles/ipLocation.js";
import { getGpsLocation } from "../utiles/gpsLocation.js";
import { setSessionCookie } from "../utiles/session.js";

const loginController = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }
    if (!emailRegex(email)) {
      return res.status(400).json({ message: "Valid email is required" });
    }
    if (!password) {
      return res.status(400).json({ message: "Password is required" });
    }
    if (!passwordRegex(password)) {
      return res.status(400).json({ message: "Valid password is required" });
    }

    // email database e ache kina check
    const user = await userSchema.findOne({ email });

    if (!user) {
      return res
        .status(404)
        .json({ message: "Email not found. Please register first." });
    }

    // password match kora
    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({ message: "Incorrect password." });
    }

    if (!user.isVerified) {
      return res.status(403).json({ success: false, message: "Verify your email before logging in." });
    }

    let location = user.location || (await getIpLocation(req.ip));
    const coordinates = req.body?.locationCoordinates;
    const requiresGps =
      user.location?.source !== "geoapify-gps" && needsGpsLocation(location);

    if (requiresGps && !coordinates && !req.body?.gpsUnavailable) {
      return res.status(200).json({
        success: false,
        requiresGps: true,
        message: "Allow location access to identify your area more accurately.",
      });
    }

    if (coordinates) {
      location = (await getGpsLocation(coordinates)) || location;
    }

    if (
      location &&
      (!user.location || (coordinates && location.source === "geoapify-gps"))
    ) {
      user.location = location;
      await user.save();
    }

    // login successful
    setSessionCookie(res, user._id);
    return res.status(200).json({
      success: true,
      message: "Login successful",
      user: {
        id: user._id,
        email: user.email,
        phone: user.phone || "",
        phoneVerified: user.phoneVerified === true,
        username: user.username,
        firstName: user.firstName || "",
        lastName: user.lastName || "",
        gender: user.gender || "",
        dob: user.dob || null,
        relationship: user.relationship || "single",
        accountType: user.accountType || "client",
        avatar: user.avatar || user.profileImage || null,
        location: location || null,
      },
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server error. Please try again." });
  }
};

export default loginController;
