require("dotenv").config();
const express = require("express");
const cors = require("cors");
const connectDB = require("./config/db");

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/", (req, res) => {
  res.json({ message: "API is running" });
});

// routes এখানে যোগ হবে (ফ্রন্টএন্ড ফাইল দেখার পর)

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    await connectDB();
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  } catch (error) {
    // db.js sanitizes connection errors before they reach this log.
    console.error(error.message || `Database connection failed (${error.name || "Error"}).`);
    process.exit(1);
  }
}

startServer();
