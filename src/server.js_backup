// src/server.js
import express from "express";
import bodyParser from "body-parser";
import puppeteer from "puppeteer-extra";
import { searchTwitter } from "./scanner/searchTweets.js";
import { batchSearchTwitter } from "./scanner/batchRunner.js";
import fs from "fs/promises";
import path from "path";
import dotenv from "dotenv";
dotenv.config();

// console.log("🔑 Loaded API_SECRET_TOKEN:", process.env.API_SECRET_TOKEN);

const app = express();
const port = 3000;

app.use(bodyParser.json());

app.use((req, res, next) => {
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

const ensureDataDir = async () => {
  const dataDir = path.join(process.cwd(), "data");
  try {
    await fs.mkdir(dataDir, { recursive: true });
  } catch (err) {
    console.error("Error creating /data folder", err);
  }
};

app.post("/search", async (req, res) => {
  const { screen_name, keyword, start_date, end_date } = req.body;
  if (!screen_name || !start_date || !end_date) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  try {
    await ensureDataDir();

    console.log(
      `🔍 Starting search: ${screen_name}, ${keyword}, ${start_date} - ${end_date}`,
    );
    const results = await searchTwitter({
      screen_name,
      keyword,
      start_date,
      end_date,
    });

    res.json({
      success: true,
      screen_name,
      keyword,
      start_date,
      end_date,
      tweets_collected: results.length,
    });
  } catch (err) {
    console.error("❌ Search error", err);
    res.status(500).json({ error: "Search failed" });
  }
});

app.post("/batch-search", async (req, res) => {
  const { screen_names, keywords, start_date, end_date } = req.body;
  if (!screen_names || !keywords || !start_date || !end_date) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  try {
    const resultsSummary = await batchSearchTwitter({
      screenNames: screen_names,
      keywords,
      startDate: start_date,
      endDate: end_date,
    });

    res.json({ success: true, summary: resultsSummary });
  } catch (err) {
    console.error("❌ Batch search error", err);
    res.status(500).json({ error: "Batch search failed" });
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
