// src/telegram/liveWatcherTgLight.js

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
import { bot } from "../telegram/telegramBot.js";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime.js";
dayjs.extend(relativeTime);
import dotenv from "dotenv";
dotenv.config();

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

async function sendTweetToChat(tweet, chatId) {
  const preview = tweet.textContent.slice(0, 100).replace(/\n/g, " ");
  logWithTimestamp(`[liveWatcherTgLight] 📝 ${preview}...`);

  const lastSeen = await getLastSeenTweet(chatId, tweet.tweeter);
  logWithTimestamp(
    `[liveWatcherTgLight] ⏱️ Chat ${chatId} lastSeen: ${lastSeen}`,
  );

  const formatted = `
  👤 *${escapeMarkdown(tweet.tweeter)}*
  🕒 _${escapeMarkdown(formatDate(tweet.datetime))}_
  📝 ${escapeMarkdown(escapeMarkdown(tweet.textContent))}
  💬 ${escapeMarkdown(tweet.replies)} 🔁 ${escapeMarkdown(tweet.retweets)} ❤️ ${escapeMarkdown(tweet.likes)} 👁 ${escapeMarkdown(tweet.views)}

  [🔗 View Tweet](${escapeMarkdown(tweet.statusLink)})
  `;
  await bot.sendMessage(chatId, formatted, { parse_mode: "MarkdownV2" });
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

export async function runLightWatcher() {
  logWithTimestamp("🪶 Starting liveWatcherTgLight...");
  const groups = await getGroupedWatchTargets();

  logWithTimestamp(
    `[liveWatcherTgLight] 👀 Initial watch targets: ${groups.map((g) => g.join(", ")).join(" | ")}`,
  );

  for (const group of groups) {
    const usernames = group || [];
    if (!usernames.length) {
      logWithTimestamp(`[liveWatcherTgLight] ⚠️ Empty group, skipping.`);
      continue;
    }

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

      let currentUsernames = [...usernames];

      while (counter * REFRESH_INTERVAL_MS < ROTATE_INTERVAL_MS) {
        logWithTimestamp(
          `[liveWatcherTgLight] 🔎 Current usernames: ${currentUsernames.join(", ")}`,
        );

        const latestGroups = await getGroupedWatchTargets();

        logWithTimestamp(
          `[liveWatcherTgLight] 📡 Fetched latest watch groups: ${latestGroups.map((g) => g.join(", ")).join(" | ")}`,
        );

        const latestUsernames = latestGroups.find(
          (g) =>
            Array.isArray(g) &&
            g.length &&
            g.every((u) => typeof u === "string"),
        );

        let searchUrlChanged = false;

        if (
          !latestUsernames ||
          latestUsernames.length !== currentUsernames.length ||
          latestUsernames.some((u, i) => u !== currentUsernames[i])
        ) {
          const newSearchUrl = buildSearchUrl({
            screen_name: latestUsernames,
            useLive: true,
          });
          logWithTimestamp(
            `[liveWatcherTgLight] 🔄 Usernames changed: [${currentUsernames.join(", ")}] → [${latestUsernames.join(", ")}]`,
          );
          logWithTimestamp(
            `[liveWatcherTgLight] 🌐 Navigating to new search URL: ${newSearchUrl}`,
          );

          currentUsernames = [...latestUsernames];
          logWithTimestamp(
            `[liveWatcherTgLight] 🔁 Group updated. Now watching: ${currentUsernames.join(", ")}`,
          );

          chatMap = {};
          for (const username of currentUsernames) {
            const watchers = await getWatchersOfUsername(username);
            chatMap[username.toLowerCase()] = watchers;
          }

          await gotoSafe(page, newSearchUrl, {
            waitUntil: "domcontentloaded",
            timeout: 30000,
          });
          searchUrlChanged = true;
        } else {
          logWithTimestamp(
            `[liveWatcherTgLight] ✅ No change in watch list, keeping current URL.`,
          );
        }

        try {
          await preparePageForScraping(
            page,
            currentUsernames[0],
            "liveWatcherTgLight",
          );
        } catch (checkErr) {
          logWithTimestamp(
            `[liveWatcherTgLight] ❌ CAPTCHA or access issue detected: ${checkErr.message}`,
          );
          break;
        }

        const tweets = await scrapeTweets(page);
        logWithTimestamp(
          `[liveWatcherTgLight] 🐦 Scraped ${tweets.length} tweets.`,
        );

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

        counter++;
        logWithTimestamp(`[liveWatcherTgLight] 🔁 Refreshing page...`);
        await sleep(REFRESH_INTERVAL_MS);
        await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
        logWithTimestamp(`[liveWatcherTgLight] 🔄 Page reloaded successfully.`);

        await sleep(3000);
      }

      await release();
    } catch (err) {
      logWithTimestamp(`[liveWatcherTgLight] ❌ Error: ${err.stack}`);
      if (pageInstance?.release) await pageInstance.release();
    }
  }
}

await runLightWatcher();
