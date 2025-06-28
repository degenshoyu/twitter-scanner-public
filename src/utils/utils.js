import { logToMongo } from "./logger.js";
import path from "path";

export function logWithTimestamp(message, job_id = null, module = null) {
  const timestamp = new Date().toISOString();

  let prefix = "";
  if (typeof job_id === "string") {
    prefix = `[${job_id}]`;
  } else if (job_id && typeof job_id === "object" && job_id.job_id) {
    prefix = `[${job_id.job_id}]`;
  } else if (module) {
    prefix = `[${module}]`;
  } else {
    prefix = `[core]`;
  }

  const fullMessage = `${prefix} ${message}`;
  console.log(`[${timestamp}]${fullMessage}`);

  logToMongo({
    job_id: typeof job_id === "string" ? job_id : null,
    message: fullMessage,
    module: module || "core",
  }).catch(() => {});
}

export function logWithJobs(
  message,
  retweetJobId,
  tweetJobId,
  module = "core",
) {
  const timestamp = new Date().toISOString();

  const prefix = [
    tweetJobId ? `[${tweetJobId}]` : null,
    retweetJobId ? `[${retweetJobId}]` : null,
    `[${module}]`,
  ]
    .filter(Boolean)
    .join(" ");

  const fullMessage = `${prefix} ${message}`;
  console.log(`[${timestamp}]${fullMessage}`);

  const job_id = tweetJobId || retweetJobId || null;

  logToMongo({
    job_id,
    tweet_job_id: tweetJobId || null,
    retweet_job_id: retweetJobId || null,
    module,
    message: fullMessage,
  }).catch(() => {});
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildSearchUrl({
  screen_name,
  keyword,
  exclude_name = [],
  start_date,
  end_date,
  useLive = true,
  min_faves,
}) {
  let qParts = [];

  if (keyword && keyword.length > 0) {
    const keywordsQuery = Array.isArray(keyword)
      ? `(${keyword.join(" OR ")})`
      : keyword;
    qParts.push(keywordsQuery);
  }

  if (screen_name && screen_name.length > 0) {
    const screenQuery = Array.isArray(screen_name)
      ? `(${screen_name.map((u) => `from:${u}`).join(" OR ")})`
      : `from:${screen_name}`;
    qParts.push(screenQuery);
  }

  if (exclude_name && exclude_name.length > 0) {
    const excludeQuery = Array.isArray(exclude_name)
      ? `(${exclude_name.map((u) => `-from:${u}`).join(" AND ")})`
      : `-from:${exclude_name}`;
    qParts.push(excludeQuery);
  }

  if (start_date) qParts.push(`since:${start_date}`);
  if (end_date) qParts.push(`until:${end_date}`);

  if (min_faves && Number.isInteger(min_faves)) {
    qParts.push(`min_faves:${min_faves}`);
  }

  qParts.push(`-filter:replies`);

  const q = qParts.join(" ");

  const encoded = encodeURIComponent(q);
  let url = `https://x.com/search?q=${encoded}&src=typed_query`;
  if (useLive) url += "&f=live";
  return url;
}

export async function gotoSafe(
  page,
  url,
  timeout = 30000,
  retries = 2,
  jobId = null,
) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      await page.goto(url, { waitUntil: "networkidle2", timeout });
      return;
    } catch (err) {
      lastErr = err;
      logWithTimestamp(
        `❌ GOTO attempt ${i + 1} failed: ${err.message} | URL: ${url}`,
        jobId,
      );
      await sleep(2000 + Math.random() * 2000);
    }
  }
  throw new Error(`GOTO failed after ${retries + 1} tries: ${url}`);
}
