import dotenv from "dotenv";
import { searchTwitter } from "../scanner/searchTweets.js";
import {
  getGroupedWatchTargets,
  getLastSeenTweet,
  updateLastSeenTweet,
  getWatchersOfUsername,
} from "./watchStorage.js";
import { bot } from "./telegramBot.js";
import { logWithTimestamp, sleep } from "../utils/utils.js";

dotenv.config();

const INTERVAL_MS = 30000;
const seenTweetIds = new Set();

function getTimeWindow(minutesAgo = 1) {
  const now = new Date();
  const since = new Date(now.getTime() - minutesAgo * 60 * 1000)
    .toISOString()
    .split("T")[0];
  const until = new Date(now.getTime() + 24 * 60 * 60 * 1000)
    .toISOString()
    .split("T")[0];
  return { start_date: since, end_date: until };
}

async function checkForNewTweets() {
  const { start_date, end_date } = getTimeWindow(1);
  const groups = await getGroupedWatchTargets();

  if (groups.length === 0) {
    logWithTimestamp("[liveWatcherTg] ⚠️ No groups to watch");
    return;
  }

  for (const group of groups) {
    const queryUsers = group.join(" OR ");
    logWithTimestamp(`[liveWatcherTg] 🔍 Searching for: ${queryUsers}`);

    try {
      const { tweets = [] } = await searchTwitter({
        screen_name: group,
        keyword: [],
        start_date,
        end_date,
        isLive: true,
        allowEmpty: true,
      });

      for (const tweet of tweets || []) {
        if (!seenTweetIds.has(tweet.tweetId)) {
          seenTweetIds.add(tweet.tweetId);

          logWithTimestamp(
            `[liveWatcherTg] 🆕 New tweet found: ${tweet.tweetId} by @${tweet.tweeter}`,
          );
          logWithTimestamp(
            `[liveWatcherTg] 📝 ${tweet.textContent?.slice(0, 80)}...`,
          );

          const screenName = tweet.tweeter;
          const tweetId = tweet.tweetId;
          const chatIds = await getWatchersOfUsername(screenName);

          logWithTimestamp(
            `[liveWatcherTg] 👥 Watchers of @${screenName}: ${chatIds.length}`,
          );

          for (const chatId of chatIds) {
            const lastSeen = await getLastSeenTweet(chatId, screenName);
            logWithTimestamp(
              `[liveWatcherTg] ⏱️ Chat ${chatId} lastSeen: ${lastSeen}`,
            );

            if (lastSeen === tweetId) {
              logWithTimestamp(
                `[liveWatcherTg] 🔁 Already notified chat ${chatId}, skipping`,
              );
              continue;
            }

            await updateLastSeenTweet(chatId, screenName, tweetId);

            const url = `https://x.com/${screenName}/status/${tweetId}`;
            const message = `📢 New tweet from @${screenName}\n${tweet.textContent}\n${url}`;

            try {
              await bot.sendMessage(chatId, message);
              logWithTimestamp(
                `[liveWatcherTg] 📩 Sent tweet ${tweetId} to chat ${chatId}`,
              );
            } catch (e) {
              logWithTimestamp(
                `[liveWatcherTg] ❌ Failed to send to ${chatId}: ${e.message}`,
              );
            }
          }
        }
      }
    } catch (err) {
      logWithTimestamp(
        `[liveWatcherTg] ❌ Error for ${queryUsers}: ${err.message}`,
      );
    }

    await sleep(2000);
  }
}

export function startLiveWatcher() {
  logWithTimestamp("📡 Starting liveWatcherTg...");
  setInterval(checkForNewTweets, INTERVAL_MS);
}
