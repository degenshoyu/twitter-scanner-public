import { usePage, usePageWithQueue } from "../utils/puppeteerPoolManager.js";
import { isTransientPuppeteerError } from "../utils/puppeteerErrorUtils.js";
import { promises as fs } from "fs";
import path from "path";
import {
  buildSearchUrl,
  logWithTimestamp,
  logWithJobs,
  sleep,
  gotoSafe,
} from "../utils/utils.js";
import { markCookieInvalid, pickCookieFile } from "../utils/cookieManager.js";

const outputDir = "./data";
await fs.mkdir(outputDir, { recursive: true });
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const outputPath = path.join(outputDir, `${timestamp}.json`);

async function gentleScroll(page) {
  try {
    await page.evaluate(() => window.scrollBy(0, window.innerHeight * 0.8));
  } catch (err) {
    logWithJobs(`⚠️ gentleScroll error: ${err.message}`, null, jobId, "search");
    throw err;
  }
  await new Promise((resolve) =>
    setTimeout(resolve, 3000 + Math.random() * 1500),
  );
  let atBottom = false;
  try {
    atBottom = await page.evaluate(() => {
      const scrollTop = window.scrollY;
      const scrollHeight = document.body.scrollHeight;
      const clientHeight = window.innerHeight;
      return scrollTop + clientHeight >= scrollHeight - 50;
    });
  } catch (err) {
    logWithJobs(
      `⚠️ evaluate atBottom failed: ${err.message}`,
      null,
      jobId,
      "search",
    );
    throw err;
  }
  return atBottom;
}

async function maybeSlightScrollUp(page, jobId) {
  const shouldScrollUp = Math.random() < 0.2;
  if (shouldScrollUp) {
    try {
      await page.evaluate(() => window.scrollBy(0, -window.innerHeight * 0.3));
    } catch (err) {
      logWithJobs(
        `⚠️ maybeSlightScrollUp error: ${err.message}`,
        null,
        jobId,
        "search",
      );
      throw err;
    }
    await new Promise((resolve) =>
      setTimeout(resolve, 1000 + Math.random() * 2000),
    );
    logWithJobs("🔄 Slight scroll up triggered.", null, jobId, "search");
  }
}

async function isEndOfResults(page, prevArticleCount) {
  let articleCount = 0;
  let loadingExists = false;

  try {
    articleCount = await page.evaluate(() => {
      return document.querySelectorAll("article").length;
    });
  } catch (err) {
    logWithJobs(
      `⚠️ isEndOfResults articleCount error: ${err.message}`,
      null,
      jobId,
      "search",
    );
    throw err;
  }

  try {
    loadingExists = await page.evaluate(() => {
      return !!document.querySelector(
        'div[role="progressbar"], div[aria-busy="true"]',
      );
    });
  } catch (err) {
    logWithJobs(
      `⚠️ isEndOfResults loadingExists error: ${err.message}`,
      null,
      jobId,
      "search",
    );
    throw err;
  }

  return articleCount <= prevArticleCount && !loadingExists;
}

const parseCount = (text) => {
  if (!text) return 0;
  if (text.includes("K"))
    return Math.round(parseFloat(text.replace("K", "")) * 1000);
  if (text.includes("M"))
    return Math.round(parseFloat(text.replace("M", "")) * 1000000);
  return parseInt(text.replace(/,/g, ""), 10);
};

