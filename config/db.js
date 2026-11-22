const mongoose = require("mongoose");

async function connectDB() {
  const { DB_USERNAME, DB_PASSWORD, MONGO_HOST, MONGO_DB_NAME } = process.env;

  if (!DB_USERNAME || !DB_PASSWORD || !MONGO_HOST || !MONGO_DB_NAME) {
    throw new Error(
      "Missing database configuration. Set DB_USERNAME, DB_PASSWORD, MONGO_HOST, and MONGO_DB_NAME in .env."
    );
  }

  const credentials = `${encodeURIComponent(DB_USERNAME)}:${encodeURIComponent(DB_PASSWORD)}`;
  const databaseName = encodeURIComponent(MONGO_DB_NAME);
  let uri;

  if (process.env.MONGO_NODES && process.env.MONGO_REPLICA_SET) {
    const nodes = process.env.MONGO_NODES.split(",").map((node) => node.trim());
    if (nodes.some((node) => !/^[a-z0-9.-]+:\d+$/i.test(node))) {
      throw new Error("MONGO_NODES must be a comma-separated list of host:port values.");
    }
    uri = `mongodb://${credentials}@${nodes.join(",")}/${databaseName}?tls=true&authSource=admin&replicaSet=${encodeURIComponent(process.env.MONGO_REPLICA_SET)}&retryWrites=true&w=majority&appName=Cluster0`;
  } else {
    const host = MONGO_HOST.trim()
      .replace(/^mongodb\+srv:\/\//i, "")
      .replace(/\/+$/, "");
    if (!host || /[/?#@\s]/.test(host)) {
      throw new Error("MONGO_HOST must contain only the MongoDB cluster hostname.");
    }
    uri = `mongodb+srv://${credentials}@${host}/${databaseName}?retryWrites=true&w=majority&appName=Cluster0`;
  }

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  } catch (error) {
    const safeMessage = String(error.message || "Unknown connection error").replace(
      /mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi,
      "mongodb://[credentials redacted]"
    );
    throw new Error(`MongoDB connection failed (${error.name || "Error"}): ${safeMessage}`);
  }
  console.log("Database connected successfully");
}

module.exports = connectDB;
