// utils/logger.js
import { MongoClient } from "mongodb";

const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017";
const DB_NAME = "twscanner";

let client;
let logsCollection;

export async function initLogger() {
  try {
    client = new MongoClient(MONGO_URI);
    await client.connect();
    const db = client.db(DB_NAME);
    logsCollection = db.collection("logs");
    console.log("✅ MongoDB log system initialized");
  } catch (err) {
    console.error("❌ Failed to connect to MongoDB for logging:", err.message);
  }
}

export async function logToMongo({
  job_id,
  message,
  level = "info",
  module = "general",
}) {
  if (!logsCollection || process.env.ENABLE_MONGO_LOG !== "true") return;

  try {
    await logsCollection.insertOne({
      timestamp: new Date(),
      job_id,
      module,
      level,
      message,
    });
  } catch (err) {
    console.error("❌ Failed to write log to Mongo:", err.message);
  }
}

export function getLogsCollection() {
  return logsCollection;
}
