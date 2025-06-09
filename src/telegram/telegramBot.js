// src/telegram/telegramBot.js
import TelegramBot from "node-telegram-bot-api";
import dotenv from "dotenv";
import {
  addWatchTargets,
  removeWatchTarget,
  getWatchList,
  getGroupedWatchTargets,
  getAllWatchedUsernames,
} from "./watchStorage.js";

dotenv.config();

function logBot(message) {
  const timestamp = new Date().toISOString();
  console.log(`[TelegramBot][${timestamp}] ${message}`);
}

const bot = new TelegramBot(process.env.TELEGRAM_BOT_TOKEN, {
  polling: true,
  request: {
    agent: false,
  },
});

logBot("🤖 Telegram Bot started and polling...");

bot.on("polling_error", (err) => {
  logBot(`❌ Polling error: ${err.message}`);
});

bot.onText(/\/start/, (msg) => {
  bot.sendMessage(
    msg.chat.id,
    "👋 Welcome to Twitter Live Watcher Bot!\nUse /watch, /unwatch, /status to manage your watchlist.",
  );
});

bot.onText(/\/watch (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const newUsernames = match[1]
    .split(/\s+/)
    .map((u) => u.replace(/^@/, "").trim().toLowerCase());

  const existingList = await getWatchList(chatId);
  const mergedSet = new Set([...existingList, ...newUsernames]);
  if (mergedSet.size > 5) {
    bot.sendMessage(
      chatId,
      `⚠️ You can only watch up to 5 accounts.\nYou are currently watching ${existingList.length}, and tried to add ${newUsernames.length} more.`,
    );
    return;
  }

  const limited = newUsernames.slice(0, 5);
  logBot(`📌 /watch from ${chatId}: ${limited.join(", ")}`);

  await addWatchTargets(chatId, limited);
  const allUsernames = await getAllWatchedUsernames();
  const groups = await getGroupedWatchTargets(allUsernames);
  logBot(`📡 Current watch groups: ${JSON.stringify(groups)}`);
  bot.sendMessage(
    chatId,
    `✅ Watching: ${limited.map((u) => "@" + u).join(", ")}`,
  );
});

bot.onText(/\/unwatch (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const username = match[1].replace(/^@/, "").trim().toLowerCase();

  logBot(`📌 /unwatch from ${chatId}: @${username}`);

  await removeWatchTarget(chatId, username);
  const allUsernames = await getAllWatchedUsernames();
  const groups = await getGroupedWatchTargets(allUsernames);
  logBot(`📡 Current watch groups: ${JSON.stringify(groups)}`);
  bot.sendMessage(chatId, `🚫 Removed @${username} from your watchlist.`);
});

bot.onText(/\/status/, async (msg) => {
  const chatId = msg.chat.id;
  const list = await getWatchList(chatId);

  logBot(`📌 /status requested by ${chatId}`);
  if (!list.length) {
    bot.sendMessage(chatId, "🔕 You are not watching anyone.");
  } else {
    const msgText = `📡 Currently watching:\n${list.map((u) => "@" + u).join("\n")}`;
    bot.sendMessage(chatId, msgText);
  }
});

export { bot };
