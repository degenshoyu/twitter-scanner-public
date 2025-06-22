import jwt from "jsonwebtoken";
import { MongoClient } from "mongodb";

const SECRET = process.env.JWT_SECRET;

const client = new MongoClient(process.env.MONGO_URI);
await client.connect();
const apiUsersCollection = client.db("twscanner").collection("api_users");

export async function mixedAuth(req, res, next) {
  const authHeader = req.headers["authorization"];
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res
      .status(401)
      .json({ error: "Missing or invalid Authorization header." });
  }

  const token = authHeader.split(" ")[1];
  const validTokens = (
    process.env.API_SECRET_TOKENS ||
    process.env.API_SECRET_TOKEN ||
    ""
  )
    .split(",")
    .map((t) => t.trim());

  if (validTokens.includes(token)) {
    req.user = { type: "api_token", token };
    return next();
  }

  if (!SECRET) {
    return res
      .status(500)
      .json({ error: "Server misconfiguration: missing JWT_SECRET" });
  }

  try {
    const decoded = jwt.verify(token, SECRET);

    const apiUser = await apiUsersCollection.findOne({ user_id: decoded.id });

    if (!apiUser) {
      return res.status(403).json({ error: "API user not found." });
    }

    if (!apiUser.is_active) {
      return res.status(403).json({ error: "API key is not active." });
    }

    req.user = { type: "jwt", ...decoded };
    return next();
  } catch (err) {
    return res.status(403).json({ error: "Invalid API token or JWT." });
  }
}

