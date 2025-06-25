// fetchSolHistoricalUSD.js

import fetch from "node-fetch";

/**
 * Get historical SOL/USD price near a target time (in ISO format)
 * Uses CoinGecko's market_chart/range API
 */
export async function fetchSolHistoricalUSD(targetISO) {
  const targetTs = Math.floor(new Date(targetISO).getTime() / 1000);

  // CoinGecko accepts timestamps in seconds
  const fromTs = targetTs - 300; // 5 mins before
  const toTs = targetTs + 300; // 5 mins after

  const url = `https://api.coingecko.com/api/v3/coins/solana/market_chart/range?vs_currency=usd&from=${fromTs}&to=${toTs}`;
  console.log(`🔗 [CG] ${url}`);

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`❌ Failed: ${res.status} ${res.statusText}`);
  }

  const data = await res.json();
  if (!data.prices || data.prices.length === 0) {
    throw new Error(`❌ No price data returned`);
  }

  // Find the closest timestamp
  const best = data.prices.reduce((a, b) =>
    Math.abs(a[0] - targetTs * 1000) < Math.abs(b[0] - targetTs * 1000) ? a : b,
  );

  const tsISO = new Date(best[0]).toISOString();
  const usd = best[1];
  console.log(`✅ Closest SOL/USD near ${tsISO} = ${usd}`);
  return usd;
}

// If run standalone: node fetchSolHistoricalUSD.js 2025-06-23T00:00:00Z
if (process.argv[1].endsWith("fetchSolHistoricalUSD.js")) {
  const iso = process.argv[2];
  if (!iso) {
    console.error("Usage: node fetchSolHistoricalUSD.js 2025-06-23T00:00:00Z");
    process.exit(1);
  }
  fetchSolHistoricalUSD(iso).then(console.log).catch(console.error);
}
