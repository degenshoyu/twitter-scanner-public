// src/routes/user.js
import express from "express";
import { v4 as uuidv4 } from "uuid";
import { logWithTimestamp, logWithJobs } from "../utils/utils.js";
import { fetchUserTimelineWithPage } from "../scanner/fetchUserTimeline.js";
import { getUserInfoByUsername } from "../scanner/getUser.js";
import { usePageWithQueue } from "../utils/puppeteerPoolManager.js";

export default function createUserRouter(db, jwtLimiter) {
  const router = express.Router();
  const jobsCollection = db.collection("jobs");
  const tweetsCollection = db.collection("tweets");
  const usersCollection = db.collection("users");

  /**
   * @swagger
   * /user/timeline:
   *   post:
   *     summary: Scan recent tweets of a given Twitter user
   *     tags: [User]
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - screen_name
   *             properties:
   *               screen_name:
   *                 type: string
   *                 example: elonmusk
   *     responses:
   *       200:
   *         description: Timeline scan job started
   *       400:
   *         description: Missing screen_name
   *       401:
   *         description: Unauthorized
   */

  router.post("/user/timeline", jwtLimiter, async (req, res) => {
    const { screen_name } = req.body;
    if (!screen_name || typeof screen_name !== "string") {
      return res.status(400).json({ error: "Missing screen_name" });
    }

    const job_id = `timeline_${Date.now()}_${uuidv4()}`;
    logWithTimestamp(`[${job_id}] 📩 Timeline scan requested: @${screen_name}`);

    await jobsCollection.insertOne({
      job_id,
      type: "user_timeline",
      screen_name,
      status: "processing",
      created_at: new Date(),
    });

    setImmediate(async () => {
      try {
        await usePageWithQueue(job_id, async (page) => {
          const { tweets, scanned_at, error } = await fetchUserTimelineWithPage(
            page,
            screen_name,
            job_id,
          );

          if (error || !tweets || tweets.length === 0) {
            throw new Error(error || "No tweets extracted.");
          }

          await tweetsCollection.bulkWrite(
            tweets.map((t) => ({
              updateOne: {
                filter: { tweetId: t.tweetId },
                update: {
                  $set: {
                    ...t,
                    last_scanned_at: new Date(),
                    isVerified: t.isVerified,
                  },
                  $setOnInsert: {
                    initial_scanned_at: new Date(),
                  },
                  $push: {
                    history: {
                      scanned_at: new Date(),
                      job_id,
                      views: t.views,
                      likes: t.likes,
                      replies: t.replies,
                      retweets: t.retweets,
                    },
                  },
                },
                upsert: true,
              },
            })),
          );

          await jobsCollection.updateOne(
            { job_id },
            {
              $set: {
                status: "completed",
                completed_at: new Date(),
                tweets_count: tweets.length,
                timeline_result: {
                  tweets: tweets.map((t) => ({ tweetId: t.tweetId })),
                  scanned_at,
                },
                matched_tweets: tweets.map((t) => t.tweetId),
              },
            },
          );

          logWithJobs(
            `✅ Timeline fetch complete with ${tweets.length} tweets`,
            job_id,
            null,
            "timeline",
          );
        });
      } catch (err) {
        await jobsCollection.updateOne(
          { job_id },
          {
            $set: {
              status: "failed",
              error: err.message,
              failed_at: new Date(),
            },
          },
        );

        logWithJobs(
          `❌ Timeline fetch failed: ${err.message}`,
          job_id,
          null,
          "timeline",
        );
      }
    });

    res.json({
      success: true,
      job_id,
      message: "User timeline scan started in background",
    });
  });

  /**
   * @swagger
   * /user/by-username:
   *   post:
   *     summary: Scan Twitter user profile by screen name
   *     tags: [User]
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - screen_name
   *             properties:
   *               screen_name:
   *                 type: string
   *                 example: elonmusk
   *     responses:
   *       200:
   *         description: User profile scan job started
   *       400:
   *         description: Missing screen_name
   *       401:
   *         description: Unauthorized
   */

  router.post("/user/by-username", jwtLimiter, async (req, res) => {
    const { screen_name } = req.body;
    if (!screen_name || typeof screen_name !== "string") {
      return res.status(400).json({ error: "Missing screen_name" });
    }

    const user_job_id = `user_${Date.now()}_${uuidv4()}`;
    logWithTimestamp(
      `[${user_job_id}] 📩 User scan requested: @${screen_name}`,
    );

    await jobsCollection.insertOne({
      job_id: user_job_id,
      type: "user_by_username",
      screen_name,
      status: "processing",
      created_at: new Date(),
    });

    setImmediate(async () => {
      try {
        await usePageWithQueue(user_job_id, async (page) => {
          const userInfo = await getUserInfoByUsername(
            page,
            screen_name,
            user_job_id,
          );

          if (!userInfo || !userInfo.twitter_id) {
            throw new Error("Failed to extract user info.");
          }

          await usersCollection.updateOne(
            { twitter_id: userInfo.twitter_id },
            {
              $set: {
                ...userInfo,
                screen_name,
                last_scanned_at: new Date(),
              },
              $setOnInsert: {
                created_at: new Date(),
              },
            },
            { upsert: true },
          );

          await jobsCollection.updateOne(
            { job_id: user_job_id },
            {
              $set: {
                status: "completed",
                completed_at: new Date(),
                twitter_id: userInfo.twitter_id,
              },
            },
          );

          logWithJobs(`✅ Fetched user @${screen_name}`, user_job_id, null);
        });
      } catch (err) {
        await jobsCollection.updateOne(
          { job_id: user_job_id },
          {
            $set: {
              status: "failed",
              error: err.message,
              failed_at: new Date(),
            },
          },
        );
        logWithJobs(
          `❌ Failed to fetch user: ${err.message}`,
          user_job_id,
          null,
        );
      }
    });

    res.json({
      success: true,
      user_job_id,
      message: "User scan started in background",
    });
  });

  return router;
}
