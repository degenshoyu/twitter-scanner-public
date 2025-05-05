// src/server.js
import express from "express";
import cors from "cors";
import bodyParser from "body-parser";
import puppeteer from "puppeteer-extra";
import { searchTwitter } from "./scanner/searchTweets.js";
import { batchSearchTwitter } from "./scanner/batchRunner.js";
import fs from "fs/promises";
import path from "path";
import dotenv from "dotenv";
import { v4 as uuidv4 } from "uuid";
import { logWithTimestamp } from "./utils.js";
import { MongoClient } from "mongodb";
import pLimit from "p-limit";

dotenv.config();

const app = express();

app.use(
  cors({
    origin: [
      "http://157.180.95.110/",
      "http://129.146.240.20",
      "http://localhost:3000",
    ],
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

const port = 3000;

const globalLimiter = pLimit(5);

const mongoClient = new MongoClient(process.env.MONGO_URI);

await mongoClient.connect();
const db = mongoClient.db("twscanner");
const jobsCollection = db.collection("jobs");
const tweetsCollection = db.collection("tweets");

app.use(express.static(path.resolve("public")));

app.use(bodyParser.json());

app.use((req, res, next) => {
  const publicPaths = ["/test.html", "/favicon.ico", "/css/", "/js/"];
  if (
    req.method === "OPTIONS" ||
    publicPaths.some((path) => req.path.startsWith(path))
  ) {
    return next();
  }

  const authHeader = req.headers["authorization"];
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res
      .status(401)
      .json({ error: "Missing or invalid Authorization header." });
  }
  const token = authHeader.split(" ")[1];
  if (token !== process.env.API_SECRET_TOKEN) {
    return res.status(403).json({ error: "Invalid API token." });
  }
  next();
});

app.post("/search", async (req, res) => {
  const { screen_name, keyword, start_date, end_date } = req.body;
  if (!screen_name || !start_date || !end_date) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const jobId = `search_${Date.now()}_${uuidv4()}`;
  await jobsCollection.insertOne({
    job_id: jobId,
    type: "search",
    status: "queued",
    params: req.body,
    created_at: new Date(),
  });

  res.json({ success: true, job_id: jobId });

  (async () => {
    try {
      await jobsCollection.updateOne(
        { job_id: jobId },
        { $set: { status: "processing" } },
      );
      const tweets = await globalLimiter(() =>
        searchTwitter(
          { screen_name, keyword, start_date, end_date },
          tweetsCollection,
          jobsCollection,
          jobId,
        ),
      );
      await jobsCollection.updateOne(
        { job_id: jobId },
        { $set: { status: "completed", tweets_count: tweets.length } },
      );
    } catch (err) {
      await jobsCollection.updateOne(
        { job_id: jobId },
        { $set: { status: "failed", error: err.message } },
      );
    }
  })();
});

app.post("/batch-search", async (req, res) => {
  const { screen_name, keyword, start_date, end_date } = req.body;
  if (!screen_name || !keyword || !start_date || !end_date) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const jobId = `batch_${Date.now()}_${uuidv4()}`;
  await jobsCollection.insertOne({
    job_id: jobId,
    type: "batch",
    status: "queued",
    params: req.body,
    created_at: new Date(),
  });

  res.json({ success: true, job_id: jobId });

  (async () => {
    try {
      await jobsCollection.updateOne(
        { job_id: jobId },
        { $set: { status: "processing" } },
      );
      let totalTweets = 0;

      for (const name of screen_name) {
        const tweets = await globalLimiter(() =>
          searchTwitter(
            { screen_name: name, keyword, start_date, end_date },
            tweetsCollection,
            jobsCollection,
            jobId,
          ),
        );
        totalTweets += tweets.length;
      }

      await jobsCollection.updateOne(
        { job_id: jobId },
        { $set: { status: "completed", tweets_count: totalTweets } },
      );
    } catch (err) {
      await jobsCollection.updateOne(
        { job_id: jobId },
        { $set: { status: "failed", error: err.message } },
      );
    }
  })();
});

app.get("/job/:jobId", async (req, res) => {
  const { jobId } = req.params;
  const job = await jobsCollection.findOne({ job_id: jobId });

  if (!job) {
    return res.status(404).json({ error: "Job not found" });
  }

  const response = {
    job_id: job.job_id,
    status: job.status,
    keyword: job.params?.keyword || null,
    start_date: job.params?.start_date,
    end_date: job.params?.end_date,
    tweets_count: job.tweets_count || 0,
    tweets: [], // 默认空数组，适用于非 completed 状态
    ...(job.error && { error: job.error }),
  };

  if (job.status === "completed") {
    const tweets = await tweetsCollection.find({ job_id: jobId }).toArray();
    response.tweets = tweets;
  } else if (job.status === "failed") {
    response.message = "Job failed during execution.";
  } else if (job.status === "processing") {
    response.message = "Job is still being processed. Please try again later.";
  }

  res.json(response);
});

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
});
