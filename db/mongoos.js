import mongoose from "mongoose";

const mongoos = () => {
  const username = process.env.DB_USERNAME || process.env.DB_USERNAEM;
  const password = process.env.DB_PASSWORD;

  if (!username || !password) {
    console.error("DB connection error: DB_USERNAME and DB_PASSWORD must be set in backend/.env");
    return;
  }

  const uri = `mongodb+srv://${encodeURIComponent(username)}:${encodeURIComponent(password)}@datenesa.7yksjcw.mongodb.net/test?authSource=admin&appName=Cluster0`;




  mongoose
    .connect(uri)
    .then(() => console.log("Connected!"))
    .catch((err) => console.log("DB connection error:", err));
};

export default mongoos;
