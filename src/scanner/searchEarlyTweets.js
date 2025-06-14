// src/scanner/searchEarlyTweets.js

import { usePageWithQueue } from "../utils/puppeteerPoolManager.js";
import { scrapeTweets } from "../utils/scraper.js";
import {
  buildSearchUrl,
  logWithJobs,
  gotoSafe,
  sleep,
} from "../utils/utils.js";
import { pickCookieFile } from "../utils/cookieManager.js";

async function scrollToBottom(page, jobId, jobsCollection) {
  let seenIds = new Set();
  let allTweets = [];
  let noNewCounter = 0;
  const maxNoNewCycles = 3;

  while (true) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

    const waitMs = 1500 + Math.random() * 500;
    await sleep(waitMs);

    const newTweets = await scrapeTweets(page);

    const trulyNew = newTweets.filter((t) => !seenIds.has(t.tweetId));
    trulyNew.forEach((t) => seenIds.add(t.tweetId));

    allTweets = [...allTweets, ...trulyNew];

    logWithJobs(
      `🔄 Scroll cycle: found ${newTweets.length}, new ${trulyNew.length}, total unique ${seenIds.size}`,
      null,
      jobId,
      "early",
    );

    await jobsCollection.updateOne(
      { job_id: jobId },
      { $set: { tweets_count: seenIds.size } },
    );

    const atBottom = await page.evaluate(() => {
      const scrollTop = window.scrollY;
      const scrollHeight = document.body.scrollHeight;
      const clientHeight = window.innerHeight;
      return scrollTop + clientHeight >= scrollHeight - 50;
    });

    if (atBottom && trulyNew.length === 0) {
      noNewCounter++;
      logWithJobs(
        `⏳ Bottom hit + no new tweets, counter ${noNewCounter}/${maxNoNewCycles}`,
        null,
        jobId,
        "early",
      );
      if (noNewCounter >= maxNoNewCycles) {
        logWithJobs(
          `✅ Confirmed multiple times → stop scrolling.`,
          null,
          jobId,
          "early",
        );
        break;
      }
    } else {
      noNewCounter = 0;
    }
  }

  return Array.from(allTweets);
}

export async function searchEarlyTweets(options, jobId = null, jobsCollection) {
  const cookiesPath = await pickCookieFile();
  options.cookiesPath = cookiesPath;

  return await usePageWithQueue(jobId, async (page) => {
    const searchUrl = buildSearchUrl(options);
    logWithJobs(`🔍 searchEarlyTweets: ${searchUrl}`, null, jobId, "early");

    await gotoSafe(page, searchUrl, 30000, 2, jobId);

    const pageTitle = await page.title();
    const bodyText = await page.evaluate(() => document.body.innerText);
    if (
      pageTitle.includes("Access Denied") ||
      bodyText.includes("captcha") ||
      bodyText.includes("verify")
    ) {
      throw new Error("Blocked or CAPTCHA triggered.");
    }

    await scrollToBottom(page, jobId, jobsCollection);

    const allTweets = await scrapeTweets(page);
    const lastFive = allTweets.slice(-5);

    logWithJobs(
      `✅ Total scraped: ${allTweets.length}, returning last 5`,
      null,
      jobId,
      "early",
    );

    return lastFive;
  });
}
