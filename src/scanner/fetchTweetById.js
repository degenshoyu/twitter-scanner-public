import fs from "fs/promises";
import path from "path";
import dotenv from "dotenv";
import { logWithTimestamp } from "../utils/utils.js";
import { getPage } from "../utils/puppeteerPoolManager.js";
import { MongoClient } from "mongodb";

dotenv.config();

const DUMP_HTML = process.env.DUMP_HTML === "true";

const parseCount = (text) => {
  if (!text) return 0;
  if (text.includes("K"))
    return Math.round(parseFloat(text.replace("K", "")) * 1000);
  if (text.includes("M"))
    return Math.round(parseFloat(text.replace("M", "")) * 1000000);
  return parseInt(text.replace(/,/g, ""), 10);
};

async function gentleScroll(page, job_id = "manual") {
  const log = (msg) => logWithTimestamp(msg, job_id, "tweet");
  try {
    await page.evaluate(() => {
      window.scrollBy(0, window.innerHeight * 0.8);
    });
  } catch (err) {
    log(`⚠️ gentleScroll error: ${err.message}`);
  }
  await new Promise((resolve) =>
    setTimeout(resolve, 3000 + Math.random() * 1500),
  );
}

async function extractTweetData(page) {
  return await page.evaluate(() => {
    const debug = [];
    const tweetTextBlocks = Array.from(
      document.querySelectorAll('div[data-testid="tweetText"]'),
    );
    debug.push(`Found ${tweetTextBlocks.length} tweetText blocks`);

    let text = null;
    let author_screen_name = null;
    let timestamp = null;
    let stats = {};
    let methodUsed = null;
    let isVerified = !!document.querySelector('[data-testid="icon-verified"]');

    const mainBlock = tweetTextBlocks.find((div) =>
      div.className.includes("r-1inkyih"),
    );

    if (mainBlock) {
      const spans = mainBlock.querySelectorAll("span");
      debug.push(`Found mainBlock with ${spans.length} spans`);
      const rawText = Array.from(spans)
        .map((s) => s.textContent.trim())
        .filter((t) => t.length > 0);

      const deduped = [];
      for (let i = 0; i < rawText.length; i++) {
        if (i === 0 || rawText[i] !== rawText[i - 1]) {
          deduped.push(rawText[i]);
        }
      }

      text = deduped.join(" ").replace(/\s+/g, " ").trim();

      methodUsed = "Method 1: mainBlock with r-1inkyih";
    } else {
      debug.push("No mainBlock with r-1inkyih found");
    }

    const article = mainBlock.closest("article");
    if (article) {
      const authorLink = Array.from(
        article.querySelectorAll('a[href^="/"]'),
      ).find((a) => {
        const href = a.getAttribute("href");
        return (
          /^\/[A-Za-z0-9_]+$/.test(href) && a.querySelector('div[dir="ltr"]')
        );
      });
      if (authorLink) {
        const match = authorLink.getAttribute("href").match(/^\/([^\/]+)/);
        if (match) {
          author_screen_name = match[1];
          debug.push(
            `Author resolved via <a> + <div dir="ltr">: @${author_screen_name}`,
          );
        }
      }

      const timeEl = article.querySelector("time");
      timestamp = timeEl?.getAttribute("datetime");
      if (!timestamp) debug.push("time element not found");

      const statBlock = article.querySelector('div[role="group"][aria-label]');
      if (statBlock) {
        const label = statBlock.getAttribute("aria-label") || "";
        debug.push(`Parsing stat label: "${label}"`);

        const repliesMatch = label.match(/([\d.,]+)\s+repl(?:y|ies)/i);
        const retweetsMatch = label.match(/([\d.,]+)\s+repost(?:s)?/i);
        const likesMatch = label.match(/([\d.,]+)\s+like(?:s)?/i);
        const viewsMatch = label.match(/([\d.,]+)\s+view(?:s)?/i);

        if (repliesMatch) stats.replies = repliesMatch[1];
        if (retweetsMatch) stats.retweets = retweetsMatch[1];
        if (likesMatch) stats.likes = likesMatch[1];
        if (viewsMatch) stats.views = viewsMatch[1];
      }
    } else {
      debug.push("No article element found for mainBlock");
    }

    if (!text) {
      const titleText = document.title;
      const match = titleText.match(/: "(.*?)" \//);
      if (match) {
        text = match[1];
        methodUsed = "Method 2: fallback to document.title";
        debug.push("Fallback to document.title used");
      } else {
        debug.push("No text found in document.title either");
      }
    }

    return {
      text,
      author_screen_name,
      timestamp,
      stats,
      isVerified,
      methodUsed,
      debug,
    };
  });
}

export async function fetchTweetById(
  page,
  tweet_id,
  tweeter,
  job_id = "manual",
) {
  const log = (message) => logWithTimestamp(message, job_id, "tweet");
  const tweetUrl = `https://x.com/i/web/status/${tweet_id}`;

  try {
    log(`👀 Opening tweet page: ${tweetUrl}`);
    await page.goto(tweetUrl, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await page.waitForSelector("time", { timeout: 20000 });

    let result = await extractTweetData(page);

    let maxRetries = 2;
    let retryCount = 0;

    while (
      (!result.text || !result.author_screen_name || !result.timestamp) &&
      retryCount < maxRetries
    ) {
      log(
        `🔁 Missing fields, scrolling then retrying... (attempt ${retryCount + 1})`,
      );
      await gentleScroll(page, job_id);
      await new Promise((r) => setTimeout(r, 1000));
      result = await extractTweetData(page);

      if (result.debug) {
        for (const line of result.debug) {
          log(`[🧩 Eval] ${line}`);
        }
      }

      retryCount++;
    }

    if (retryCount === 0 && result.debug) {
      for (const line of result.debug) {
        log(`[🧩 Eval] ${line}`);
      }
    }

    if (result.author_screen_name) {
      log(`👤 Resolved main author: @${result.author_screen_name}`);
    } else {
      log(`⚠️ Could not resolve author screen name`);
    }

    if (!result.text) {
      throw new Error("Tweet content not found");
    }

    if (DUMP_HTML) {
      const html = await page.content();
      const dumpPath = path.resolve(
        "data/tweet_dumps",
        `tweet_${tweet_id}.html`,
      );
      await fs.writeFile(dumpPath, html);
      log(`💾 HTML dumped to ${dumpPath}`);
    }

    log(`✅ Tweet content: ${result.text.slice(0, 100)}...`);
    log(`📅 Created at: ${result.timestamp}`);
    log(`👤 Author: @${result.author_screen_name}`);
    log(`💬 Replies: ${result.stats.replies}`);
    log(`🔁 Retweets: ${result.stats.retweets}`);
    log(`❤️ Likes: ${result.stats.likes}`);
    log(`👀 Views: ${result.stats.views}`);
    log(
      `✅ Tweet extracted (${result.methodUsed}): ${result.text.slice(0, 50)}...`,
    );

    return {
      tweetId: tweet_id,
      screen_name: result.author_screen_name,
      tweeter: result.author_screen_name,
      text: result.text,
      datetime: result.timestamp,
      isVerified: result.isVerified,
      statusLink: `https://x.com/${result.author_screen_name}/status/${tweet_id}`,
      history: [
        {
          scanned_at: new Date(),
          job_id,
          views: parseCount(result.stats.views),
          likes: parseCount(result.stats.likes),
          replies: parseCount(result.stats.replies),
          retweets: parseCount(result.stats.retweets),
        },
      ],
    };
  } catch (err) {
    log(`❌ Failed to fetch tweet ${tweet_id}: ${err.message}`);
    return null;
  } finally {
    await page.close();
  }
}
