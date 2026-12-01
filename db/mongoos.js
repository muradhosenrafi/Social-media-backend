import mongoose from "mongoose";

const mongoos = async () => {
  const configuredUri = process.env.MONGODB_URI?.trim();
  const username = process.env.DB_USERNAME;
  const password = process.env.DB_PASSWORD;
  const seedHosts = process.env.MONGODB_HOSTS?.trim();
  const replicaSet = process.env.MONGODB_REPLICA_SET?.trim();

  let uri = configuredUri;
  if (!uri && username && password && seedHosts && replicaSet) {
    uri = `mongodb://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${seedHosts}/test?authSource=admin&replicaSet=${encodeURIComponent(replicaSet)}&tls=true&appName=Cluster0`;
  }
  if (!uri && username && password) {
    uri = `mongodb+srv://${encodeURIComponent(username)}:${encodeURIComponent(password)}@datenesa.7yksjcw.mongodb.net/test?authSource=admin&appName=Cluster0`;
  }
  if (!uri) {
    throw new Error("Set MONGODB_URI or DB_USERNAME and DB_PASSWORD in backend/.env.");
  }

  const timeoutMs = Number(process.env.DB_CONNECT_TIMEOUT_MS || 10000);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: timeoutMs });
  console.log("Connected to MongoDB.");
  return mongoose.connection;
};

export default mongoos;
