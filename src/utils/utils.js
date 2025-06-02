import { logToMongo } from "./logger.js";

export function logWithTimestamp(message, job_id = null, module = "core") {
  const timestamp = new Date().toISOString();
  const jobInfo = job_id ? `[${job_id}] ` : "";
  const fullMessage = `${jobInfo} ${message}`;
  console.log(`[${timestamp}]${fullMessage}`);

  logToMongo({ job_id, message: fullMessage, module }).catch(() => {});
}

export function logWithJobs(message, retweetJobId, tweetJobId, module = "core") {
  const timestamp = new Date().toISOString();
  const fullMessage = `[${retweetJobId}] [${tweetJobId}] ${message}`;
  console.log(`[${timestamp}] ${fullMessage}`);

  logToMongo({ job_id: retweetJobId, message: fullMessage, module }).catch(() => {});
}


export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildSearchUrl({
  screen_name,
  keyword,
  start_date,
  end_date,
  useLive = true,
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

  if (start_date) qParts.push(`since:${start_date}`);
  if (end_date) qParts.push(`until:${end_date}`);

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
  timeout = 25000,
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
        `❌ GOTO attempt ${i + 1} failed: ${err.message}`,
        jobId,
      );
      await sleep(2000 + Math.random() * 2000);
    }
  }
  throw new Error(`GOTO failed after ${retries + 1} tries: ${url}`);
}
