// src/scanner/searchTweetsSpeed.js

import { usePageWithQueue } from "../utils/puppeteerPoolManager.js";
import { scrapeTweets } from "../utils/scraper.js";
import {
  buildSearchUrl,
  logWithJobs,
  gotoSafe,
  sleep,
} from "../utils/utils.js";
import { pickCookieFile } from "../utils/cookieManager.js";

export async function searchTweetsSpeed(
  options,
  jobId = null,
  jobsCollection = null,
) {
  const cookiesPath = await pickCookieFile();
  options.cookiesPath = cookiesPath;

  return await usePageWithQueue(jobId, async (page) => {
    const searchUrl = buildSearchUrl(options);
    logWithJobs(
      `🚀 searchTweetsSpeed start: ${searchUrl}`,
      null,
      jobId,
      "speed",
    );

    await gotoSafe(page, searchUrl, 30000, 2, jobId);

    const seenIds = new Set();
    let allTweets = [];
    let noNewCounter = 0;
    const maxNoNewCycles = 5;

    while (true) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await sleep(1500 + Math.random() * 500);

      const newTweets = await scrapeTweets(page);
      const trulyNew = newTweets.filter((t) => !seenIds.has(t.tweetId));

      if (trulyNew.length > 0) {
        trulyNew.forEach((t) => seenIds.add(t.tweetId));
        allTweets.push(...trulyNew);
        logWithJobs(
          `📥 +${trulyNew.length} new tweets (total ${seenIds.size})`,
          null,
          jobId,
          "speed",
        );
        noNewCounter = 0;
      } else {
        noNewCounter++;
        logWithJobs(
          `🛑 No new tweets this round (${noNewCounter}/${maxNoNewCycles})`,
          null,
          jobId,
          "speed",
        );
        if (noNewCounter >= maxNoNewCycles) {
          break;
        }
      }

      if (jobsCollection && jobId) {
        await jobsCollection.updateOne(
          { job_id: jobId },
          {
            $set: {
              tweets_count: seenIds.size,
              last_updated_at: new Date(),
            },
          },
        );
      }
    }

    logWithJobs(
      `✅ Finished scroll, total tweets: ${allTweets.length}`,
      null,
      jobId,
      "speed",
    );

    return allTweets;
  });
}