async function scrapeTweets(page) {
  return await page.evaluate(() => {
    const parseCount = (text) => {
      if (!text) return 0;
      if (text.includes("K"))
        return Math.round(parseFloat(text.replace("K", "")) * 1000);
      if (text.includes("M"))
        return Math.round(parseFloat(text.replace("M", "")) * 1000000);
      return parseInt(text.replace(/,/g, ""), 10);
    };

    const findDeepestSpanText = (element) => {
      if (!element) return "0";
      const span =
        element.querySelector("span span span") ||
        element.querySelector("span span") ||
        element.querySelector("span");
      return span ? span.innerText.trim() : "0";
    };

    return Array.from(document.querySelectorAll("article"))
      .map((el, index) => {
        const timeEl = el.querySelector("time");

        if (!timeEl) {
          const outerHTML = el.outerHTML || "[[no outerHTML]]";
          return { __invalid: true, reason: "missing time", outerHTML };
        }

        const time = timeEl.getAttribute("datetime");
        const href = timeEl.parentElement?.getAttribute("href") || "";
        const tweetId = href.split("/").pop();
        if (!tweetId) return null;

        const tweeter = href.split("/")[1] || "";

        const possibleText =
          el.querySelector("div[lang]")?.innerText.trim() ||
          el.querySelector('div[dir="auto"]')?.innerText.trim() ||
          Array.from(el.querySelectorAll("span"))
            .map((s) => s.innerText.trim())
            .filter((t) => t && t.length > 4 && !t.match(/^\d+$/))
            .join(" ") ||
          "";

        const text = possibleText.slice(0, 500);

        const repliesButton = el.querySelector('button[data-testid="reply"]');
        const retweetsButton = el.querySelector(
          'button[data-testid="retweet"]',
        );
        const likesButton =
          el.querySelector('button[data-testid="like"]') ||
          el.querySelector('button[data-testid="unlike"]');
        const viewsLink = el.querySelector('a[aria-label*="views"]');

        const replies = parseCount(findDeepestSpanText(repliesButton));
        const retweets = parseCount(findDeepestSpanText(retweetsButton));
        const likes = parseCount(findDeepestSpanText(likesButton));
        const views = parseCount(findDeepestSpanText(viewsLink));

        return {
          statusLink: `https://x.com${href}`,
          tweetId: tweetId,
          replies: replies,
          retweets: retweets,
          views: views,
          tweeter: tweeter,
          retweeter: null,
          datetime: time,
          textContent: text,
          likes: likes,
          tweetNumber: index + 1,
        };
      })
      .filter((t) => t && !t.__invalid);
  });
}

export async function searchTwitter(
  options,
  tweetsCollection = null,
  jobsCollection = null,
  jobId = null,
) {
  const maxRetries = 3;
  let attempt = 0;
  let tweetIds = [];
  let tweets = [];

  const proxyServer = process.env.HTTP_PROXY || null;

  const usePool = process.env.USE_BROWSER_POOL === "true";

  while (attempt < maxRetries) {
    try {
      const cookiesPath = await pickCookieFile();
      options.cookiesPath = cookiesPath;

      try {
        tweets = await usePageWithQueue(jobId, async (page) => {
          return await searchTwitterCore({ ...options, page, jobId });
        });
      } finally {
      }

      logWithJobs(
        `💾 Saving ${tweets.length} tweets...`,
        null,
        jobId,
        "search",
      );
      const now = new Date();

      if (tweetsCollection && jobsCollection && jobId && tweets.length > 0) {
        tweetIds = [];

        for (const tweet of tweets) {
          const {
            tweetId,
            tweeter,
            textContent,
            datetime,
            statusLink,
            views,
            likes,
            replies,
            retweets,
          } = tweet;

          const updateResult = await tweetsCollection.updateOne(
            { tweetId },
            {
              $setOnInsert: {
                tweetId,
                tweeter,
                textContent,
                datetime,
                statusLink,
                initial_scanned_at: now,
              },
              $set: {
                last_scanned_at: now,
              },
              $push: {
                history: {
                  scanned_at: now,
                  job_id: jobId,
                  views,
                  likes,
                  replies,
                  retweets,
                },
              },
            },
            { upsert: true },
          );

          tweetIds.push(tweetId);
        }

        await jobsCollection.updateOne(
          { job_id: jobId },
          {
            $addToSet: {
              matched_tweets: { $each: tweetIds },
            },
            $set: {
              last_updated_at: new Date(),
              tweets_count: tweetIds.length,
            },
          },
        );
      }

      return {
        tweets,
        tweetIds: tweetIds,
      };
    } catch (err) {
      attempt++;

      if (options.cookiesPath) {
        markCookieInvalid(options.cookiesPath);
      }
      logWithJobs(
        `❌ Error on attempt ${attempt}/${maxRetries}: ${err.message}`,
        null,
        jobId,
        "search",
      );
      if (proxyServer) {
        logWithJobs(`🌐 Using proxy: ${proxyServer}`, null, jobId, "search");
      }
      if (attempt >= maxRetries || !isTransientPuppeteerError(err)) {
        throw new Error("Max retries reached. Giving up.");
      }
      logWithJobs(
        "🔄 Retrying with new browser instance...",
        null,
        jobId,
        "search",
      );
      await sleep(3000 + Math.random() * 2000);
    }
  }
  return {
    tweets: [],
    tweetIds: [],
  };
}

