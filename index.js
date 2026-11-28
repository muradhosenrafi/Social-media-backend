import "dotenv/config";
import express from "express";
import cors from "cors";
import route from "./route/index.js";
import mongoos from "./db/mongoos.js";

const app = express();
const port = Number(process.env.PORT || 5001);
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);

if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
  app.set("trust proxy", trustProxyHops);
}

mongoos();

// middleware
app.use(express.json());
app.use(cors());
app.use(route);

app.get("/", (req, res) => {
  res.send("Hello World!");
});

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});
