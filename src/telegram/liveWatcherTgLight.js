// src/telegram/liveWatcherTgLight.js

import pLimit from "p-limit";
import { MongoClient } from "mongodb";
import { getPage } from "../utils/puppeteerPoolManager.js";
import { scrapeTweets } from "../utils/scraper.js";
import { preparePageForScraping } from "../utils/scrapePreCheck.js";
import {
  buildSearchUrl,
  logWithTimestamp,
  sleep,
  gotoSafe,
} from "../utils/utils.js";
import { pickCookieFile } from "../utils/cookieManager.js";
import {
  getGroupedWatchTargets,
  getWatchersOfUsername,
  getLastSeenTweet,
  updateLastSeenTweet,
} from "../telegram/watchStorage.js";
import { bot } from "../telegram/commands.js";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime.js";
dayjs.extend(relativeTime);
import dotenv from "dotenv";
dotenv.config();

const limit = pLimit(Number(process.env.LIVEWATCHER_CONCURRENCY || 4));

const mongoClient = new MongoClient(process.env.MONGO_URI);
await mongoClient.connect();
const tweetsCollection = mongoClient.db().collection("tweets");

const REFRESH_INTERVAL_MS = 30_000;
const ROTATE_INTERVAL_MS = 30 * 60 * 1000;

function formatDate(isoString) {
  const date = dayjs(isoString);
  const rel = dayjs().to(date);
  return `${date.format("MMM DD, YYYY @ hh:mm A")} (${rel})`;
}

