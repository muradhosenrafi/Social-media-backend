import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import route from "./route/index.js";
import mongoos from "./db/mongoos.js";

// Load this backend's own .env even when the server is started from the project root.
dotenv.config({ path: fileURLToPath(new URL("./.env", import.meta.url)), override: true });

const app = express();
const port = Number(process.env.PORT || 5001);
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);

if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
  app.set("trust proxy", trustProxyHops);
}

mongoos();

// middleware
app.use(express.json({ limit: "200kb" }));
app.use(cors({
  origin: (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/+$/, ""),
  credentials: true,
}));
app.use(route);

app.get("/", (req, res) => {
  res.send("Hello World!");
});

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});
