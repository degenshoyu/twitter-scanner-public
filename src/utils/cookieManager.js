import fs from "fs/promises";
import path from "path";

const COOKIE_DIR = "./src/cookies/";
const usageMap = {};
const failMap = {};

export async function getAllCookiesFiles() {
  const files = await fs.readdir(COOKIE_DIR);
  return files.filter((f) => f.startsWith("cookies_") && f.endsWith(".json"));
}

function weightedRandom(items) {
  const maxUsage = Math.max(...items.map((i) => i.usage || 0), 1);

  const weights = items.map((i) => {
    const failPenalty = (i.fail || 0) * 5;
    return Math.max(1, maxUsage + 1 - (i.usage || 0) - failPenalty);
  });

  const total = weights.reduce((a, b) => a + b, 0);
  const r = Math.random() * total;

  let acc = 0;
  for (let i = 0; i < items.length; i++) {
    acc += weights[i];
    if (r < acc) return items[i];
  }
  return items[items.length - 1];
}

export async function pickCookieFile() {
  const files = await getAllCookiesFiles();
  const candidates = files.map((f) => ({
    name: f,
    usage: usageMap[f] || 0,
    fail: failMap[f] || 0,
  }));

  const picked = weightedRandom(candidates);
  usageMap[picked.name] = (usageMap[picked.name] || 0) + 1;
  return path.join(COOKIE_DIR, picked.name);
}

export function markCookieInvalid(cookiesPath) {
  const name = path.basename(cookiesPath);
  failMap[name] = (failMap[name] || 0) + 1;
}

export function getCookieStats() {
  return Object.keys(usageMap).map((name) => ({
    name,
    usage: usageMap[name] || 0,
    fail: failMap[name] || 0,
  }));
}

