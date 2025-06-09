// src/scanner/liveWatcher.js
import { searchTwitter as searchTweets } from "./searchTweets.js";
import { initPool } from "../utils/puppeteerPoolManager.js";
import { logWithTimestamp } from "../utils/utils.js";

await initPool();
logWithTimestamp("🛠️ Browser pool initialized for liveWatcher");

const WATCH_USERNAMES = ["ShoyuRamener"];
const POLL_INTERVAL = 10000;
const WINDOW_MINUTES = 1;

const seenTweetIds = new Set();

function getTimeWindow(minutesAgo = 1) {
  const now = new Date();
  const since = new Date(now.getTime() - minutesAgo * 60 * 1000)
    .toISOString()
    .split("T")[0];

  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000)
    .toISOString()
    .split("T")[0];

  return { since_date: since, until_date: tomorrow };
}

async function checkForNewTweets() {
  const { since_date, until_date } = getTimeWindow(WINDOW_MINUTES);

  try {
    const result = await searchTweets({
      screen_name: WATCH_USERNAMES,
      keyword: [],
      start_date: since_date,
      end_date: until_date,
    });

    for (const tweet of result.tweets || []) {
      if (!seenTweetIds.has(tweet.tweetId)) {
        seenTweetIds.add(tweet.tweetId);

        logWithTimestamp(`🔔 New tweet by @${tweet.tweeter}`);
        logWithTimestamp(`🧾 ${tweet.textContent}`);
        logWithTimestamp(`🔗 ${tweet.statusLink}`);
      }
    }
  } catch (err) {
    logWithTimestamp(`❌ Error in liveWatcher: ${err.message}`);
  }
}

function startLiveWatcher() {
  logWithTimestamp("📡 Starting live watcher...");
  setInterval(checkForNewTweets, POLL_INTERVAL);
}

startLiveWatcher();