function escapeMarkdown(text) {
  if (typeof text !== "string") text = String(text);
  return text
    .replace(/[_*[\]()~`>#+=|{}.!\\]/g, "\\$&")
    .replace(/-/g, "\\-")
    .replace(/(?<!\\)\(/g, "\\(")
    .replace(/(?<!\\)\)/g, "\\)");
}

async function safeReload(page, currentUsernames) {
  try {
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
    logWithTimestamp(`[liveWatcherTgLight] 🔄 Page reloaded successfully.`);
  } catch (err) {
    logWithTimestamp(
      `[liveWatcherTgLight] ❌ Reload error stack: ${err.stack}`,
    );
    logWithTimestamp(
      `[liveWatcherTgLight] ⛔ page.isClosed = ${page?.isClosed?.()}`,
    );
    if (
      err.message.includes("detached") ||
      err.message.includes("Target closed")
    ) {
      logWithTimestamp(
        `[liveWatcherTgLight] ⚠️ Page reload failed: frame detached or target closed. Triggering early exit.`,
      );
      throw new Error("Page no longer usable, trigger outer loop restart");
    } else {
      logWithTimestamp(
        `[liveWatcherTgLight] ❌ Page reload error: ${err.message}`,
      );
    }
  }
}

async function sendTweetToChat(tweet, chatId) {
  const dateStr = formatDate(tweet.datetime);
  const username = tweet.tweeter;
  const handleMatch = tweet.statusLink.match(/twitter\.com\/([^/]+)/);
  const handle = handleMatch ? handleMatch[1] : username;

  const content = tweet.textContent.slice(0, 300).replace(/\n/g, " ");
  const cleanContent = content.replace(/Load video/g, "").trim();

  const message = `
👤 *${escapeMarkdown(username)}* [@${escapeMarkdown(handle)}](https://twitter.com/${escapeMarkdown(handle)})
🕒 _${escapeMarkdown(dateStr)}_

📝 ${escapeMarkdown(cleanContent)}

💬 ${tweet.replies}    🔁 ${tweet.retweets}    ❤️ ${tweet.likes}    👁 ${tweet.views}

[🔗 View Tweet](${escapeMarkdown(tweet.statusLink)})
`;

  await bot.sendMessage(chatId, message, {
    parse_mode: "MarkdownV2",
    disable_web_page_preview: false, // true if you want it cleaner
  });

  await updateLastSeenTweet(chatId, tweet.tweeter, tweet.tweetId);
  logWithTimestamp(
    `[liveWatcherTgLight] 📩 Sent tweet ${tweet.tweetId} to chat ${chatId}`,
  );
}

async function saveTweetToMongo(tweet, seenSet) {
  if (seenSet.has(tweet.tweetId)) return;
  try {
    const exists = await tweetsCollection.findOne({
      tweet_id: tweet.tweetId,
    });
    if (!exists) {
      await tweetsCollection.insertOne({
        tweet_id: tweet.tweetId,
        datetime: tweet.datetime,
        text: tweet.textContent,
        likes: tweet.likes,
        retweets: tweet.retweets,
        replies: tweet.replies,
        views: tweet.views,
        link: tweet.statusLink,
        tweeter: tweet.tweeter,
        collected_at: new Date(),
        source: "liveWatcherTgLight",
      });
      seenSet.add(tweet.tweetId);
      logWithTimestamp(
        `[liveWatcherTgLight] 💾 Saved tweet ${tweet.tweetId} to MongoDB.`,
      );
    }
  } catch (err) {
    logWithTimestamp(
      `[liveWatcherTgLight] ❌ MongoDB insert error: ${err.stack}`,
    );
  }
}

const GROUP_LOCK = new Set();

async function workerLoop(workerId) {
  logWithTimestamp(`[liveWatcherTgLight] 🧵 Worker ${workerId} started`);
  let lastGroupIndex = -1;
  let lastNoGroupLog = 0;

  while (true) {
    try {
      const groups = await getGroupedWatchTargets();

      if (!groups.length) {
        const now = Date.now();
        if (now - lastNoGroupLog > 60000) {
          logWithTimestamp(`[Worker ${workerId}] ⚠️ No watch groups.`);
          lastNoGroupLog = now;
        }
        await sleep(30000);
        continue;
      }

      const total = groups.length;
      for (let i = 0; i < total; i++) {
        lastGroupIndex = (lastGroupIndex + 1) % total;
        const group = groups[lastGroupIndex];
        const groupKey = group.join(",");

        if (!GROUP_LOCK.has(groupKey)) {
          GROUP_LOCK.add(groupKey);
          try {
            logWithTimestamp(
              `[Worker ${workerId}] 🎯 Watching group: ${groupKey}`,
            );
            await runLightWatcher(group, workerId);
          } finally {
            GROUP_LOCK.delete(groupKey);
          }
          break;
        }
      }
    } catch (err) {
      logWithTimestamp(`[Worker ${workerId}] ❌ Error: ${err.stack}`);
    }

    await sleep(1000);
  }
}

export async function startWatcherLoop() {
  const concurrency = Number(process.env.LIVEWATCHER_CONCURRENCY || 4);
  const limit = pLimit(concurrency);

  for (let i = 0; i < concurrency; i++) {
    limit(() => workerLoop(i));
  }
}

export async function runLightWatcher(group, workerId = "X") {
  const usernames = group || [];
  const prefix = `[Worker ${workerId} | ${usernames.join(",")}]`;
  if (!usernames.length) {
    logWithTimestamp(`[liveWatcherTgLight] ⚠️ Empty group, skipping.`);
    return;
  }

  logWithTimestamp(`🪶 [group ${usernames.join(", ")}] Starting watcher...`);

  let chatMap = {};
  for (const username of usernames) {
    const watchers = await getWatchersOfUsername(username);
    chatMap[username.toLowerCase()] = watchers;
  }

  const cookiesPath = await pickCookieFile();
  const searchUrl = buildSearchUrl({
    screen_name: usernames,
    useLive: true,
  });
  logWithTimestamp(`[liveWatcherTgLight] 🌐 Search URL: ${searchUrl}`);

  let pageInstance;
  const seenSet = new Set();

  try {
    pageInstance = await getPage({ cookiesPath });
    const { page, release } = pageInstance;

    if (!page.__interceptionSet) {
      await page.setRequestInterception(true);
      page.on("request", (req) => {
        const blocked = ["image", "stylesheet", "font"];
        if (blocked.includes(req.resourceType())) req.abort();
        else req.continue();
      });
      page.__interceptionSet = true;
    }

    await gotoSafe(page, searchUrl, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });

    await sleep(3000);

    await preparePageForScraping(page, usernames[0], "liveWatcherTgLight");

    let counter = 0;

    while (counter * REFRESH_INTERVAL_MS < ROTATE_INTERVAL_MS) {
      logWithTimestamp(
        `${prefix} 🔂 Loop iteration ${counter}, group: [${usernames.join(", ")}]`,
      );

      try {
        await preparePageForScraping(page, usernames[0], "liveWatcherTgLight");
      } catch (checkErr) {
        logWithTimestamp(
          `[liveWatcherTgLight] ❌ CAPTCHA or access issue detected: ${checkErr.message}`,
        );
        break;
      }

      const tweets = await scrapeTweets(page);
      logWithTimestamp(`${prefix} 🐦 Scraped ${tweets.length} tweets.`);

      for (const tweet of tweets) {
        const tweeterKey = tweet.tweeter.toLowerCase();
        const chatIds = chatMap[tweeterKey] || [];
        for (const chatId of chatIds) {
          const lastSeen = await getLastSeenTweet(chatId, tweet.tweeter);
          if (!lastSeen || tweet.tweetId > lastSeen) {
            await sendTweetToChat(tweet, chatId);
            await saveTweetToMongo(tweet, seenSet);
          }
        }
      }

      if (counter % 2 === 0) {
        const latestGroups = await getGroupedWatchTargets();
        const activeKeys = new Set(latestGroups.map((g) => g.join(",")));
        const currentKey = usernames.join(",");

        if (!activeKeys.has(currentKey)) {
          logWithTimestamp(
            `${prefix} 🚫 Group [${currentKey}] no longer active, exiting.`,
          );
          break;
        }
      }

      counter++;
      logWithTimestamp(`${prefix} 🔁 Refreshing page...`);
      await sleep(REFRESH_INTERVAL_MS);
      await safeReload(page, usernames);
      await sleep(5000);
    }

    await release();
  } catch (err) {
    logWithTimestamp(`[liveWatcherTgLight] ❌ Error: ${err.stack}`);
    if (pageInstance?.release) await pageInstance.release();
  }
}
