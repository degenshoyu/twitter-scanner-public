// src/telegram/watchStorage.js
import { MongoClient } from "mongodb";
import dotenv from "dotenv";

dotenv.config();

const uri = process.env.MONGO_URI;
const env = process.env.NODE_ENV || "production";
const client = new MongoClient(uri);
const db = client.db("twitterScanner");
const collection = db.collection("watchers");

await client.connect();

// Add watch targets (up to 3 usernames per user)
export async function addWatchTargets(telegramId, usernames) {
  const MAX_WATCH_PER_USER = process.env.MAX_WATCH_PER_USER || 3;
  const limited = usernames
    .slice(0, MAX_WATCH_PER_USER)
    .map((u) => u.toLowerCase());
  await collection.updateOne(
    { telegram_id: telegramId, env },
    { $addToSet: { watch: { $each: limited } } },
    { upsert: true },
  );
}

// Remove a specific watch target for a user
export async function removeWatchTarget(telegramId, username) {
  return await collection.updateOne(
    { telegram_id: telegramId, env },
    { $pull: { watch: username.toLowerCase() } },
  );
}

// Get the watch list for a specific user
export async function getWatchList(telegramId) {
  const doc = await collection.findOne({ telegram_id: telegramId, env });
  return doc?.watch || [];
}

// Get all watched usernames from all users, merged and deduplicated
export async function getAllWatchedUsernames() {
  const allDocs = await collection.find({ env }).toArray();
  const merged = new Set();
  for (const doc of allDocs) {
    for (const u of doc.watch || []) merged.add(u);
  }
  return [...merged];
}

// Group all usernames into batches of up to 5 per group
export async function getGroupedWatchTargets() {
  const all = await getAllWatchedUsernames();
  const groups = [];
  for (let i = 0; i < all.length; i += 5) {
    groups.push(all.slice(i, i + 5));
  }
  return groups;
}

// Get last seen tweet ID for a specific username per user
export async function getLastSeenTweet(telegramId, username) {
  const doc = await collection.findOne({ telegram_id: telegramId, env });
  return doc?.last_seen?.[username.toLowerCase()] || null;
}

// Update the last seen tweet ID for a specific username per user
export async function updateLastSeenTweet(telegramId, username, tweetId) {
  const key = `last_seen.${username.toLowerCase()}`;
  await collection.updateOne(
    { telegram_id: telegramId, env },
    { $set: { [key]: tweetId } },
    { upsert: true },
  );
}

// Return a list of Telegram user IDs who are watching this Twitter username
export async function getWatchersOfUsername(username) {
  const docs = await collection
    .find({ watch: username.toLowerCase(), env })
    .toArray();
  return docs.map((doc) => doc.telegram_id);
}
