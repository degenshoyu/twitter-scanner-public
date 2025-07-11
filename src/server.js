// src/server.js
import express from "express";
import cors from "cors";
import { mixedAuth } from "./middlewares/auth.js";
import jwt from "jsonwebtoken";
import bodyParser from "body-parser";
import puppeteer from "puppeteer-extra";
import { setImmediate } from "timers";
import { searchTwitter } from "./scanner/searchTweets.js";
import { searchTwitterOnMax } from "./scanner/searchTweetsOnMax.js";
import { fetchTweetById } from "./scanner/fetchTweetById.js";
import { getUserInfoByUsername } from "./scanner/getUser.js";
import { fetchUserTimelineWithPage } from "./scanner/fetchUserTimeline.js";
import { searchEarlyTweets } from "./scanner/searchEarlyTweets.js";
import { createNewJob } from "./utils/jobUtils.js";
import {
  scanRetweetersForJob,
  tweetRetweeters,
} from "./scanner/scanRetweeters.js";
import { initLogger, getLogsCollection } from "./utils/logger.js";
import {
  initPool,
  getPoolStatus,
  usePageWithQueue,
} from "./utils/puppeteerPoolManager.js";
import fs from "fs/promises";
import path from "path";
import dotenv from "dotenv";
import { v4 as uuidv4 } from "uuid";
import { logWithTimestamp, logWithJobs } from "./utils/utils.js";
import { MongoClient } from "mongodb";
import pLimit from "p-limit";
import blacklist from "./config/blacklist.json" assert { type: "json" };
import rateLimit from "express-rate-limit";
import createPriceRouter from "./routes/price.js";

dotenv.config();

const app = express();

app.use(
  cors({
    origin: [
      "https://www.ctscreener.xyz",
      "http://157.180.95.110/",
      "http://localhost:3000",
    ],
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

const port = 3000;

const globalLimiter = pLimit(5);

const mongoClient = new MongoClient(process.env.MONGO_URI);

await mongoClient.connect();
const db = mongoClient.db("twscanner");
const jobsCollection = db.collection("jobs");
const tweetsCollection = db.collection("tweets");
const usersCollection = db.collection("users");
const apiUsersCollection = db.collection("api_users");

const jwtLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  keyGenerator: (req) => {
    return req.user?.id || req.ip;
  },
  handler: (req, res) => {
    res.status(429).json({ error: "Too many requests. Please slow down." });
  },
});

await initLogger();

await initPool();

app.use(express.static(path.resolve("public")));

app.use(bodyParser.json());

app.use((req, res, next) => {
  if (req.path === "/api/request-key") return next();
  return mixedAuth(req, res, next);
});

app.use(async (req, res, next) => {
  if (req.user?.type === "jwt") {
    const apiUser = await apiUsersCollection.findOne({ user_id: req.user.id });

    if (
      apiUser?.monthly_quota &&
      apiUser.usage_count >= apiUser.monthly_quota
    ) {
      return res.status(429).json({ error: "Monthly quota exceeded." });
    }

    await apiUsersCollection.updateOne(
      { user_id: req.user.id },
      { $inc: { usage_count: 1 } },
    );
  }
  next();
});

app.post("/search", jwtLimiter, async (req, res) => {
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
      const { tweets, tweetIds } = await globalLimiter(() =>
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
        {
          $set: {
            status: "completed",
          },
        },
      );
    } catch (err) {
      await jobsCollection.updateOne(
        { job_id },
        { $set: { status: "failed", error: err.message } },
      );
    }
  })();
});

app.post("/search/max", jwtLimiter, async (req, res) => {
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

      const { tweets, tweetIds } = await globalLimiter(() =>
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
        {
          $set: {
            status: "completed",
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
          },
        },
      );
    }
  })();
});

app.post("/search/early", jwtLimiter, async (req, res) => {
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

  global.setTimeout(async () => {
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
      console.error(`❌ search/early failed: ${err.message}`);
    }
  })();
});

