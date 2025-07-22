// routes/price.js
import express from "express";
import { resolveRelatedAddress } from "../solanaPrice/resolveRelatedAddress.js";
import { autoFetchHistoricalPrice } from "../solanaPrice/autoFetchHistoricalPrice.js";
import { logWithJobs } from "../utils/utils.js";
import { mixedAuth } from "../middlewares/auth.js";
import { v4 as uuidv4 } from "uuid";

export default function createPriceRouter(db) {
  const router = express.Router();
  const jobsCollection = db.collection("jobs");

  router.use(mixedAuth);

  /**
 * @swagger
 * /api/solana/price:
 *   get:
 *     summary: Fetch Solana token price at specific time
 *     tags: [Solana]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: mint
 *         schema:
 *           type: string
 *         required: true
 *         description: Token mint address
 *       - in: query
 *         name: timestamp
 *         schema:
 *           type: integer
 *         required: false
 *         description: Unix timestamp in seconds
 *       - in: query
 *         name: timestamp_iso
 *         schema:
 *           type: string
 *         required: false
 *         description: ISO timestamp (alternative to `timestamp`)
 *       - in: query
 *         name: job_id
 *         schema:
 *           type: string
 *         required: false
 *         description: Optional job ID to link logging
 *     responses:
 *       200:
 *         description: Price data resolved
 *       400:
 *         description: Invalid input

 *   post:
 *     summary: Create a background job to fetch token price
 *     tags: [Solana]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - mint
 *             properties:
 *               mint:
 *                 type: string
 *               timestamp:
 *                 type: integer
 *               timestamp_iso:
 *                 type: string
 *               tweet_id:
 *                 type: string
 *               key:
 *                 type: string
 *     responses:
 *       200:
 *         description: Price job created
 *       400:
 *         description: Missing or invalid parameters
 */

  router.get("/price", async (req, res) => {
    const { mint, timestamp, timestamp_iso, job_id } = req.query;

    let unixTime = null;
    if (timestamp) {
      unixTime = parseInt(timestamp);
    } else if (timestamp_iso) {
      const parsed = Date.parse(timestamp_iso);
      if (isNaN(parsed)) {
        return res.status(400).json({ error: "Invalid ISO timestamp format." });
      }
      unixTime = Math.floor(parsed / 1000);
    }

    if (!mint || !unixTime) {
      return res.status(400).json({ error: "Missing mint or timestamp." });
    }

    try {
      logWithJobs(`🔍 Resolving price for ${mint}`, job_id, null);
      const resolved = await resolveRelatedAddress(mint);
      console.log(
        `[DEBUG] Saving price for ${mint} @ ${unixTime} with job ${job_id}`,
      );
      const price = await autoFetchHistoricalPrice(
        mint,
        resolved.pairAddress,
        unixTime,
        {
          jobId: job_id,
        },
      );
      logWithJobs(`✅ Price = $${price.toFixed(6)}`, job_id, null);

      await jobsCollection.updateOne(
        { job_id },
        {
          $set: {
            status: "completed",
            price,
            completed_at: new Date(),
          },
        },
      );

      logWithJobs(`✅ [Price Job] Complete: $${price}`, job_id, null);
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

      logWithJobs(`❌ [Price Job] Failed: ${err.message}`, job_id, null);
    }
  });

  router.post("/price", async (req, res) => {
    const { mint, timestamp, timestamp_iso, tweet_id, key } = req.body;

    let unixTime = null;
    if (timestamp) {
      unixTime = parseInt(timestamp);
    } else if (timestamp_iso) {
      const parsed = Date.parse(timestamp_iso);
      if (isNaN(parsed)) {
        return res.status(400).json({ error: "Invalid ISO timestamp." });
      }
      unixTime = Math.floor(parsed / 1000);
    }

    if (!mint || !unixTime) {
      return res.status(400).json({ error: "Missing mint or timestamp." });
    }

    const job_id = `price_${Date.now()}_${uuidv4()}`;

    await jobsCollection.insertOne({
      job_id,
      type: "price",
      status: "processing",
      created_at: new Date(),
      mint,
      timestamp: unixTime,
      timestamp_iso: new Date(unixTime * 1000).toISOString(),
      tweet_id,
      key,
    });

    res.json({ success: true, job_id, key });

    setImmediate(async () => {
      try {
        const resolved = await resolveRelatedAddress(mint);
        console.log(
          `[DEBUG] Saving price for ${mint} @ ${unixTime} with job ${job_id}`,
        );
        const price = await autoFetchHistoricalPrice(
          mint,
          resolved.pairAddress,
          unixTime,
          {
            jobId: job_id,
            tweetId: tweet_id,
            key,
          },
        );

        await jobsCollection.updateOne(
          { job_id },
          {
            $set: {
              status: "completed",
              price,
              completed_at: new Date(),
              key,
            },
          },
        );

        logWithJobs(`✅ [Price Job] Complete: $${price}`, job_id, null);
      } catch (err) {
        await jobsCollection.updateOne(
          { job_id },
          {
            $set: {
              status: "failed",
              error: err.message,
              failed_at: new Date(),
              key,
            },
          },
        );

        logWithJobs(`❌ [Price Job] Failed: ${err.message}`, job_id, null);
      }
    });
  });

  return router;
}
