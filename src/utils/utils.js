export function logWithTimestamp(message) {
  const now = new Date().toISOString();
  console.log(`[${now}] ${message}`);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildSearchUrl({ screen_name, keyword, start_date, end_date, useLive = true }) {
  let q = "";

  if (keyword && keyword.length > 0) {
    const keywordsQuery = Array.isArray(keyword)
      ? `(${keyword.join(" OR ")})`
      : keyword;

    q += `${keywordsQuery} `;
  }

  q += `(from:${screen_name}) since:${start_date} until:${end_date} -filter:replies`;

  const encoded = encodeURIComponent(q);
  let url = `https://x.com/search?q=${encoded}&src=typed_query`;
  if (useLive) url += "&f=live";
  return url;
}

export async function gotoSafe(page, url, timeout = 25000, retries = 2) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      await page.goto(url, { waitUntil: "networkidle2", timeout });
      return;
    } catch (err) {
      lastErr = err;
      logWithTimestamp(`❌ GOTO attempt ${i + 1} failed: ${err.message}`);
      await sleep(2000 + Math.random() * 2000);
    }
  }
  throw new Error(`GOTO failed after ${retries + 1} tries: ${url}`);
}

