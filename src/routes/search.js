// routes/search.js
import express from "express";
import { createNewJob } from "../utils/jobUtils.js";
import { searchTwitter } from "../scanner/searchTweets.js";
import { searchTweetsSpeed } from "../scanner/searchTweetsSpeed.js";
import { searchTwitterOnMax } from "../scanner/searchTweetsOnMax.js";
import { searchEarlyTweets } from "../scanner/searchEarlyTweets.js";
import blacklist from "../config/blacklist.json" assert { type: "json" };
import { logWithTimestamp } from "../utils/utils.js";
import pLimit from "p-limit";

/**
 * @swagger
 * tags:
 *   - name: Search
 *     description: Endpoints related to tweet search
 */

const globalLimiter = pLimit(5);

export default function createSearchRouter(db, jwtLimiter) {
  const router = express.Router();

  const jobsCollection = db.collection("jobs");
  const tweetsCollection = db.collection("tweets");

  /**
   * @swagger
   * /search:
   *   post:
   *     summary: Search tweets by screen_name or keyword
   *     tags: [Search]
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [start_date, end_date]
   *             properties:
   *               screen_name:
   *                 type: array
   *                 description: One or more Twitter usernames (without @)
   *                 example: "elonmusk"
   *               keyword:
   *                 type: array
   *                 description: One or more keywords
   *                 example: "Doge"
   *               start_date:
   *                 type: string
   *                 format: date
   *                 example: "2024-01-01"
   *               end_date:
   *                 type: string
   *                 format: date
   *                 example: "2024-01-10"
   *               mode:
   *                 type: string
   *                 enum: [default, quote, comment]
   *                 description: Filter mode for tweet types
   *               min_faves:
   *                 type: integer
   *                 description: Minimum number of likes
   *     responses:
   *       200:
   *         description: Returns job ID
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 success:
   *                   type: boolean
   *                 job_id:
   *                   type: string
   */

  router.post("/search", jwtLimiter, async (req, res) => {
    const { screen_name, keyword, start_date, end_date, mode, min_faves } =
      req.body;

    if (!start_date || !end_date) {
      return res.status(400).json({
        error: "Both start_date and end_date are required.",
      });
    }

    const start = new Date(start_date);
    const end = new Date(end_date);
    const diffInDays = (end - start) / (1000 * 60 * 60 * 24);

    if (isNaN(start) || isNaN(end) || start >= end) {
      return res.status(400).json({
        error: "Invalid date range: start_date must be before end_date.",
      });
    }

    if (diffInDays > 10) {
      return res.status(400).json({
        error: "Date range must be less than or equal to 10 days.",
      });
    }

    const exclude_name = [...(req.body.exclude_name || []), ...blacklist];

    if (!screen_name && !keyword) {
      return res.status(400).json({
        error: "At least one of screen_name, keyword is required",
      });
    }

    const { job_id } = await createNewJob({
      type: "search",
      params: { ...req.body, exclude_name },
      jobsCollection,
    });

    res.json({ success: true, job_id });

    (async () => {
      try {
        await jobsCollection.updateOne(
          { job_id },
          { $set: { status: "processing" } },
        );
        await globalLimiter(() =>
          searchTwitter(
            {
              screen_name,
              keyword,
              start_date,
              end_date,
              mode,
              exclude_name,
              min_faves,
            },
            tweetsCollection,
            jobsCollection,
            job_id,
          ),
        );
        await jobsCollection.updateOne(
          { job_id },
          { $set: { status: "completed" } },
        );
      } catch (err) {
        await jobsCollection.updateOne(
          { job_id },
          { $set: { status: "failed", error: err.message } },
        );
      }
    })();
  });

  /**
   * @swagger
   * /search/max:
   *   post:
   *     summary: Search tweets using maximum tweet limit
   *     tags: [Search]
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               screen_name:
   *                 type: array
   *                 description: One or more Twitter usernames (without @)
   *                 example: "elonmusk"
   *               keyword:
   *                 type: array
   *                 description: One or more keywords
   *                 example: "Doge"
   *               start_date:
   *                 type: string
   *                 format: date
   *                 description: Start date (YYYY-MM-DD)
   *               end_date:
   *                 type: string
   *                 format: date
   *                 description: End date (YYYY-MM-DD)
   *               mode:
   *                 type: string
   *                 enum: [default, quote, comment]
   *                 description: Filter tweet types
   *               min_faves:
   *                 type: integer
   *                 description: Minimum number of likes
   *               max_tweets:
   *                 type: integer
   *                 description: Maximum number of tweets to fetch
   *     responses:
   *       200:
   *         description: Job created and scanning started
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 success:
   *                   type: boolean
   *                 job_id:
   *                   type: string
   */

  router.post("/search/max", jwtLimiter, async (req, res) => {
    const {
      screen_name,
      keyword,
      start_date,
      end_date,
      mode,
      min_faves,
      max_tweets,
    } = req.body;

    const exclude_name = [...(req.body.exclude_name || []), ...blacklist];

    if (!screen_name && !keyword) {
      return res.status(400).json({
        error: "At least one of screen_name or keyword is required.",
      });
    }

    const { job_id } = await createNewJob({
      type: "search_max",
      params: { ...req.body, exclude_name },
      jobsCollection,
    });

    res.json({ success: true, job_id });

    (async () => {
      try {
        await jobsCollection.updateOne(
          { job_id },
          { $set: { status: "processing" } },
        );
        await globalLimiter(() =>
          searchTwitterOnMax(
            {
              screen_name,
              keyword,
              start_date,
              end_date,
              mode,
              exclude_name,
              min_faves,
              max_tweets,
            },
            tweetsCollection,
            jobsCollection,
            job_id,
          ),
        );
        await jobsCollection.updateOne(
          { job_id },
          { $set: { status: "completed" } },
        );
      } catch (err) {
        await jobsCollection.updateOne(
          { job_id },
          { $set: { status: "failed", error: err.message } },
        );
      }
    })();
  });

  /**
   * @swagger
   * /search/early:
   *   post:
   *     summary: Find the earliest tweet mentioning a keyword or user
   *     tags: [Search]
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               screen_name:
   *                 type: array
   *                 description: One or more Twitter usernames (without @)
   *                 example: "elonmusk"
   *               keyword:
   *                 type: array
   *                 description: One or more keywords
   *                 example: "Doge"
   *               start_date:
   *                 type: string
   *                 format: date
   *                 description: Start date (optional)
   *               end_date:
   *                 type: string
   *                 format: date
   *                 description: End date (optional)
   *     responses:
   *       200:
   *         description: Job created to search for earliest tweet
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 success:
   *                   type: boolean
   *                 job_id:
   *                   type: string
   */

  router.post("/search/early", jwtLimiter, async (req, res) => {
    const { screen_name, keyword, start_date, end_date } = req.body;

    const exclude_name = [...(req.body.exclude_name || []), ...blacklist];

    if (!screen_name && !keyword && !start_date && !end_date) {
      return res.status(400).json({
        error:
          "At least one of screen_name, keyword, start_date, or end_date is required",
      });
    }

    const { job_id } = await createNewJob({
      type: "search_early",
      params: req.body,
      jobsCollection,
    });

    res.json({ success: true, job_id });

    setImmediate(async () => {
      try {
        await jobsCollection.updateOne(
          { job_id },
          { $set: { status: "processing" } },
        );

        const lastFiveTweets = await globalLimiter(() =>
          searchEarlyTweets(
            { screen_name, keyword, start_date, end_date, exclude_name },
            job_id,
            jobsCollection,
          ),
        );

        const now = new Date();
        const tweetIds = [];

        for (const tweet of lastFiveTweets) {
          const {
            tweetId,
            tweeter,
            textContent,
            datetime,
            statusLink,
            views,
            likes,
            replies,
            retweets,
            isVerified,
          } = tweet;

          await tweetsCollection.updateOne(
            { tweetId },
            {
              $setOnInsert: {
                tweetId,
                tweeter,
                textContent,
                datetime,
                statusLink,
                initial_scanned_at: now,
              },
              $set: {
                last_scanned_at: now,
                isVerified,
              },
              $push: {
                history: {
                  scanned_at: now,
                  job_id,
                  views,
                  likes,
                  replies,
                  retweets,
                },
              },
            },
            { upsert: true },
          );

          tweetIds.push(tweetId);
        }

        await jobsCollection.updateOne(
          { job_id },
          {
            $set: {
              status: "completed",
              tweets_count: tweetIds.length,
              matched_tweets: tweetIds,
              completed_at: new Date(),
            },
          },
        );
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
        logWithTimestamp(`❌ search/early failed: ${err.message}`);
      }
    });
  });

  /**
   * @swagger
   * /search/speed:
   *   post:
   *     summary: Quickly search and scroll to collect all tweets in full
   *     tags: [Search]
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               screen_name:
   *                 type: array
   *                 description: One or more Twitter usernames (without @)
   *                 example: ["elonmusk"]
   *               keyword:
   *                 type: array
   *                 description: One or more keywords
   *                 example: ["Doge"]
   *               start_date:
   *                 type: string
   *                 format: date
   *               end_date:
   *                 type: string
   *                 format: date
   *     responses:
   *       200:
   *         description: Job created and scanning started
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 success:
   *                   type: boolean
   *                 job_id:
   *                   type: string
   */

  router.post("/search/speed", jwtLimiter, async (req, res) => {
    const { screen_name, keyword, start_date, end_date } = req.body;

    const exclude_name = [...(req.body.exclude_name || []), ...blacklist];

    if (!screen_name && !keyword) {
      return res.status(400).json({
        error: "At least one of screen_name or keyword is required.",
      });
    }

    const { job_id } = await createNewJob({
      type: "search_speed",
      params: { ...req.body, exclude_name },
      jobsCollection,
    });

    res.json({ success: true, job_id });

    setImmediate(async () => {
      try {
        await jobsCollection.updateOne(
          { job_id },
          { $set: { status: "processing" } },
        );

        const tweets = await globalLimiter(() =>
          searchTweetsSpeed(
            { screen_name, keyword, start_date, end_date, exclude_name },
            job_id,
            jobsCollection,
          ),
        );

        const now = new Date();
        const tweetIds = [];

        for (const tweet of tweets) {
          const {
            tweetId,
            tweeter,
            textContent,
            datetime,
            statusLink,
            views,
            likes,
            replies,
            retweets,
            isVerified,
          } = tweet;

          await tweetsCollection.updateOne(
            { tweetId },
            {
              $setOnInsert: {
                tweetId,
                tweeter,
                textContent,
                datetime,
                statusLink,
                initial_scanned_at: now,
              },
              $set: {
                last_scanned_at: now,
                isVerified,
              },
              $push: {
                history: {
                  scanned_at: now,
                  job_id,
                  views,
                  likes,
                  replies,
                  retweets,
                },
              },
            },
            { upsert: true },
          );

          tweetIds.push(tweetId);
        }

        await jobsCollection.updateOne(
          { job_id },
          {
            $set: {
              status: "completed",
              tweets_count: tweetIds.length,
              matched_tweets: tweetIds,
              completed_at: new Date(),
            },
          },
        );

        await jobsCollection.updateOne(
          { job_id },
          {
            $set: {
              tweets_count: tweetIds.length,
              matched_tweets: tweetIds,
              completed_at: new Date(),
            },
          },
        );

        if (req.body.mode === "shiller" && tweets.length > 0) {
          const { calculateShillerScore } = await import(
            "../utils/scoreUtils.js"
          );

          const tweetsWithScore = tweets
            .map((t) => ({
              ...t,
              _score: calculateShillerScore(t),
            }))
            .sort((a, b) => b._score - a._score);

          await jobsCollection.updateOne(
            { job_id },
            {
              $set: {
                scored_tweets: tweetsWithScore,
              },
            },
          );
        }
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
        logWithTimestamp(`❌ search/speed failed: ${err.message}`);
      }
    });
  });

  return router;
}
