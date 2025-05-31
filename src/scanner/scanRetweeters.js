import fs from "fs";
import path from "path";
import { launchBrowserWithCookies } from "../utils/puppeteerHelper.js";
import { logWithTimestamp, sleep } from "../utils/utils.js";
import { pickCookieFile, markCookieInvalid } from "../utils/cookieManager.js";
import { gotoSafe } from "../utils/utils.js";
import { v4 as uuidv4 } from "uuid";
import { warn } from "console";

function logWithJobs(message, retweetJobId, tweetJobId) {
  logWithTimestamp(`[${retweetJobId}] [${tweetJobId}] ${message}`);
}

export async function tweetRetweeters(
  page,
  tweetId,
  tweeter,
  retweetJobId,
  tweetJobId,
) {
  const url = `https://x.com/${tweeter}/status/${tweetId}/retweets`;
  logWithJobs(`👀 Opening retweet page: ${url}`, retweetJobId, tweetJobId);

  await gotoSafe(page, url, 60000);

  const seenUsers = new Set();
  let scrollCount = 0;
  let noGrowthCounter = 0;
  const maxNoGrowth = 8;

  while (true) {
    const newUsers = await page.evaluate(() => {
      return Array.from(
        document.querySelectorAll(
          '[data-testid="UserCell"] div[dir="ltr"] > span',
        ),
      )
        .map((el) => el.textContent)
        .filter((text) => text && text.startsWith("@"))
        .map((text) => text.slice(1));
    });

    let added = 0;
    for (const user of newUsers) {
      if (!seenUsers.has(user)) {
        seenUsers.add(user);
        added++;
      }
    }

    logWithJobs(
      `🔁 Scroll ${scrollCount + 1} → New: ${added}, Total: ${seenUsers.size}`,
      retweetJobId,
      tweetJobId,
    );

    if (added === 0) {
      noGrowthCounter++;
    } else {
      noGrowthCounter = 0;
    }

    if (noGrowthCounter >= maxNoGrowth) {
      logWithJobs(
        `✅ No growth for ${maxNoGrowth} scrolls. Done.`,
        retweetJobId,
        tweetJobId,
      );
      break;
    }

    await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.8));
    await sleep(1800 + Math.random() * 800);

    scrollCount++;
    if (scrollCount >= 100) {
      logWithJobs(`🚫 Max scrolls reached.`, retweetJobId, tweetJobId);
      break;
    }
  }

  if (process.env.DUMP_HTML === "true") {
    logWithJobs(
      `🪛 DUMP_HTML enabled. Will write full HTML for each tweet.`,
      retweetJobId,
      tweetJobId,
    );
    const html = await page.content();
    const dumpDir = path.join("data", "retweeter_dumps");
    fs.mkdirSync(dumpDir, { recursive: true });
    const dumpPath = path.join(dumpDir, `${retweetJobId}_${tweetId}.html`);
    fs.writeFileSync(dumpPath, html);
    logWithJobs(`🧾 Dumped HTML to ${dumpPath}`, retweetJobId, tweetJobId);
  }

  return [...seenUsers];
}

export async function scanRetweetersForJob(db, tweetJobId, retweetJobId) {
  const tweetsCol = db.collection("tweets");
  const jobsCol = db.collection("jobs");

  const job = await jobsCol.findOne({ job_id: tweetJobId });
  if (!job) throw new Error("Job not found");

  await jobsCol.insertOne({
    job_id: retweetJobId,
    type: "retweeters",
    status: "processing",
    tweet_job_id: tweetJobId,
    tweet_ids: job.matched_tweets || [],
    tweet_count: (job.matched_tweets || []).length,
    source_job: tweetJobId,
    created_at: new Date(),
  });

  const tweetIds = job.matched_tweets || [];
  if (!tweetIds.length) throw new Error("No tweets in job");

  logWithJobs(
    `🚀 Starting retweeter scan job: ${retweetJobId}`,
    retweetJobId,
    tweetJobId,
  );

  const cookiesPath = await pickCookieFile();

  let browser, page, release;
  let released = false;
  const usePool = process.env.USE_BROWSER_POOL === "true";

  try {
    const result = await launchBrowserWithCookies({
      jobId: tweetJobId,
      cookiesPath,
      usePool,
    });
    browser = result.browser;
    page = result.page;
    release = result.release;
  } catch (err) {
    markCookieInvalid(cookiesPath);
    throw err;
  }

  for (const tweetId of tweetIds) {
    const tweet = await tweetsCol.findOne({ tweetId });
    if (!tweet || !tweet.tweeter) {
      logWithJobs(
        `⚠️ Missing tweet or tweeter for ${tweetId}, skipping.`,
        retweetJobId,
        tweetJobId,
      );
      continue;
    }

    try {
      const retweeters = await tweetRetweeters(
        page,
        tweetId,
        tweet.tweeter,
        retweetJobId,
        tweetJobId,
      );
      await tweetsCol.updateOne(
        { tweetId },
        {
          $set: {
            retweeters,
            retweeters_count: retweeters.length,
            retweeters_scanned_at: new Date(),
          },
          $push: {
            retweeters_history: {
              scanned_at: new Date(),
              job_id: retweetJobId,
              retweeters: retweeters,
            },
          },
        },
      );
      logWithJobs(
        `✅ ${tweetId} ← ${retweeters.length} retweeters`,
        retweetJobId,
        tweetJobId,
      );
      await sleep(1000 + Math.random() * 1000);
    } catch (err) {
      logWithJobs(
        `❌ ${tweetId} FAILED: ${err.message}`,
        retweetJobId,
        tweetJobId,
      );
      try {
        await browser.close();
      } catch (_) {}
      break;
    }
  }

  if (usePool && release && !released) {
    release();
    released = true;
  } else if (browser) {
    await browser.close().catch(() => {});
  }

  logWithJobs(
    `🏁 Retweeter scan complete: ${retweetJobId}`,
    retweetJobId,
    tweetJobId,
  );
  await jobsCol.updateOne(
    { job_id: retweetJobId },
    {
      $set: {
        status: "completed",
        completed_at: new Date(),
      },
    },
  );
}
