// fetchWithRetry.js
import fetch from "node-fetch";
import { HttpsProxyAgent } from "https-proxy-agent";

export async function fetchWithRetry(
  url,
  options = {},
  retries = 3,
  timeoutMs = 10000,
) {
  const proxy = process.env.HTTP_PROXY;

  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeoutMs);

    const agent = proxy ? new HttpsProxyAgent(proxy) : undefined;

    try {
      if (proxy) {
        const ipRes = await fetch("https://api.ipify.org?format=json", { agent });
        const ipJson = await ipRes.json();
        console.log(`🌐 Using proxy: ${proxy}`);
        console.log(`📡 Current proxy IP: ${ipJson.ip}`);
      }

      const res = await fetch(url, {
        ...options,
        agent,
        signal: controller.signal,
      });

      clearTimeout(id);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      clearTimeout(id);
      console.error(`❌ Attempt ${attempt} failed: ${err}`);
      if (attempt === retries) throw err;
      const backoff = 2000 * attempt;
      console.log(`⏳ Retrying in ${backoff}ms...`);
      await new Promise((r) => setTimeout(r, backoff));
    }
  }
}
