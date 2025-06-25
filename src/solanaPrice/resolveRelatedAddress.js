// resolveRelatedAddress.js

import fetch from "node-fetch";
import { Connection, PublicKey } from "@solana/web3.js";
import * as borsh from "@project-serum/borsh";
import dotenv from "dotenv";
dotenv.config();

// --- RPC Connection ---
const connection = new Connection(
  `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`
);

// --- Known DEX Program IDs ---
const PROGRAM_IDS = {
  raydium: "RVKd61ztZW9doMjTtzZ6xkbYdTLw9jNRkNUiKaJ4NBk",
  pumpswap: "pumpp9XiDs4qiXxyPbv9n74c7Rk4PDAZVytXyiPnUck",
  meteora: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", // DLMM Program
};

// --- Raydium Pool Layout ---
const RAYDIUM_LAYOUT = borsh.struct([
  borsh.publicKey("ammAuthority"),
  borsh.publicKey("baseVault"),
  borsh.publicKey("quoteVault"),
]);

// --- PumpSwap Pool Layout ---
const PUMPSWAP_LAYOUT = borsh.struct([
  borsh.publicKey("bondingAuthority"),
  borsh.publicKey("baseVault"),
  borsh.publicKey("quoteVault"),
]);

// --- Meteora Pool Layout (simplified) ---
const METEORA_LAYOUT = borsh.struct([
  borsh.publicKey("poolAuthority"),
  borsh.publicKey("tokenVaultA"),
  borsh.publicKey("tokenVaultB"),
]);

// --- Parse Raydium ---
async function parseRaydium(poolAddress) {
  const info = await connection.getAccountInfo(new PublicKey(poolAddress));
  if (!info) throw new Error("❌ Raydium pool state not found");
  const decoded = RAYDIUM_LAYOUT.decode(info.data);
  return {
    programId: PROGRAM_IDS.raydium,
    authority: decoded.ammAuthority.toBase58(),
    vaultA: decoded.baseVault.toBase58(),
    vaultB: decoded.quoteVault.toBase58(),
  };
}

// --- Parse PumpSwap ---
async function parsePumpSwap(poolAddress) {
  const info = await connection.getAccountInfo(new PublicKey(poolAddress));
  if (!info) throw new Error("❌ PumpSwap bonding state not found");
  const decoded = PUMPSWAP_LAYOUT.decode(info.data);
  return {
    programId: PROGRAM_IDS.pumpswap,
    authority: decoded.bondingAuthority.toBase58(),
    vaultA: decoded.baseVault.toBase58(),
    vaultB: decoded.quoteVault.toBase58(),
  };
}

// --- Parse Meteora ---
async function parseMeteora(poolAddress) {
  const info = await connection.getAccountInfo(new PublicKey(poolAddress));
  if (!info) throw new Error("❌ Meteora pool state not found");
  const decoded = METEORA_LAYOUT.decode(info.data);
  return {
    programId: PROGRAM_IDS.meteora,
    authority: decoded.poolAuthority.toBase58(),
    vaultA: decoded.tokenVaultA.toBase58(),
    vaultB: decoded.tokenVaultB.toBase58(),
  };
}

// --- Main Unified Resolver ---
export async function resolveRelatedAddress(tokenMint) {
  console.log(`🔍 [Resolver] Resolving best pool for mint: ${tokenMint}`);

  const url = `https://api.dexscreener.com/token-pairs/v1/solana/${tokenMint}`;
  console.log(`🔗 [Resolver] Fetching: ${url}`);
  const res = await fetch(url);
  const raw = await res.json();
  const pairs = Array.isArray(raw) ? raw : (raw.pairs ?? []);

  console.log(`📦 [Resolver] Found ${pairs.length} pairs`);

  const TARGET_DEX = ["raydium", "pumpswap", "meteora"];
  const trusted = pairs.filter(
    (p) => p?.dexId && TARGET_DEX.includes(p.dexId.toLowerCase()),
  );

  trusted.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));

  if (!trusted[0]) {
    throw new Error(`❌ [Resolver] No trusted pool found for ${tokenMint}`);
  }

  const best = trusted[0];
  console.log(
    `🎯 [Resolver] Selected Pair: ${best.pairAddress} (${best.dexId})`,
  );

  const dexId = best.dexId.toLowerCase();
  let extra = {};

  if (dexId === "raydium") {
    extra = await parseRaydium(best.pairAddress);
  } else if (dexId === "pumpswap") {
    extra = await parsePumpSwap(best.pairAddress);
  } else if (dexId === "meteora") {
    extra = await parseMeteora(best.pairAddress);
  } else {
    throw new Error(`❌ [Resolver] Unsupported DEX: ${dexId}`);
  }

  return {
    pairAddress: best.pairAddress,
    dexId: dexId,
    baseToken: best.baseToken,
    quoteToken: best.quoteToken,
    liquidity: best.liquidity,
    ...extra, // programId, authority, vaultA, vaultB
  };
}

// --- Optional: CLI for quick test ---
if (import.meta.url === process.argv[1]) {
  const mint = process.argv[2];
  if (!mint) {
    console.error("Usage: node resolveRelatedAddress.js <MINT>");
    process.exit(1);
  }

  console.log(`🚀 CLI Test: resolving ${mint}`);

  resolveRelatedAddress(mint)
    .then((res) => {
      console.log("✅ Resolved Result:");
      console.dir(res, { depth: null });
    })
    .catch((err) => {
      console.error(`❌ Error: ${err.message}`);
      console.error(err.stack);
    });
}
