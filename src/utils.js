export function logWithTimestamp(message) {
  const now = new Date().toISOString();
  console.log(`[${now}] ${message}`);
}

export function buildSearchUrl({ screen_name, keyword, start_date, end_date }) {
  let query = `(from:${screen_name}) since:${start_date} until:${end_date} -filter:replies`;

  if (keyword) {
    const keywordsQuery = Array.isArray(keyword)
      ? `(${keyword.join(" OR ")})`
      : keyword;
    query = `${keywordsQuery} ${query}`;
  }

  return `https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query&f=live`;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

