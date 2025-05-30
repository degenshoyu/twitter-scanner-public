// src/server.js
import express from "express";
import cors from "cors";
import bodyParser from "body-parser";
import puppeteer from "puppeteer-extra";
import { searchTwitter } from "./scanner/searchTweets.js";
import { batchSearchTwitter } from "./scanner/batchRunner.js";
import { createOrReuseJob } from "./utils/jobUtils.js";
import { scanRetweetersForJob } from "./scanner/scanRetweeters.js";
import { initLogger, getLogsCollection } from "./utils/logger.js";
import fs from "fs/promises";
import path from "path";
import dotenv from "dotenv";
import { v4 as uuidv4 } from "uuid";
import { logWithTimestamp } from "./utils/utils.js";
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

await initLogger();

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

  const { job_id, reused, job_doc } = await createOrReuseJob({
    type: "search",
    params: req.body,
    jobsCollection,
  });

  if (reused) {
    return res.json({
      success: true,
      job_id,
      reused: true,
      next_possible_request: new Date(
        new Date(job_doc.created_at).getTime() + 60 * 60 * 1000,
      ).toISOString(),
      message: "Reused recent job. Wait at least 1 hour for new data.",
    });
  }

  res.json({ success: true, job_id, reused: false });

  (async () => {
    try {
      await jobsCollection.updateOne(
        { job_id },
        { $set: { status: "processing" } },
      );
      const { tweets, tweetIds } = await globalLimiter(() =>
        searchTwitter(
          { screen_name, keyword, start_date, end_date },
          tweetsCollection,
          jobsCollection,
          job_id,
        ),
      );
      await jobsCollection.updateOne(
        { job_id },
        {
          $set: {
            status: "completed",
          },
        },
      );
    } catch (err) {
      await jobsCollection.updateOne(
        { job_id },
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

  const { job_id, reused, job_doc } = await createOrReuseJob({
    type: "batch",
    params: req.body,
    jobsCollection,
  });

  if (reused) {
    return res.json({
      success: true,
      job_id,
      reused: true,
      next_possible_request: new Date(
        new Date(job_doc.created_at).getTime() + 60 * 60 * 1000,
      ).toISOString(),
      message: "Reused recent batch job. Wait at least 1 hour for new data.",
    });
  }

  res.json({ success: true, job_id, reused: false });

  (async () => {
    try {
      await jobsCollection.updateOne(
        { job_id },
        { $set: { status: "processing" } },
      );

      let totalTweets = 0;
      let allTweetIds = [];

      for (const name of screen_name) {
        const { tweets, tweetIds } = await globalLimiter(() =>
          searchTwitter(
            { screen_name: name, keyword, start_date, end_date },
            tweetsCollection,
            jobsCollection,
            job_id,
          ),
        );
        totalTweets += tweetIds.length;
        allTweetIds.push(...tweetIds);
      }

      await jobsCollection.updateOne(
        { job_id },
        {
          $set: {
            status: "completed",
          },
        },
      );
    } catch (err) {
      await jobsCollection.updateOne(
        { job_id },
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
    screen_name: job.params?.screen_name || null,
    keyword: job.params?.keyword || null,
    start_date: job.params?.start_date,
    end_date: job.params?.end_date,
    tweets_count: job.tweets_count || 0,
    tweets: [],
    ...(job.error && { error: job.error }),
  };

  if (job.status === "completed") {
    const tweetIds = job.matched_tweets || [];
    const tweets = tweetIds.length
      ? await tweetsCollection.find({ tweetId: { $in: tweetIds } }).toArray()
      : [];

    response.tweets = tweets.map((t, idx) => {
      const scan = (t.history || []).find((h) => h.job_id === job.job_id) || {};
      return {
        _id: t._id,
        tweetId: t.tweetId,
        tweeter: t.tweeter,
        textContent: t.textContent,
        datetime: t.datetime,
        statusLink: t.statusLink,
        initial_scanned_at: t.initial_scanned_at,
        last_scanned_at: t.last_scanned_at,
        tweetNumber: scan.tweetNumber || idx + 1,
        views: scan.views,
        likes: scan.likes,
        replies: scan.replies,
        retweets: scan.retweets,
        retweeters: t.retweeters || [],
        history: t.history || [],
      };
    });
  } else if (job.status === "failed") {
    response.message = "Job failed during execution.";
  } else if (job.status === "processing") {
    response.message = "Job is still being processed. Please try again later.";
  }

  res.json(response);
});

app.post("/job/retweeters", async (req, res) => {
  const { job_id } = req.body;
  if (!job_id) return res.status(400).json({ error: "Missing job_id" });

  const retweet_job_id = `retweet_${Date.now()}_${uuidv4()}`;

  logWithTimestamp(
    `[retweet ${retweet_job_id}] [src ${job_id}] 📩 Retweet scan requested.`,
  );

  setImmediate(async () => {
    try {
      await scanRetweetersForJob(db, job_id, retweet_job_id);
    } catch (err) {
      logWithTimestamp(
        `[retweet ${retweet_job_id}] [src ${job_id}] ❌ Retweeter scan failed: ${err.message}`,
      );
    }
  });

  return res.json({
    success: true,
    job_id,
    retweet_job_id,
    message: "Retweeter scan started in background",
  });
});

app.get("/logs", async (req, res) => {
  const { job_id, limit = 50 } = req.query;

  if (!job_id) {
    return res.status(400).json({ error: "Missing job_id" });
  }

  try {
    const logsCollection = getLogsCollection();
    const logs = await logsCollection
      .find({ job_id })
      .sort({ timestamp: -1 })
      .limit(parseInt(limit))
      .toArray();

    res.json({ job_id, count: logs.length, logs });
  } catch (err) {
    console.error("❌ Error fetching logs:", err);
    res.status(500).json({ error: "Internal Server Error" });
  }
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