async function searchTwitterCore({
  screen_name,
  keyword,
  start_date,
  end_date,
  page,
  jobId,
}) {
  const options = { screen_name, keyword, start_date, end_date };

  try {
    if (page.isClosed()) {
      logWithJobs(
        "❌ searchTwitterCore aborted: page was already closed",
        null,
        jobId,
        "search",
      );
      throw new Error(
        "Puppeteer page is closed before running searchTwitterCore",
      );
    }

    const userQuery = Array.isArray(screen_name)
      ? `(${screen_name.map((u) => `from:${u}`).join(" OR ")})`
      : screen_name
        ? `from:${screen_name}`
        : "";

    const keywordsQuery = Array.isArray(keyword)
      ? `(${keyword.join(" OR ")})`
      : keyword || "";

    const q = [userQuery, keywordsQuery].filter(Boolean).join(" ");
    const searchUrlLive = buildSearchUrl({ ...options, useLive: true });
    const searchUrlPlain = buildSearchUrl({ ...options, useLive: false });

    const proxyServer = process.env.HTTP_PROXY || null;

    logWithJobs(
      `🔍 Searching (live): ${searchUrlLive} | Params: ${JSON.stringify({
        screen_name,
        keyword,
        start_date,
        end_date,
      })}`,
      null,
      jobId,
      "search",
    );

    await gotoSafe(page, searchUrlLive, 25000, 2, jobId);

    let tweets = [];
    try {
      tweets = await scrapeTweets(page);
    } catch (err) {
      logWithJobs(
        `❌ scrapeTweets failed: ${err.message}`,
        null,
        jobId,
        "search",
      );
      throw err;
    }

    if (tweets.length === 0) {
      logWithJobs(
        "🔁 Live mode found no tweets, retrying without &f=live...",
        null,
        jobId,
        "search",
      );
      logWithJobs(
        `🔍 Retrying with plain search: ${searchUrlPlain}`,
        null,
        jobId,
        "search",
      );
      await gotoSafe(page, searchUrlPlain, 60000, 2, jobId);
      try {
        tweets = await scrapeTweets(page);
      } catch (err) {
        logWithJobs(
          `❌ scrapeTweets (final pre-scroll) failed: ${err.message}`,
          null,
          jobId,
          "search",
        );
        throw err;
      }
    }

    if (tweets.length === 0) {
      let pageTitle = "";
      try {
        pageTitle = await page.title();
      } catch (err) {
        logWithJobs(
          `⚠️ page.title() failed: ${err.message}`,
          null,
          jobId,
          "search",
        );
      }

      let bodyText = "";
      try {
        bodyText = await page.evaluate(() => document.body.innerText);
      } catch (err) {
        logWithJobs(
          `⚠️ page.evaluate(body.innerText) failed: ${err.message}`,
          null,
          jobId,
          "search",
        );
      }

      if (
        pageTitle.includes("Login") ||
        pageTitle.includes("Access Denied") ||
        bodyText.includes("captcha") ||
        bodyText.includes("verify") ||
        bodyText.includes("help us keep your account safe")
      ) {
        throw new Error("Blocked, redirected, or empty fallback page.");
      }

      const emptyStateFound = await page
        .waitForSelector('[data-testid="emptyState"]', { timeout: 2000 })
        .then(() => true)
        .catch(() => false);

      if (emptyStateFound) {
        logWithJobs(
          `🛑 No tweets found for @${screen_name} between ${start_date} and ${end_date}.`,
          null,
          jobId,
          "search",
        );
        return [];
      }
    }

    const pageTitle = await page.title();
    const bodyText = await page.evaluate(() => document.body.innerText);

    if (
      pageTitle.includes("Access Denied") ||
      bodyText.includes("help us keep your account safe") ||
      bodyText.includes("captcha") ||
      bodyText.includes("verify")
    ) {
      throw new Error("Blocked, CAPTCHA triggered, or Access Denied");
    }

    try {
      await page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll("span"));
        btns.forEach((btn) => {
          if (
            btn.innerText.includes("Accept all cookies") ||
            btn.innerText.includes("Not now")
          ) {
            btn.click();
          }
        });
      });
    } catch (err) {
      logWithJobs("No popup to close.", null, jobId, "search");
    }

    const emptyStateFound = await page
      .waitForSelector('[data-testid="emptyState"]', { timeout: 2000 })
      .then(() => true)
      .catch(() => false);

    if (emptyStateFound) {
      logWithJobs(
        `🛑 No tweets found for @${screen_name} between ${start_date} and ${end_date}.`,
        null,
        jobId,
        "search",
      );
      return [];
    }

    try {
      tweets = await scrapeTweets(page);
    } catch (err) {
      logWithJobs(
        `❌ scrapeTweets (plain fallback) failed: ${err.message}`,
        null,
        jobId,
        "search",
      );
      throw err;
    }

    let rawHtml = "";
    try {
      rawHtml = await page.content();
    } catch (err) {
      logWithJobs(
        `❌ page.content failed: ${err.message}`,
        null,
        jobId,
        "search",
      );
      throw err;
    }

    try {
      await fs.writeFile(`./data/rawPage_${timestamp}.html`, rawHtml);
    } catch (e) {
      logWithJobs(
        `❗ Failed to write raw HTML: ${e.message}`,
        null,
        jobId,
        "search",
      );
    }

    const invalids = tweets.filter((t) => t.__invalid);
    if (invalids.length > 0) {
      try {
        const invalidPath = path.join(outputDir, `invalid_${timestamp}.json`);
        await fs.writeFile(invalidPath, JSON.stringify(invalids, null, 2));
        logWithJobs(
          `⚠️ Saved ${invalids.length} invalid tweets to ${invalidPath}`,
          null,
          jobId,
          "search",
        );
      } catch (e) {
        logWithJobs(
          `❗ Failed to write invalid tweets: ${e.message}`,
          null,
          jobId,
          "search",
        );
      }
    }

    logWithJobs(`📄 Initial tweets: ${tweets.length}`, null, jobId, "search");

    let scrollCount = 0;
    let noNewTweetsCounter = 0;
    let lastArticleCount = 0;
    const seenTweetIds = new Set(tweets.map((t) => t.tweetId));
    let noArticleGrowthCounter = 0;
    const maxNoGrowthScrolls = 12;

    while (true) {
      const atBottom = await gentleScroll(page);
      await maybeSlightScrollUp(page, jobId);

      const newTweets = await scrapeTweets(page);

      const trulyNewTweets = newTweets.filter(
        (t) => !seenTweetIds.has(t.tweetId),
      );

      if (atBottom && trulyNewTweets.length === 0) {
        logWithJobs(
          "🚀 Detected near bottom and no new tweets, ending early...",
          null,
          jobId,
          "search",
        );
        break;
      }

      for (const t of trulyNewTweets) {
        seenTweetIds.add(t.tweetId);
      }

      logWithJobs(
        `🔍 Raw tweets scraped this scroll: ${newTweets.length}`,
        null,
        jobId,
        "search",
      );
      logWithJobs(
        `✨ Truly new tweets found: ${trulyNewTweets.length}`,
        null,
        jobId,
        "search",
      );
      if (trulyNewTweets.length > 0) {
        logWithJobs(
          `✨ New tweet_ids: [${trulyNewTweets.map((t) => t.tweetId).join(", ")}]`,
          null,
          jobId,
          "search",
        );
      } else {
        logWithJobs(
          `🛑 No truly new tweets found this scroll.`,
          null,
          jobId,
          "search",
        );
      }

      tweets = tweets.concat(trulyNewTweets);

      try {
        await fs.writeFile(
          outputPath,
          JSON.stringify(
            Array.from(new Map(tweets.map((t) => [t.tweetId, t])).values()),
            null,
            2,
          ),
        );
      } catch (e) {
        logWithJobs(
          `❗ Failed to save scroll tweets: ${e.message}`,
          null,
          jobId,
          "search",
        );
      }

      logWithJobs(
        `💾 Saved ${tweets.length} total unique tweets.`,
        null,
        jobId,
        "search",
      );

      let currentArticleCount = 0;
      try {
        currentArticleCount = await page.evaluate(
          () => document.querySelectorAll("article").length,
        );
      } catch (err) {
        logWithJobs(
          `⚠️ scroll: currentArticleCount error: ${err.message}`,
          null,
          jobId,
          "search",
        );
        throw err;
      }

      if (currentArticleCount <= lastArticleCount) {
        noArticleGrowthCounter++;
      } else {
        noArticleGrowthCounter = 0;
      }

      lastArticleCount = currentArticleCount;

      if (
        noArticleGrowthCounter >= maxNoGrowthScrolls &&
        (await isEndOfResults(page, lastArticleCount))
      ) {
        logWithJobs(
          "✅ No article growth for multiple scrolls, ending...",
          null,
          jobId,
          "search",
        );
        break;
      }

      scrollCount++;
      if (scrollCount >= 200) {
        logWithJobs(
          "🚫 Max scrolls reached. Stopping scroll.",
          null,
          jobId,
          "search",
        );
        break;
      }
    }

    return tweets;
  } catch (err) {
    logWithJobs(
      `❌ searchTwitterCore failed: ${err.message}`,
      null,
      jobId,
      "search",
    );
    throw err;
  }
}
