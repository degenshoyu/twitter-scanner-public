import fs from "fs";
import path from "path";
import { launchBrowserWithCookies } from "../utils/puppeteerHelper.js";
import { logWithTimestamp, sleep } from "../utils/utils.js";
import { pickCookieFile, markCookieInvalid } from "../utils/cookieManager.js";
import { gotoSafe } from "../utils/utils.js";
import { v4 as uuidv4 } from "uuid";

export async function tweetRetweeters(page, tweetId, tweeter, jobId) {
  const url = `https://x.com/${tweeter}/status/${tweetId}/retweets`;
  logWithTimestamp(`👀 Opening retweet page: ${url}`);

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

    logWithTimestamp(
      `🔁 Scroll ${scrollCount + 1} → New: ${added}, Total: ${seenUsers.size}`,
    );

    if (added === 0) {
      noGrowthCounter++;
    } else {
      noGrowthCounter = 0;
    }

    if (noGrowthCounter >= maxNoGrowth) {
      logWithTimestamp(`✅ No growth for ${maxNoGrowth} scrolls. Done.`);
      break;
    }

    await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.8));
    await sleep(1800 + Math.random() * 800);

    scrollCount++;
    if (scrollCount >= 100) {
      logWithTimestamp(`🚫 Max scrolls reached.`);
      break;
    }
  }

  const html = await page.content();
  const dumpDir = path.join("data", "retweeter_dumps");
  fs.mkdirSync(dumpDir, { recursive: true });
  const dumpPath = path.join(dumpDir, `${jobId}_${tweetId}.html`);
  fs.writeFileSync(dumpPath, html);
  logWithTimestamp(`🧾 Dumped HTML to ${dumpPath}`);

  return [...seenUsers];
}

export async function scanRetweetersForJob(db, tweetJobId, retweetJobId) {
  const tweetsCol = db.collection("tweets");
  const jobsCol = db.collection("jobs");

  const job = await jobsCol.findOne({ job_id: tweetJobId });
  if (!job) throw new Error("Job not found");

  const tweetIds = job.matched_tweets || [];
  if (!tweetIds.length) throw new Error("No tweets in job");

  logWithTimestamp(`🚀 Starting retweeter scan job: ${retweetJobId}`);

  const cookiesPath = await pickCookieFile();

  let browser, page;
  try {
    ({ browser, page } = await launchBrowserWithCookies({ cookiesPath }));
  } catch (err) {
    markCookieInvalid(cookiesPath);
    throw err;
  }

  for (const tweetId of tweetIds) {
    const tweet = await tweetsCol.findOne({ tweetId });
    if (!tweet || !tweet.tweeter) {
      logWithTimestamp(`⚠️ Missing tweet or tweeter for ${tweetId}, skipping.`);
      continue;
    }

    try {
      const retweeters = await tweetRetweeters(
        page,
        tweetId,
        tweet.tweeter,
        retweetJobId,
      );
      await tweetsCol.updateOne(
        { tweetId },
        {
          $set: {
            retweeters,
            retweeters_count: retweeters.length,
            retweeters_scanned_at: new Date(),
          },
        },
      );
      logWithTimestamp(`✅ ${tweetId} ← ${retweeters.length} retweeters`);
      await sleep(1000 + Math.random() * 1000);
    } catch (err) {
      logWithTimestamp(`❌ ${tweetId} FAILED: ${err.message}`);
    }
  }

  await browser.close();
  logWithTimestamp(`🏁 Retweeter scan complete: ${retweetJobId}`);
}
