// src/routes/auth.js
import express from "express";
import jwt from "jsonwebtoken";

export default function createAuthRouter(db) {
  const router = express.Router();
  const apiUsersCollection = db.collection("api_users");

  router.post("/api/request-key", async (req, res) => {
    const { wallet, name } = req.body;
    if (!wallet) {
      return res.status(400).json({ error: "Missing wallet address" });
    }

    const walletAddress = wallet.toLowerCase();

    let user = await apiUsersCollection.findOne({ wallet: walletAddress });

    if (user) {
      const token = jwt.sign(
        { id: user.user_id, wallet: user.wallet, plan: user.plan },
        process.env.JWT_SECRET,
        { expiresIn: "90d" },
      );

      return res.json({
        success: true,
        token,
        message: "✅ Existing API Key reused.",
      });
    }

    user = {
      user_id: `api_${Date.now()}`,
      wallet: walletAddress,
      name: name || "",
      plan: "free",
      created_at: new Date(),
      is_active: true,
      usage_count: 0,
      monthly_quota: 10000,
    };

    await apiUsersCollection.insertOne(user);

    const token = jwt.sign(
      { id: user.user_id, wallet: user.wallet, plan: user.plan },
      process.env.JWT_SECRET,
      { expiresIn: "90d" },
    );

    res.json({
      success: true,
      token,
      message:
        "✅ Here is your API Key. Please contact project owner to activate your API key.",
    });
  });

  router.get("/api/user-status", async (req, res) => {
    if (req.user?.type !== "jwt") {
      return res.status(403).json({ error: "Not a JWT user." });
    }

    const apiUser = await apiUsersCollection.findOne({ user_id: req.user.id });
    if (!apiUser) {
      return res.status(404).json({ error: "API user not found." });
    }

    res.json({
      user_id: apiUser.user_id,
      wallet: apiUser.wallet,
      plan: apiUser.plan,
      usage_count: apiUser.usage_count || 0,
      quota: apiUser.monthly_quota || "unlimited",
      is_active: apiUser.is_active,
      created_at: apiUser.created_at,
    });
  });

  return router;
}
