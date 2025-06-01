// src/utils/PuppeteerPoolManager.js
import puppeteer from "puppeteer-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import fs from "fs/promises";
import path from "path";
import { logWithTimestamp } from "./utils.js";
import {
  pickCookieFile,
  markCookieInvalid,
  getCookieStats,
} from "./cookieManager.js";

puppeteer.use(StealthPlugin());

const POOL_SIZE = parseInt(process.env.BROWSER_POOL_SIZE || "3");
const MAX_PAGES_PER_BROWSER = 1;

const proxyServer = process.env.HTTP_PROXY || null;

const MAX_WAIT_QUEUE = parseInt(process.env.MAX_WAIT_QUEUE || "50");
const MAX_WAIT_MS = parseInt(process.env.MAX_WAIT_MS || "60000");
const pendingRequests = [];

const browserPool = [];
let pageCounter = 0;

async function createBrowserInstance() {
  const args = ["--no-sandbox", "--disable-setuid-sandbox"];
  if (proxyServer) {
    const proxyUrl = new URL(proxyServer);
    args.push(`--proxy-server=${proxyUrl.hostname}:${proxyUrl.port}`);
  }

  const browser = await puppeteer.launch({
    headless: "new",
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-zygote",
      "--disable-blink-features=AutomationControlled",
      "--start-maximized",
      "--disable-infobars",
      ...args,
    ],
  });

  return browser;
}

export async function initPool() {
  logWithTimestamp(`🛠️ Initializing Puppeteer pool with size ${POOL_SIZE}`);
  for (let i = 0; i < POOL_SIZE; i++) {
    const browser = await createBrowserInstance();
    browserPool.push({
      browser,
      pagesInUse: 0,
      lastUsedJobId: null,
      lastAssignedAt: null,
      startedAt: Date.now(),
    });
  }
}

export async function getPage(jobId = null) {
  const indices = Array.from(browserPool.keys());
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  for (const i of indices) {
    const b = browserPool[i];
    if (b.pagesInUse < MAX_PAGES_PER_BROWSER) {
      const page = await b.browser.newPage();

      if (proxyServer?.includes("@")) {
        const proxyUrl = new URL(proxyServer);
        try {
          await page.authenticate({
            username: proxyUrl.username,
            password: proxyUrl.password,
          });
          logWithTimestamp(`🔐 Proxy authenticated successfully.`, jobId);
        } catch (err) {
          logWithTimestamp(
            `❌ Proxy authentication failed: ${err.message}`,
            jobId,
          );
          throw err;
        }
      }

      b.pagesInUse++;
      b.lastUsedJobId = jobId;
      b.lastAssignedAt = Date.now();

      const cookiesPath = await pickCookieFile();

      try {
        const cookies = JSON.parse(await fs.readFile(cookiesPath, "utf-8"));
        await page.setCookie(...cookies);
        logWithTimestamp(`📄 Page allocated from pool. [browser ${i}]`, jobId);
        logWithTimestamp(`🍪 Using cookies from: ${cookiesPath}`, jobId);

        b.lastUsedCookie = cookiesPath;

        try {
          const ipInfo = await page.evaluate(async () => {
            const res = await fetch("https://api.ipify.org?format=json");
            return await res.json();
          });
          logWithTimestamp(`🌐 Current IP: ${ipInfo.ip}`, jobId);
        } catch (e) {
          logWithTimestamp(`⚠️ Failed to fetch current IP`, jobId);
        }
      } catch (err) {
        markCookieInvalid(cookiesPath);
        throw err;
      }

      return { page, release: () => releasePage(i) };
    }
  }

  throw new Error("⚠️ No available browser instance in pool.");
}

function releasePage(index) {
  if (browserPool[index]) {
    browserPool[index].pagesInUse--;
    logWithTimestamp(`♻️ Page released to pool. [browser ${index}]`);

    if (pendingRequests.length > 0) {
      const req = pendingRequests.shift();
      req.resolve();
    }
  }
}

export async function shutdownPool() {
  for (const { browser } of browserPool) {
    await browser.close();
  }
  logWithTimestamp("🛑 Puppeteer pool shut down.");
}

export async function usePage(jobId, callback) {
  const { page, release } = await getPage(jobId);
  try {
    return await callback(page);
  } catch (err) {
    throw err;
  } finally {
    try {
      await page.close();
    } catch (e) {}
    release();
  }
}

export function getPoolStatus() {
  return {
    pool_size: browserPool.length,
    pending_requests: pendingRequests.length,
    pending_jobs: pendingRequests.map((r) => ({
      jobId: r.jobId || null,
    })),
    status: browserPool.map((b, index) => ({
      browserIndex: index,
      inUse: b.pagesInUse,
      available: MAX_PAGES_PER_BROWSER - b.pagesInUse,
      lastUsedJobId: b.lastUsedJobId || null,
      lastAssignedAt: b.lastAssignedAt
        ? new Date(b.lastAssignedAt).toISOString()
        : null,
      uptimeSeconds: Math.floor((Date.now() - b.startedAt) / 1000),
      lastUsedCookie: b.lastUsedCookie || null,
    })),
    cookie_stats: getCookieStats(),
  };
}

export async function getPageWithQueue(jobId = null) {
  try {
    return await getPage(jobId);
  } catch (err) {
    if (!err.message.includes("No available browser instance")) throw err;
  }

  if (pendingRequests.length >= MAX_WAIT_QUEUE) {
    throw new Error("🚨 Browser pool wait queue overflow.");
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      const idx = pendingRequests.findIndex((r) => r.resolve === resolve);
      if (idx !== -1) pendingRequests.splice(idx, 1);
      reject(new Error("⏳ Timeout waiting for browser instance in pool."));
    }, MAX_WAIT_MS);

    pendingRequests.push({
      resolve: async () => {
        clearTimeout(timeout);
        try {
          const res = await getPage(jobId);
          resolve(res);
        } catch (e) {
          reject(e);
        }
      },
      jobId,
    });
  });
}

export async function usePageWithQueue(jobId, fn) {
  const { page, release } = await getPageWithQueue(jobId);

  try {
    return await fn(page);
  } finally {
    try {
      await page.close();
    } catch (e) {}
    release();
  }
}