app.get("/job/:jobId", async (req, res) => {
  const { jobId } = req.params;
  const job = await jobsCollection.findOne({ job_id: jobId });
  const includeHistory = req.query.include_history === "true";

  if (job.type === "price") {
    return res.json({
      job_id: job.job_id,
      status: job.status,
      mint: job.mint,
      timestamp: job.timestamp,
      timestamp_iso: job.timestamp_iso,
      ...(job.price && { price: job.price }),
      ...(job.error && { error: job.error }),
    });
  }

  if (!job) {
    return res.status(404).json({ error: "Job not found" });
  }

  if (job.type === "retweeters") {
    const tweetIds = job.tweet_ids || [];

    const tweets = tweetIds.length
      ? await tweetsCollection.find({ tweetId: { $in: tweetIds } }).toArray()
      : [];

    const results = tweets.map((t) => {
      const historyEntry = (t.retweeters_history || []).find(
        (h) => h.job_id === job.job_id,
      );
      return {
        tweet_id: t.tweetId,
        retweeters: historyEntry?.retweeters || [],
        timestamp: historyEntry?.scanned_at || null,
      };
    });

    if (job.type === "user_timeline" && job.status === "completed") {
      const tweetIds = (job.timeline_result?.tweets || []).map(
        (t) => t.tweetId,
      );
      const tweets = tweetIds.length
        ? await tweetsCollection.find({ tweetId: { $in: tweetIds } }).toArray()
        : [];

      return res.json({
        job_id: job.job_id,
        status: job.status,
        screen_name: job.screen_name,
        tweets_count: tweetIds.length,
        tweets: tweets.map((t, idx) => {
          const scan =
            (t.history || []).find((h) => h.job_id === job.job_id) || {};
          return {
            _id: t._id,
            tweetId: t.tweetId,
            tweeter: t.tweeter,
            textContent: t.textContent,
            datetime: t.datetime,
            statusLink: t.statusLink,
            isVerified: t.isVerified,
            initial_scanned_at: t.initial_scanned_at,
            last_scanned_at: t.last_scanned_at,
            tweetNumber: scan.tweetNumber || idx + 1,
            views: scan.views,
            likes: scan.likes,
            replies: scan.replies,
            retweets: scan.retweets,
            retweeters: t.retweeters || [],
            ...(includeHistory && { history: t.history || [] }),
            ...(includeHistory && {
              retweeters_history: t.retweeters_history || [],
            }),
          };
        }),
      });
    }

    if (job.type === "user_timeline") {
      if (job.status === "processing") {
        return res.json({
          job_id: job.job_id,
          status: job.status,
          screen_name: job.screen_name,
          message: "Timeline scan in progress...",
        });
      }

      return res.json({
        job_id: job.job_id,
        status: job.status,
        screen_name: job.screen_name,
        ...(job.error && { error: job.error }),
        tweets_count: job.tweets_count || 0,
        result: job.timeline_result || {},
      });
    }

    const baseResponse = {
      job_id: job.job_id,
      status: job.status,
      results,
      ...(job.error && { error: job.error }),
    };

    if (job.status === "completed") {
      baseResponse.message = "Retweeter scan completed.";
      baseResponse.results = results;
    } else if (job.status === "failed") {
      baseResponse.message = "Retweeter scan failed.";
    } else if (job.status === "processing") {
      baseResponse.message =
        "Retweeter scan is still being processed. Please try again later.";
      baseResponse.tweet_ids = job.tweet_ids || [];
      baseResponse.single_tweet = job.single_tweet || false;
      baseResponse.target_tweeter = job.target_tweeter || null;
    }

    if (job.single_tweet) {
      return res.json({
        ...baseResponse,
        tweet_id: tweetIds[0] || null,
        tweeter: job.target_tweeter || null,
        result: results[0] || {},
      });
    } else {
      return res.json({
        ...baseResponse,
        results,
      });
    }
  }

  if (job.type === "user_by_username") {
    const userData = await usersCollection.findOne({
      screen_name: job.screen_name,
    });

    if (job.status === "processing") {
      return res.json({
        job_id: job.job_id,
        status: job.status,
        screen_name: job.screen_name,
        created_at: job.created_at,
        message: "User scan is still being processed. Please try again later.",
      });
    }

    return res.json({
      job_id: job.job_id,
      status: job.status,
      screen_name: job.screen_name,
      ...(job.error && { error: job.error }),
      ...(userData && {
        user: {
          twitter_id: userData.twitter_id,
          screen_name: userData.screen_name,
          nick_name: userData.nick_name,
          description: userData.description,
          avatar: userData.image?.contentUrl,
          avatar_thumb: userData.image?.thumbnailUrl,
          followings: userData.followings,
          followers: userData.followers,
          tweets: userData.tweets,
          dateCreated: userData.dateCreated,
          last_scanned_at: userData.last_scanned_at,
        },
      }),
    });
  }

  const response = {
    job_id: job.job_id,
    status: job.status,
    screen_name: job.params?.screen_name || null,
    keyword: job.params?.keyword || null,
    start_date: job.params?.start_date,
    end_date: job.params?.end_date,
    max_tweets: job.params?.max_tweets || null,
    tweets_count: job.tweets_count || 0,
    tweets: [],
    ...(job.error && { error: job.error }),
  };

  response.scored_tweets = job.scored_tweets || [];

  if (job.type === "tweet_by_id") {
    response.tweet_id = job.tweet_id;
  }

  if (job.status === "completed") {
    const tweetIds = job.matched_tweets || [];
    const tweets = tweetIds.length
      ? await tweetsCollection.find({ tweetId: { $in: tweetIds } }).toArray()
      : [];

    response.tweets = tweets.map((t, idx) => {
      const scan = (t.history || []).find((h) => h.job_id === job.job_id) || {};
      return {
        _id: t._id,
        tweetId: t.tweetId,
        tweeter: t.tweeter,
        textContent: t.textContent,
        datetime: t.datetime,
        statusLink: t.statusLink,
        isVerified: t.isVerified,
        initial_scanned_at: t.initial_scanned_at,
        last_scanned_at: t.last_scanned_at,
        tweetNumber: scan.tweetNumber || idx + 1,
        views: scan.views,
        likes: scan.likes,
        replies: scan.replies,
        retweets: scan.retweets,
        retweeters: t.retweeters || [],
        ...(includeHistory && { history: t.history || [] }),
        ...(includeHistory && {
          retweeters_history: t.retweeters_history || [],
        }),
      };
    });
  } else if (job.status === "failed") {
    response.message = "Job failed during execution.";
  } else if (job.status === "processing") {
    response.message =
      "Tweet scan is still being processed. Please try again later.";
    response.screen_name = job.params?.screen_name || null;
    response.keyword = job.params?.keyword || null;
    response.start_date = job.params?.start_date || null;
    response.end_date = job.params?.end_date || null;
    response.tweets_count = job.tweets_count || 0;
  }

  res.json(response);
});

