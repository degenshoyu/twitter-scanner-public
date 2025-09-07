// src/routes/job.js
import express from "express";

export default function createJobRouter(db, jwtLimiter) {
  const router = express.Router();
  const jobsCollection = db.collection("jobs");
  const tweetsCollection = db.collection("tweets");
  const usersCollection = db.collection("users");

  /**
   * @swagger
   * /job/{jobId}:
   *   get:
   *     summary: Get job status and result by job ID
   *     tags: [Job]
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - name: jobId
   *         in: path
   *         required: true
   *         description: The unique job ID
   *         schema:
   *           type: string
   *       - name: include_history
   *         in: query
   *         required: false
   *         description: Whether to include tweet or retweet history
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: Job status and result
   *       404:
   *         description: Job not found
   */

  router.get("/job/:jobId", jwtLimiter, async (req, res) => {
    const { jobId } = req.params;
    const job = await jobsCollection.findOne({ job_id: jobId });
    const includeHistory = req.query.include_history === "true";

    if (job?.type === "price") {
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
          ? await tweetsCollection
              .find({ tweetId: { $in: tweetIds } })
              .toArray()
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
          message:
            "User scan is still being processed. Please try again later.",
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

            avatar:
              typeof userData.image === "string"
                ? userData.image
                : (userData.image && userData.image.contentUrl) || null,
            avatar_thumb:
              typeof userData.thumbnail === "string"
                ? userData.thumbnail
                : (userData.image && userData.image.thumbnailUrl) || null,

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

  return router;
}
