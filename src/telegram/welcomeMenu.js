// src/telegram/welcomeMenu.js
import {
  getWatchList,
  addWatchTargets,
  removeWatchTarget,
} from "./watchStorage.js";
import { logWithTimestamp } from "../utils/utils.js";
import dotenv from "dotenv";

dotenv.config();

export function setupWelcomeMenu(bot) {
  logWithTimestamp("✅ setupWelcomeMenu registered /start");

  bot.onText(/^\/start$/, async (msg) => {
    const chatId = msg.chat.id;
    logWithTimestamp(`👋 /start from ${chatId}`);

    await bot.sendMessage(
      chatId,
      `👋 Welcome to *X Watcher* — your real-time Twitter alert bot.`,
      {
        parse_mode: "Markdown",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "➕ Add a Twitter user",
                callback_data: "add_user_prompt",
              },
            ],
            [
              {
                text: "📋 View watch list",
                callback_data: "view_watchlist",
              },
            ],
          ],
        },
      },
    );
  });

  bot.onText(/^\/menu$/, (msg) => {
    logWithTimestamp(`📋 /menu from ${msg.chat.id}`);
    bot.emit("text", { ...msg, text: "/start" });
  });

  bot.on("callback_query", async (query) => {
    const chatId = query.message.chat.id;
    const data = query.data;
    logWithTimestamp(`🔘 Callback query from ${chatId}: ${data}`);

    if (data === "view_watchlist") {
      const usernames = await getWatchList(chatId);
      logWithTimestamp(
        `👁️ ${chatId} viewing watchlist: ${usernames.join(", ")}`,
      );

      if (!usernames.length) {
        await bot.sendMessage(
          chatId,
          "📋 You are not watching any Twitter accounts yet.",
        );
      } else {
        const keyboard = usernames.map((u) => [
          {
            text: `@${u} 🗑️`,
            callback_data: `unwatch:${u}`,
          },
        ]);

        await bot.sendMessage(chatId, "📋 Your current watch list:", {
          reply_markup: {
            inline_keyboard: keyboard,
          },
        });
      }
    }

    if (data === "add_user_prompt") {
      logWithTimestamp(`➕ ${chatId} prompted to add user`);
      const prompt = await bot.sendMessage(
        chatId,
        "➕ Please type the Twitter username you want to watch (e.g. @elonmusk):",
        {
          reply_markup: { force_reply: true },
        },
      );

      const MAX_WATCH_PER_USER = parseInt(
        process.env.MAX_WATCH_PER_USER || "3",
        10,
      );

      const handler = async (reply) => {
        if (
          reply.reply_to_message &&
          reply.reply_to_message.message_id === prompt.message_id
        ) {
          const username = reply.text.replace(/^@/, "").trim().toLowerCase();
          const list = await getWatchList(chatId);

          logWithTimestamp(`📝 ${chatId} wants to add @${username}`);

          if (list.includes(username)) {
            await bot.sendMessage(
              chatId,
              `⚠️ You're already watching @${username}`,
            );
          } else if (list.length >= MAX_WATCH_PER_USER) {
            await bot.sendMessage(
              chatId,
              `⚠️ You can only watch up to ${MAX_WATCH_PER_USER} accounts.`,
            );
          } else {
            await addWatchTargets(chatId, [username]);
            await bot.sendMessage(chatId, `✅ Now watching @${username}`);
            logWithTimestamp(`✅ ${chatId} added @${username}`);
          }

          bot.removeListener("message", handler);
        }
      };

      bot.on("message", handler);
    }

    if (data?.startsWith("unwatch:")) {
      const [, username] = data.split(":");
      logWithTimestamp(`🗑️ ${chatId} removing @${username}`);

      await removeWatchTarget(chatId, username);
      await bot.answerCallbackQuery(query.id, {
        text: `🗑️ Unwatched @${username}`,
        show_alert: false,
      });

      const updated = await getWatchList(chatId);
      if (!updated.length) {
        await bot.sendMessage(chatId, "🔕 You are not watching anyone.");
      } else {
        const keyboard = updated.map((u) => [
          {
            text: `@${u} 🗑️`,
            callback_data: `unwatch:${u}`,
          },
        ]);
        await bot.sendMessage(chatId, "📋 Updated watch list:", {
          reply_markup: {
            inline_keyboard: keyboard,
          },
        });
      }
    }
  });
}