app.post("/tweet/by-id", jwtLimiter, async (req, res) => {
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
    const tweetsCol = db.collection("tweets");
    const jobsCol = db.collection("jobs");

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

        await tweetsCol.updateOne(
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

        await jobsCol.updateOne(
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
      await jobsCol.updateOne(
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

app.post("/job/retweeters", jwtLimiter, async (req, res) => {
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

app.post("/job/retweeters/by-id", jwtLimiter, async (req, res) => {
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
    const tweetsCol = db.collection("tweets");
    const jobsCol = db.collection("jobs");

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

        await jobsCol.updateOne(
          { job_id: retweet_job_id },
          {
            $set: {
              target_tweeter: actualTweeter || tweeter || "unknownuser",
            },
          },
        );

        await tweetsCol.updateOne(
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

        await jobsCol.updateOne(
          { job_id: retweet_job_id },
          { $set: { status: "completed", completed_at: new Date() } },
        );

        logWithJobs(
          `✅ Completed single retweet scan of ${tweet_id} with ${retweeters.length} users`,
          retweet_job_id,
          null,
        );
      });
    } catch (err) {
      await jobsCol.updateOne(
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

app.get("/logs", async (req, res) => {
  const { job_id, limit = 50 } = req.query;

  if (!job_id) {
    return res.status(400).json({ error: "Missing job_id" });
  }

  try {
    const logsCollection = getLogsCollection();
    const logs = await logsCollection
      .find({ job_id })
      .sort({ timestamp: -1 })
      .limit(parseInt(limit))
      .toArray();

    res.json({ job_id, count: logs.length, logs });
  } catch (err) {
    console.error("❌ Error fetching logs:", err);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

app.post("/user/timeline", jwtLimiter, async (req, res) => {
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

app.post("/user/by-username", jwtLimiter, async (req, res) => {
  const { screen_name } = req.body;
  if (!screen_name || typeof screen_name !== "string") {
    return res.status(400).json({ error: "Missing screen_name" });
  }

  const user_job_id = `user_${Date.now()}_${uuidv4()}`;
  logWithTimestamp(`[${user_job_id}] 📩 User scan requested: @${screen_name}`);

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
      logWithJobs(`❌ Failed to fetch user: ${err.message}`, user_job_id, null);
    }
  });

  res.json({
    success: true,
    user_job_id,
    message: "User scan started in background",
  });
});

app.get("/pool/status", (req, res) => {
  const status = getPoolStatus();
  res.json({ pool_size: status.length, status });
});

app.get("/status", (req, res) => {
  res.json({ status: "ok", time: new Date().toISOString() });
});

app.post("/api/request-key", jwtLimiter, async (req, res) => {
  const { wallet, name } = req.body;

  if (!wallet) {
    return res.status(400).json({ error: "Missing wallet address" });
  }

  const walletAddress = wallet.toLowerCase();

  let user = await apiUsersCollection.findOne({ wallet: walletAddress });

  if (user) {
    const token = jwt.sign(
      { id: user.user_id, wallet: user.wallet, plan: user.plan },
      process.env.JWT_SECRET,
      { expiresIn: "90d" },
    );

    return res.json({
      success: true,
      token,
      message: "✅ Existing API Key reused.",
    });
  }

  user = {
    user_id: `api_${Date.now()}`,
    wallet: walletAddress,
    name: name || "",
    plan: "free",
    created_at: new Date(),
    is_active: true,
    usage_count: 0,
    monthly_quota: 10000,
  };
  await apiUsersCollection.insertOne(user);

  const token = jwt.sign(
    { id: user.user_id, wallet: user.wallet, plan: user.plan },
    process.env.JWT_SECRET,
    { expiresIn: "90d" },
  );

  res.json({
    success: true,
    token,
    message:
      "✅ Here is your API Key. Please contact project owner to activiate your API key.",
  });
});

app.get("/api/user-status", mixedAuth, async (req, res) => {
  if (req.user?.type !== "jwt") {
    return res.status(403).json({ error: "Not a JWT user." });
  }

  const apiUser = await apiUsersCollection.findOne({ user_id: req.user.id });
  if (!apiUser) {
    return res.status(404).json({ error: "API user not found." });
  }

  res.json({
    user_id: apiUser.user_id,
    wallet: apiUser.wallet,
    plan: apiUser.plan,
    usage_count: apiUser.usage_count || 0,
    quota: apiUser.monthly_quota || "unlimited",
    is_active: apiUser.is_active,
    created_at: apiUser.created_at,
  });
});

app.use("/api/solana", createPriceRouter(db));

app.listen(port, async () => {
  console.log(`🚀 Server running at http://localhost:${port}`);

  try {
    const proxyServer = process.env.HTTP_PROXY || null;
    const launchArgs = ["--no-sandbox", "--disable-setuid-sandbox"];

    if (proxyServer) {
      const proxyUrl = new URL(proxyServer);
      const proxyHostPort = `${proxyUrl.hostname}:${proxyUrl.port}`;
      launchArgs.push(`--proxy-server=${proxyHostPort}`);
    }

    const browser = await puppeteer.launch({
      headless: true,
      args: launchArgs,
    });

    const page = await browser.newPage();

    if (proxyServer && proxyServer.includes("@")) {
      const proxyUrl = new URL(proxyServer);
      await page.authenticate({
        username: proxyUrl.username,
        password: proxyUrl.password,
      });
    }

    await page.goto("https://api.ipify.org?format=json", {
      waitUntil: "networkidle2",
    });
    const ipInfo = await page.evaluate(() => document.body.innerText);
    console.log(`🌐 Current Proxy IP: ${ipInfo}`);

    await browser.close();
  } catch (err) {
    console.error("❌ Failed to detect proxy IP:", err.message);
  }
  if (process.env.ENABLE_LIVE_WATCHER === "true") {
    import("./telegram/entry.js").then((mod) => {
      mod.startEntry();
    });
  }
});
