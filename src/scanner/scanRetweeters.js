import fs from "fs";
import path from "path";
import { logWithTimestamp, sleep, logWithJobs } from "../utils/utils.js";
import { pickCookieFile, markCookieInvalid } from "../utils/cookieManager.js";
import { gotoSafe } from "../utils/utils.js";
import { usePage, usePageWithQueue } from "../utils/puppeteerPoolManager.js";
import { isTransientPuppeteerError } from "../utils/puppeteerErrorUtils.js";
import { logToMongo } from "../utils/logger.js";
import { v4 as uuidv4 } from "uuid";
import { warn } from "console";

export async function tweetRetweeters(
  page,
  tweetId,
  tweeter,
  retweetJobId,
  tweetJobId,
) {
  if (page.isClosed()) {
    logWithJobs(
      "❌ tweetRetweeters aborted: page was already closed",
      retweetJobId,
      tweetJobId,
    );
    throw new Error("Puppeteer page is closed before scanning retweeters");
  }

  let actualTweeter = tweeter;

  try {
    const tweetUrl = `https://x.com/${tweeter}/status/${tweetId}`;
    await gotoSafe(page, tweetUrl, 45000);

    const finalUrl = page.url();
    const match = finalUrl.match(/^https:\/\/x\.com\/([^\/]+)\/status/);
    const resolved = match?.[1];

    if (resolved && resolved !== "unknownuser") {
      actualTweeter = resolved;
      logWithJobs(
        `👁️ Real tweeter username resolved from URL: ${actualTweeter}`,
        retweetJobId,
        tweetJobId,
      );
    } else if (tweeter && tweeter !== "unknownuser") {
      actualTweeter = tweeter;
      logWithJobs(
        `⚠️ Could not resolve tweeter from URL. Using fallback: ${tweeter}`,
        retweetJobId,
        tweetJobId,
      );
    } else {
      actualTweeter = "unknownuser";
      logWithJobs(
        `❌ Failed to resolve tweeter. Using default: unknownuser`,
        retweetJobId,
        tweetJobId,
      );
    }
  } catch (e) {
    logWithJobs(
      `❌ Exception while opening tweet page: ${e.message}`,
      retweetJobId,
      tweetJobId,
    );
    actualTweeter = tweeter || "unknownuser";
  }

  const retweetUrl = `https://x.com/${actualTweeter}/status/${tweetId}/retweets`;
  logWithJobs(
    `👀 Opening retweet page: ${retweetUrl}`,
    retweetJobId,
    tweetJobId,
  );

  await gotoSafe(page, retweetUrl, 60000);

  const seenUsers = new Set();
  let scrollCount = 0;
  let noGrowthCounter = 0;
  const maxNoGrowth = 8;

  while (true) {
    let newUsers = [];
    try {
      newUsers = await page.evaluate(() => {
        const retweetSection = document.querySelector(
          'div[aria-label="Timeline: Reposts"]',
        );
        if (!retweetSection) return [];

        return Array.from(
          retweetSection.querySelectorAll(
            '[data-testid="UserCell"] div[dir="ltr"] > span',
          ),
        )
          .map((el) => el.textContent)
          .filter((text) => text && text.startsWith("@"))
          .map((text) => text.slice(1));
      });
    } catch (err) {
      logWithJobs(
        `❌ page.evaluate failed: ${err.message}`,
        retweetJobId,
        tweetJobId,
      );

      if (isTransientPuppeteerError(err)) {
        logWithTimestamp(`⚠️ Transient Puppeteer Error: ${err.message}`, jobId);
        throw new Error(
          `Transient Puppeteer error (detached/closed): ${err.message}`,
        );
      } else {
        throw err;
      }
    }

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

    try {
      await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.8));
    } catch (err) {
      logWithJobs(
        `⚠️ scroll evaluate failed: ${err.message}`,
        retweetJobId,
        tweetJobId,
      );
      throw err;
    }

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

    let html = "";
    try {
      html = await page.content();
    } catch (err) {
      logWithJobs(
        `❌ page.content failed: ${err.message}`,
        retweetJobId,
        tweetJobId,
      );
      throw err;
    }

    const dumpDir = path.join("data", "retweeter_dumps");
    fs.mkdirSync(dumpDir, { recursive: true });
    const dumpPath = path.join(dumpDir, `${retweetJobId}_${tweetId}.html`);
    fs.writeFileSync(dumpPath, html);
    logWithJobs(`🧾 Dumped HTML to ${dumpPath}`, retweetJobId, tweetJobId);
  }

  return {
    retweeters: [...seenUsers],
    actualTweeter,
  };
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

  const usePool = process.env.USE_BROWSER_POOL === "true";
  const cookiesPath = await pickCookieFile();

  try {
    await usePageWithQueue(tweetJobId, async (page) => {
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
          const { retweeters: retweeterList, actualTweeter } =
            await tweetRetweeters(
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
                retweeters: retweeterList,
                retweeters_count: retweeterList.length,
                retweeters_scanned_at: new Date(),
                tweeter: actualTweeter,
              },
              $push: {
                retweeters_history: {
                  scanned_at: new Date(),
                  job_id: retweetJobId,
                  retweeters: retweeterList,
                },
              },
            },
          );
          logWithJobs(
            `✅ ${tweetId} ← ${retweeterList.length} retweeters`,
            retweetJobId,
            tweetJobId,
          );
          await sleep(1000 + Math.random() * 1000);
        } catch (err) {
          logWithJobs(
            `⚠️ Skipping failed tweet ${tweetId}: ${err.message}`,
            retweetJobId,
            tweetJobId,
          );
          continue;
        }
      }
    });
  } catch (err) {
    markCookieInvalid(cookiesPath);
    logWithJobs(
      `❌ Retweeter scan job failed: ${err.message}`,
      retweetJobId,
      tweetJobId,
    );
    await jobsCol.updateOne(
      { job_id: retweetJobId },
      {
        $set: {
          status: "failed",
          failed_at: new Date(),
        },
      },
    );
    return;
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
