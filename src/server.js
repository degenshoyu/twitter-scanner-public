// src/server.js
import express from "express";
import bodyParser from "body-parser";
import puppeteer from "puppeteer-extra";
import { searchTwitter } from "./scanner/searchTweets.js";
import { batchSearchTwitter } from "./scanner/batchRunner.js";
import fs from "fs/promises";
import path from "path";
import dotenv from "dotenv";
import { v4 as uuidv4 } from "uuid";
import { logWithTimestamp } from "./utils.js";

dotenv.config();

const app = express();
const port = 3000;

const jobs = {};

app.use(bodyParser.json());

app.use((req, res, next) => {
  const authHeader = req.headers["authorization"];
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid Authorization header." });
  }
  const token = authHeader.split(" ")[1];
  if (token !== process.env.API_SECRET_TOKEN) {
    return res.status(403).json({ error: "Invalid API token." });
  }
  next();
});

const ensureDataDir = async () => {
  const dataDir = path.join(process.cwd(), "data");
  try {
    await fs.mkdir(dataDir, { recursive: true });
  } catch (err) {
    console.error("Error creating /data folder", err);
  }
};

// ➡️ 单个搜索任务
app.post("/search", async (req, res) => {
  const { screen_name, keyword, start_date, end_date } = req.body;
  if (!screen_name || !start_date || !end_date) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const jobId = `search_${Date.now()}_${uuidv4()}`;
  jobs[jobId] = { status: "queued", type: "search", params: req.body };

  res.json({ success: true, job_id: jobId });

  (async () => {
    try {
      jobs[jobId].status = "processing";
      const tweets = await searchTwitter({ screen_name, keyword, start_date, end_date });
      jobs[jobId].status = "completed";
      jobs[jobId].resultPath = `./data/${screen_name}_${Array.isArray(keyword) ? keyword.join("-") : keyword}_${start_date}_${end_date}.json`;
    } catch (err) {
      jobs[jobId].status = "failed";
      jobs[jobId].error = err.message;
    }
  })();
});

app.post("/batch-search", async (req, res) => {
  const { screen_names, keywords, start_date, end_date } = req.body;
  if (!screen_names || !keywords || !start_date || !end_date) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const jobId = `batch_${Date.now()}_${uuidv4()}`;
  jobs[jobId] = { status: "queued", type: "batch", params: req.body };

  res.json({ success: true, job_id: jobId });

  (async () => {
    try {
      jobs[jobId].status = "processing";
      await batchSearchTwitter({
        screenNames: screen_names,
        keywords,
        startDate: start_date,
        endDate: end_date,
      });
      jobs[jobId].status = "completed";
      jobs[jobId].resultPath = "./data/";
    } catch (err) {
      jobs[jobId].status = "failed";
      jobs[jobId].error = err.message;
    }
  })();
});

app.get("/job-status/:jobId", (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId];

  if (!job) {
    return res.status(404).json({ error: "Job not found" });
  }

  res.json({
    job_id: jobId,
    status: job.status,
    ...(job.error && { error: job.error }),
    ...(job.resultPath && { result_path: job.resultPath }),
  });
});

app.get("/job-result/:jobId", async (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId];

  if (!job) {
    return res.status(404).json({ error: "Job not found" });
  }
  if (job.status !== "completed") {
    return res.status(400).json({ error: `Job not completed yet. Current status: ${job.status}` });
  }
  if (!job.resultPath) {
    return res.status(500).json({ error: "No result file available" });
  }

  try {
    const fileContent = await fs.readFile(job.resultPath, "utf-8");
    res.setHeader("Content-Type", "application/json");
    res.send(fileContent);
  } catch (err) {
    res.status(500).json({ error: "Failed to read result file" });
  }
});

// ➡️ 健康检查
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
