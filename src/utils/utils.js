export function logWithTimestamp(message) {
  const now = new Date().toISOString();
  console.log(`[${now}] ${message}`);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildSearchUrl({
  screen_name,
  keyword,
  start_date,
  end_date,
  useLive = true,
}) {
  const keywordsQuery = Array.isArray(keyword)
    ? `(${keyword.join(" OR ")})`
    : keyword;

  let q = `${keywordsQuery} (from:${screen_name}) since:${start_date} until:${end_date} -filter:replies`;

  const encoded = encodeURIComponent(q);
  let url = `https://x.com/search?q=${encoded}&src=typed_query`;
  if (useLive) url += "&f=live";
  return url;
}

