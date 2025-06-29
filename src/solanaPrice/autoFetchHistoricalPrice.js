import { fetchWithRetry } from "../utils/fetchWithRetry.js";

/**
 * @param {object} resolved - result of resolveRelatedAddress(mint)
 * @param {number} timestamp - UNIX timestamp in seconds
 * @returns {Promise<number>} - USD price
 */
export async function autoFetchHistoricalPrice(resolved, timestamp, context) {
  const { pairAddress } = resolved;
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
