// src/server.js
// Core
import express from "express";
import cors from "cors";
import bodyParser from "body-parser";
import path from "path";
import dotenv from "dotenv";
import { MongoClient } from "mongodb";
import { v4 as uuidv4 } from "uuid";
// import rateLimit from "express-rate-limit";
import pLimit from "p-limit";
import puppeteer from "puppeteer-extra";

// Swagger
import swaggerUi from "swagger-ui-express";
import swaggerSpec from "./swagger.js";

// Routes
import createJobRouter from "./routes/job.js";
import createSearchRouter from "./routes/search.js";
import createTweetByIdRouter from "./routes/tweetById.js";
import createRetweeterRouter from "./routes/retweeter.js";
import createLogRouter from "./routes/log.js";
import createUserRouter from "./routes/user.js";
import createPoolRouter from "./routes/pool.js";
import createAuthRouter from "./routes/auth.js";
// import createPriceRouter from "./routes/price.js";

// Utils
import { initLogger, getLogsCollection } from "./utils/logger.js";
import { initPool } from "./utils/puppeteerPoolManager.js";
import { mixedAuth } from "./middlewares/auth.js";

dotenv.config();

const app = express();

app.use(
  cors({
    origin: [
      "https://www.ctscreener.xyz",
      "http://157.180.95.110/",
      "http://localhost:3000",
    ],
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

const port = 3000;

const globalLimiter = pLimit(5);

const mongoClient = new MongoClient(process.env.MONGO_URI);

await mongoClient.connect();
const db = mongoClient.db("twscanner");
const jobsCollection = db.collection("jobs");
const tweetsCollection = db.collection("tweets");
const usersCollection = db.collection("users");
const apiUsersCollection = db.collection("api_users");

/*
const jwtLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  keyGenerator: (req) => {
    return req.user?.id || req.ip;
  },
  handler: (req, res) => {
    res.status(429).json({ error: "Too many requests. Please slow down." });
  },
});
*/
const jwtLimiter = (req, res, next) => next();

await initLogger();

await initPool();

app.use(express.static(path.resolve("public")));

app.use(bodyParser.json());

app.use((req, res, next) => {
  if (req.path.startsWith("/docs") || req.path === "/api/request-key")
    return next();
  return mixedAuth(req, res, next);
});

app.use(async (req, res, next) => {
  if (req.user?.type === "jwt") {
    const apiUser = await apiUsersCollection.findOne({ user_id: req.user.id });

    if (
      apiUser?.monthly_quota &&
      apiUser.usage_count >= apiUser.monthly_quota
    ) {
      return res.status(429).json({ error: "Monthly quota exceeded." });
    }

    await apiUsersCollection.updateOne(
      { user_id: req.user.id },
      { $inc: { usage_count: 1 } },
    );
  }
  next();
});

app.use("/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

app.use("/", createJobRouter(db, jwtLimiter));
app.use("/", createSearchRouter(db, jwtLimiter));
app.use("/", createTweetByIdRouter(db, jwtLimiter));
app.use("/", createRetweeterRouter(db, jwtLimiter));
app.use("/", createLogRouter(jwtLimiter));
app.use("/", createUserRouter(db, jwtLimiter));
app.use("/pool", createPoolRouter());
app.use("/", createAuthRouter(db));
// app.use("/api/solana", createPriceRouter(db));

app.get("/status", (req, res) => {
  res.json({ status: "ok", time: new Date().toISOString() });
});

app.listen(port, async () => {
  console.log(`🚀 Server running at http://localhost:${port}`);

  try {
    const proxyServer = process.env.HTTP_PROXY || null;
    const launchArgs = ["--no-sandbox", "--disable-setuid-sandbox"];

    if (proxyServer) {
      const proxyUrl = new URL(proxyServer);
      const proxyHostPort = `${proxyUrl.hostname}:${proxyUrl.port}`;
      launchArgs.push(`--proxy-server=${proxyHostPort}`);
    }

    const browser = await puppeteer.launch({
      headless: true,
      args: launchArgs,
    });

    const page = await browser.newPage();

    if (proxyServer && proxyServer.includes("@")) {
      const proxyUrl = new URL(proxyServer);
      await page.authenticate({
        username: proxyUrl.username,
        password: proxyUrl.password,
      });
    }

    await page.goto("https://api.ipify.org?format=json", {
      waitUntil: "networkidle2",
    });
    const ipInfo = await page.evaluate(() => document.body.innerText);
    console.log(`🌐 Current Proxy IP: ${ipInfo}`);

    await browser.close();
  } catch (err) {
    console.error("❌ Failed to detect proxy IP:", err.message);
  }
  if (process.env.ENABLE_LIVE_WATCHER === "true") {
    import("./telegram/entry.js").then((mod) => {
      mod.startEntry();
    });
  }
});
