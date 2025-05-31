// src/utils/PuppeteerPoolManager.js
import puppeteer from "puppeteer-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import fs from "fs/promises";
import path from "path";
import { logWithTimestamp } from "./utils.js";
import { pickCookieFile, markCookieInvalid } from "./cookieManager.js";

puppeteer.use(StealthPlugin());

const POOL_SIZE = parseInt(process.env.BROWSER_POOL_SIZE || "3");
const MAX_PAGES_PER_BROWSER = 1;

const proxyServer = process.env.HTTP_PROXY || null;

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
    browserPool.push({ browser, pagesInUse: 0 });
  }
}

export async function getPage(jobId = null) {
  for (let i = 0; i < browserPool.length; i++) {
    const b = browserPool[i];
    if (b.pagesInUse < MAX_PAGES_PER_BROWSER) {
      const page = await b.browser.newPage();
      b.pagesInUse++;
      const cookiesPath = await pickCookieFile();

      try {
        const cookies = JSON.parse(await fs.readFile(cookiesPath, "utf-8"));
        await page.setCookie(...cookies);
        logWithTimestamp(`📄 Page allocated from pool. [browser ${i}]`, jobId);
      } catch (err) {
        markCookieInvalid(cookiesPath);
        throw err;
      }

      if (proxyServer?.includes("@")) {
        const proxyUrl = new URL(proxyServer);
        await page.authenticate({
          username: proxyUrl.username,
          password: proxyUrl.password,
        });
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
  }
}

export async function shutdownPool() {
  for (const { browser } of browserPool) {
    await browser.close();
  }
  logWithTimestamp("🛑 Puppeteer pool shut down.");
}
