import puppeteer from "puppeteer-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import fs from "fs/promises";
import { pickCookieFile } from "./cookieManager.js";
import { logWithTimestamp } from "./utils.js";
import { getPage } from "./PuppeteerPoolManager.js";

puppeteer.use(StealthPlugin());

export async function launchBrowserWithCookies({
  cookiesPath = null,
  wsEndpoint = null,
  jobId = null,
  usePool = false,
} = {}) {
  if (usePool) {
    const { page, release } = await getPage(jobId);
    return { browser: null, page, release };
  }

  if (!cookiesPath) {
    cookiesPath = await pickCookieFile();
  }

  logWithTimestamp(`🍪 Using cookies from: ${cookiesPath}`, jobId);

  if (wsEndpoint?.startsWith("ws")) {
    const browser = await puppeteer.connect({ browserWSEndpoint: wsEndpoint });
    const page = await browser.newPage();
    return { browser, page };
  }

  const proxyServer = process.env.HTTP_PROXY || null;
  const launchArgs = ["--no-sandbox", "--disable-setuid-sandbox"];
  if (proxyServer) {
    const proxyUrl = new URL(proxyServer);
    launchArgs.push(`--proxy-server=${proxyUrl.hostname}:${proxyUrl.port}`);
  }

  const browser = await puppeteer.launch({ headless: true, args: launchArgs });
  const page = await browser.newPage();

  if (proxyServer?.includes("@")) {
    const proxyUrl = new URL(proxyServer);
    await page.authenticate({
      username: proxyUrl.username,
      password: proxyUrl.password,
    });
  }

  try {
    const cookies = JSON.parse(await fs.readFile(cookiesPath, "utf-8"));
    await page.setCookie(...cookies);
  } catch (err) {
    logWithTimestamp(
      `❌ Failed to load/set cookies from ${cookiesPath}: ${err.message}`,
    );
    throw err;
  }

  return { browser, page };
}
