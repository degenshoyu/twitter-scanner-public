// src/routes/retweeter.js
import express from "express";
import { v4 as uuidv4 } from "uuid";
import { scanRetweetersForJob } from "../scanner/scanRetweeters.js";
import { tweetRetweeters } from "../scanner/scanRetweeters.js";
import { usePageWithQueue } from "../utils/puppeteerPoolManager.js";
import { logWithTimestamp, logWithJobs } from "../utils/utils.js";

export default function createRetweeterRouter(db, jwtLimiter) {
  const router = express.Router();
  const jobsCollection = db.collection("jobs");
  const tweetsCollection = db.collection("tweets");

  /**
   * @swagger
   * tags:
   *   - name: Retweeter
   *     description: Endpoints for scanning tweet retweeters
   */

  /**
   * @swagger
   * /job/retweeters:
   *   post:
   *     summary: Start retweeter scan based on existing job ID
   *     tags: [Retweeter]
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - job_id
   *             properties:
   *               job_id:
   *                 type: string
   *                 description: The ID of the original tweet scan job
   *     responses:
   *       200:
   *         description: Retweeter scan started
   *       400:
   *         description: Missing job_id
   */

  router.post("/job/retweeters", jwtLimiter, async (req, res) => {
    const { job_id } = req.body;
    if (!job_id) return res.status(400).json({ error: "Missing job_id" });

    const retweet_job_id = `retweet_${Date.now()}_${uuidv4()}`;

    logWithTimestamp(
      `[${retweet_job_id}] [${job_id}] 📩 Retweet scan requested.`,
    );

    setImmediate(async () => {
      try {
        await scanRetweetersForJob(db, job_id, retweet_job_id);
      } catch (err) {
        logWithTimestamp(
          `[${retweet_job_id}] [${job_id}] ❌ Retweeter scan failed: ${err.message}`,
        );
      }
    });

    return res.json({
      success: true,
      job_id,
      retweet_job_id,
      message: "Retweeter scan started in background",
    });
  });

  /**
   * @swagger
   * /job/retweeters/by-id:
   *   post:
   *     summary: Start retweeter scan by tweet ID
   *     tags: [Retweeter]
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
   *               tweeter:
   *                 type: string
   *                 description: Optional tweeter username
   *     responses:
   *       200:
   *         description: Single tweet retweeter scan started
   *       400:
   *         description: Missing tweet_id
   */

  router.post("/job/retweeters/by-id", jwtLimiter, async (req, res) => {
    const { tweet_id, tweeter } = req.body;
    if (!tweet_id) {
      return res.status(400).json({ error: "Missing tweet_id" });
    }

    const retweet_job_id = `retweet_${Date.now()}_${uuidv4()}`;
    logWithTimestamp(
      `[retweet ${retweet_job_id}] [tweet ${tweet_id}] 📩 Single tweet retweet scan requested.`,
    );

    await jobsCollection.insertOne({
      job_id: retweet_job_id,
      type: "retweeters",
      status: "processing",
      tweet_ids: [tweet_id],
      tweet_count: 1,
      created_at: new Date(),
      single_tweet: true,
      target_tweeter: "pending",
    });

    setImmediate(async () => {
      try {
        await usePageWithQueue(retweet_job_id, async (page) => {
          const fallbackTweeter = tweeter || "unknownuser";

          const { retweeters, actualTweeter } = await tweetRetweeters(
            page,
            tweet_id,
            fallbackTweeter,
            retweet_job_id,
            null,
          );

          await jobsCollection.updateOne(
            { job_id: retweet_job_id },
            {
              $set: {
                target_tweeter: actualTweeter || tweeter || "unknownuser",
              },
            },
          );

          await tweetsCollection.updateOne(
            { tweetId: tweet_id },
            {
              $set: {
                retweeters,
                retweeters_count: retweeters.length,
                retweeters_scanned_at: new Date(),
                tweeter: actualTweeter || tweeter || "unknownuser",
              },
              $push: {
                retweeters_history: {
                  scanned_at: new Date(),
                  job_id: retweet_job_id,
                  retweeters,
                },
              },
            },
            { upsert: true },
          );

          await jobsCollection.updateOne(
            { job_id: retweet_job_id },
            {
              $set: {
                status: "completed",
                completed_at: new Date(),
              },
            },
          );

          logWithJobs(
            `✅ Completed single retweet scan of ${tweet_id} with ${retweeters.length} users`,
            retweet_job_id,
            null,
          );
        });
      } catch (err) {
        await jobsCollection.updateOne(
          { job_id: retweet_job_id },
          {
            $set: {
              status: "failed",
              error: err.message,
              failed_at: new Date(),
            },
          },
        );
        logWithJobs(
          `❌ Failed single retweet scan: ${err.message}`,
          retweet_job_id,
          null,
        );
      }
    });

    return res.json({
      success: true,
      retweet_job_id,
      message: "Single tweet retweet scan started in background",
    });
  });

  return router;
}
