import { fetchWithRetry } from "../utils/fetchWithRetry.js";
import { fetchSolHistoricalUSD } from "./fetchSolHistoricalUSD.js";
import { MongoClient } from "mongodb";

const mongoClient = new MongoClient(process.env.MONGO_URI);
await mongoClient.connect();
const db = mongoClient.db("twscanner");
const swapSignaturesCol = db.collection("swap_signatures");

export async function autoFetchHistoricalPrice(resolved, timestamp) {
  const { pairAddress } = resolved;
  const targetTime = timestamp;
  const targetISO = new Date(targetTime * 1000).toISOString();
  console.log(`🔍 [AutoFetch] Target Time: ${targetISO}`);

  let signature = null;
  let allSwaps = [];
  let page = 1;

  // 查询 anchor（大于等于目标时间的最近一笔）
  const anchor = await swapSignaturesCol.findOne(
    { pairAddress, timestamp: { $gte: targetTime } },
    { sort: { timestamp: 1 } },
  );

  if (anchor && anchor.signature) {
    signature = anchor.signature;
    const anchorTimeISO = new Date(anchor.timestamp * 1000).toISOString();
    console.log(
      `🚀 Using DB anchor: ${anchor.signature} @ ${anchorTimeISO} (after target)`,
    );
    console.log("🧾 DB anchor full document:", anchor);

    const anchorTxUrl = `https://api.helius.xyz/v0/transactions/?api-key=${process.env.HELIUS_API_KEY}`;
    try {
      const anchorTxRes = await fetchWithRetry(anchorTxUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactions: [anchor.signature] }),
      });
      const anchorTx = await anchorTxRes.json();
      if (Array.isArray(anchorTx)) allSwaps.push(anchorTx[0]);
    } catch (e) {
      console.error(`❌ Failed to fetch anchor transaction: ${e.message}`);
    }
  } else {
    console.log(
      `⚠️ No valid DB anchor found for ${pairAddress}, fallback to latest`,
    );
  }

  while (true) {
    let url = `https://api.helius.xyz/v0/addresses/${pairAddress}/transactions?api-key=${process.env.HELIUS_API_KEY}&type=SWAP&limit=100`;
    if (signature) url += `&before=${signature}`;

    console.log(`[PAGE ${page}] Fetching: ${url}`);
    const res = await fetchWithRetry(url, {}, 3, 15000);

    let raw;
    try {
      raw = await res.json();
    } catch (e) {
      const text = await res.text();
      console.error(`❌ JSON parse failed: ${text.slice(0, 500)}`);
      throw e;
    }

    if (!Array.isArray(raw)) {
      console.error(`❌ Invalid Helius response: ${JSON.stringify(raw)}`);
      throw new Error("Invalid Helius response, expected array");
    }

    if (raw.length === 0) {
      console.log(`✅ [AutoFetch] No more swaps, stopping.`);
      break;
    }

    raw.forEach((tx) => {
      const iso = new Date(tx.timestamp * 1000).toISOString();
      console.log(`   ↳ ${iso} | ${tx.signature}`);
    });

    allSwaps.push(...raw);

    const oldest = raw[raw.length - 1];
    console.log(
      `[Page Oldest] ${new Date(oldest.timestamp * 1000).toISOString()}`,
    );

    if (oldest.timestamp <= targetTime) {
      console.log(`✅ [AutoFetch] Oldest covers target time, stop.`);
      break;
    }

    signature = oldest.signature;
    page++;
  }

  if (allSwaps.length === 0) throw new Error("❌ No swaps found!");

  // pick closest
  const bestTx = allSwaps.reduce((a, b) =>
    Math.abs(a.timestamp - targetTime) < Math.abs(b.timestamp - targetTime)
      ? a
      : b,
  );

  console.log(
    `[DEBUG] Closest: ${new Date(bestTx.timestamp * 1000).toISOString()}`,
  );

  // === Try swap event ===
  const inputs = bestTx.events?.swap?.tokenInputs ?? [];
  const outputs = bestTx.events?.swap?.tokenOutputs ?? [];
  let solPerToken = null;

  if (inputs.length && outputs.length) {
    const inAmount =
      Number(inputs[0].rawTokenAmount.tokenAmount) /
      10 ** inputs[0].rawTokenAmount.decimals;
    const outAmount =
      Number(outputs[0].rawTokenAmount.tokenAmount) /
      10 ** outputs[0].rawTokenAmount.decimals;
    solPerToken = outAmount / inAmount;
    console.log(`💰 Token/SOL Price (by swap event): ${solPerToken}`);
  } else {
    console.warn(`⚠️  [Fallback] Using tokenTransfers fallback`);
    const transfers = bestTx.tokenTransfers || [];
    const baseMint = resolved.baseToken.address;
    const quoteMint = resolved.quoteToken.address;

    const baseTransfer = transfers.find((t) => t.mint === baseMint);
    const quoteTransfer = transfers.find(
      (t) =>
        t.mint === quoteMint ||
        t.mint === "So11111111111111111111111111111111111111112",
    );

    if (!baseTransfer || !quoteTransfer) {
      throw new Error(
        `❌ Fallback failed: Cannot find both base and quote transfers`,
      );
    }

    const baseAmount = baseTransfer.rawTokenAmount
      ? Number(baseTransfer.rawTokenAmount.tokenAmount) /
        10 ** baseTransfer.rawTokenAmount.decimals
      : Number(baseTransfer.tokenAmount);

    const quoteAmount = quoteTransfer.rawTokenAmount
      ? Number(quoteTransfer.rawTokenAmount.tokenAmount) /
        10 ** quoteTransfer.rawTokenAmount.decimals
      : Number(quoteTransfer.tokenAmount);

    solPerToken = Math.abs(quoteAmount / baseAmount);
    console.log(`💰 Token/SOL Price (fallback): ${solPerToken}`);
  }

  // === Then get SOL/USD for that timestamp ===
  const solUSD = await fetchSolHistoricalUSD(targetISO);
  const usdPrice = solPerToken * solUSD;
  console.log(`✅ Final Token/USD Price: ${usdPrice}`);

  return usdPrice;
}
