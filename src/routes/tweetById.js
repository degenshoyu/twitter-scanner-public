// src/routes/tweetById.js
import express from "express";
import { usePageWithQueue } from "../utils/puppeteerPoolManager.js";
import { fetchTweetById } from "../scanner/fetchTweetById.js";
import { v4 as uuidv4 } from "uuid";
import { logWithTimestamp, logWithJobs } from "../utils/utils.js";

export default function createTweetByIdRouter(db, jwtLimiter) {
  const router = express.Router();
  const jobsCollection = db.collection("jobs");
  const tweetsCollection = db.collection("tweets");

  /**
   * @swagger
   * /tweet/by-id:
   *   post:
   *     summary: Scan a single tweet by tweet ID
   *     tags: [Tweet]
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - tweet_id
   *             properties:
   *               tweet_id:
   *                 type: string
   *                 description: The tweet ID to scan
   *               tweeter:
   *                 type: string
   *                 description: Optional username of the tweet author
   *     responses:
   *       200:
   *         description: Job started successfully
   *       400:
   *         description: Missing tweet_id
   */
  router.post("/tweet/by-id", jwtLimiter, async (req, res) => {
    const { tweet_id, tweeter } = req.body;

    if (!tweet_id) {
      return res.status(400).json({ error: "Missing tweet_id" });
    }

    const tweet_job_id = `tweet_${Date.now()}_${uuidv4()}`;
    logWithTimestamp(
      `[${tweet_job_id}] 📩 Single tweet scan requested: ${tweet_id}`,
    );

    await jobsCollection.insertOne({
      job_id: tweet_job_id,
      type: "tweet_by_id",
      status: "processing",
      tweet_id,
      created_at: new Date(),
    });

    setImmediate(async () => {
      try {
        await usePageWithQueue(tweet_job_id, async (page) => {
          const result = await fetchTweetById(
            page,
            tweet_id,
            tweeter,
            tweet_job_id,
          );

          if (!result || !result.tweetId) {
            throw new Error("Failed to fetch tweet content.");
          }

          const { history, ...restResult } = result;

          await tweetsCollection.updateOne(
            { tweetId: result.tweetId },
            {
              $set: {
                ...restResult,
                textContent: result.text,
                last_scanned_at: new Date(),
              },
              $setOnInsert: {
                initial_scanned_at: new Date(),
              },
              $push: {
                history: history[0],
              },
            },
            { upsert: true },
          );

          await jobsCollection.updateOne(
            { job_id: tweet_job_id },
            {
              $set: {
                status: "completed",
                completed_at: new Date(),
                tweet_ids: [result.tweetId],
                matched_tweets: [result.tweetId],
              },
            },
          );

          logWithJobs(
            `✅ Fetched tweet ${result.tweetId} by ${result.tweeter}`,
            tweet_job_id,
            null,
          );
        });
      } catch (err) {
        await jobsCollection.updateOne(
          { job_id: tweet_job_id },
          {
            $set: {
              status: "failed",
              error: err.message,
              failed_at: new Date(),
            },
          },
        );

        logWithJobs(
          `❌ Failed to fetch tweet: ${err.message}`,
          tweet_job_id,
          null,
        );
      }
    });

    return res.json({
      success: true,
      tweet_job_id,
      message: "Tweet scan started in background",
    });
  });

  return router;
}
