// src/scanner/fetchUserTimeline.js

import { getPageWithQueue } from "../utils/puppeteerPoolManager.js";
import { logWithTimestamp, logWithJobs } from "../utils/utils.js";
import { scrapeTweets } from "../utils/scraper.js";
import { preparePageForScraping } from "../utils/scrapePreCheck.js";
import fs from "fs/promises";
import path from "path";
import dotenv from "dotenv";
dotenv.config();

const DUMP_HTML = process.env.DUMP_HTML === "true";

export async function fetchUserTimelineWithPage(
  page,
  screen_name,
  job_id = null,
) {
  const url = `https://x.com/${screen_name}`;
  logWithTimestamp(`[user-timeline] 📩 Fetching user timeline: ${url}`, job_id);

  try {
    await page.goto(url, { waitUntil: "networkidle2", timeout: 35000 });

    await preparePageForScraping(page, screen_name, job_id);

    let tweets = [];
    try {
      tweets = await scrapeTweets(page, { screen_name, job_id });
    } catch (err) {
      logWithTimestamp(`[scrapeTweets] ❌ Failed with: ${err.message}`, job_id);
    }

    if (DUMP_HTML) {
      try {
        const html = await page.content();
        const successDumpPath = path.join(
          "data/user_timeline_dumps",
          `SUCCESS_${screen_name}_${job_id}.html`,
        );
        await fs.mkdir(path.dirname(successDumpPath), { recursive: true });
        await fs.writeFile(successDumpPath, html);
        logWithTimestamp(`[🧾 HTML Dumped] ${successDumpPath}`, job_id);
      } catch (e) {
        logWithTimestamp(`[❗ Dump Failed] ${e.message}`, job_id);
      }
    }

    logWithTimestamp(
      `[🧩 Eval] Found ${tweets.length} tweets from DOM`,
      job_id,
    );

    return {
      tweets,
      scanned_at: new Date().toISOString(),
    };
  } catch (err) {
    logWithTimestamp(
      `[user-timeline] ❌ Unexpected error: ${err.message}`,
      job_id,
    );

    if (DUMP_HTML) {
      try {
        const html = await page.content();
        const failDumpPath = path.join(
          "data/user_timeline_dumps",
          `FAILED_${screen_name}_${job_id || Date.now()}.html`,
        );
        await fs.mkdir(path.dirname(failDumpPath), { recursive: true });
        await fs.writeFile(failDumpPath, html);
        logWithTimestamp(`[🧾 HTML Dumped] ${failDumpPath}`, job_id);
      } catch (dumpErr) {
        logWithTimestamp(`[❗ Dump Failed] ${dumpErr.message}`, job_id);
      }
    }

    return {
      tweets: [],
      error: err.message,
    };
  }
}
