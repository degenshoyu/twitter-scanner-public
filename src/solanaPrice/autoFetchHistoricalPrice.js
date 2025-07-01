import { fetchWithRetry } from "../utils/fetchWithRetry.js";
import { MongoClient } from "mongodb";

/**
 * @param {object} resolved - result of resolveRelatedAddress(mint)
 * @param {number} timestamp - UNIX timestamp in seconds
 * @returns {Promise<number>} - USD price
 */

async function savePriceToMongo({
  mint,
  price,
  timestamp,
  job_id = null,
  tweet_id = null,
  key = "price",
}) {
  try {
    const client = new MongoClient(process.env.MONGO_URI);
    await client.connect();
    const db = client.db("ctScreener");
    const prices = db.collection("tweet_prices");

    const iso = new Date(timestamp * 1000).toISOString();

    await prices.updateOne(
      { token: mint, timestamp, key: key || "price" },
      {
        $set: {
          token: mint,
          [key]: price,
          key: key || "price",
          job_id,
          tweet_id,
          timestamp,
          timestamp_iso: iso,
          updated_at: new Date(),
        },
      },
      { upsert: true },
    );

    console.log(`💾 [Mongo] Saved price to DB: ${mint} @ ${iso} = ${price}`);
    await client.close();
  } catch (err) {
    console.error("❌ Failed to save price to MongoDB:", err);
  }
}

export async function autoFetchHistoricalPrice(
  mint,
  pairAddress,
  timestamp,
  context,
) {
  const unixTime = Math.floor(timestamp);
  const iso = new Date(unixTime * 1000).toISOString();
  const id = context?.jobId || context?.tweetId || "no-id";

  console.log(`🔍 [AutoFetch][${id}] Using GeckoTerminal for ${pairAddress}`);
  console.log(`   ↳ Timestamp: ${iso} (${unixTime})`);

  const url = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${pairAddress}/ohlcv/minute?aggregate=1&limit=1&before_timestamp=${unixTime}`;

  try {
    const res = await fetchWithRetry(url, {}, 3, 10000);
    const json = await res.json();

    const ohlcv = json?.data?.attributes?.ohlcv_list?.[0];
    if (!ohlcv || ohlcv.length < 5) {
      console.warn(`❌ [AutoFetch][${id}] OHLCV not found or malformed:`, {
        pairAddress,
        ohlcv,
        full: json,
      });
      throw new Error("❌ GeckoTerminal OHLCV data malformed");
    }

    const closePrice = Number(ohlcv[4]); // close price
    console.log(
      `✅ [AutoFetch][${id}] Price @ ${ohlcv[0]} = ${closePrice} USD`,
    );

    await savePriceToMongo({
      mint,
      price: closePrice,
      timestamp: unixTime,
      job_id: context?.jobId || null,
      tweet_id: context?.tweetId || null,
      key: context?.key || "price",
    });

    return closePrice;
  } catch (err) {
    console.error(`❌ [AutoFetch][${id}] GeckoTerminal fetch failed`, {
      pairAddress,
      timestamp: unixTime,
      iso,
      error: err.message,
    });
    throw err;
  }
}
