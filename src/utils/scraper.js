// src/utils/scraper.js

export async function scrapeTweets(page) {
  return await page.evaluate(() => {
    const parseCount = (text) => {
      if (!text) return 0;
      if (text.includes("K"))
        return Math.round(parseFloat(text.replace("K", "")) * 1000);
      if (text.includes("M"))
        return Math.round(parseFloat(text.replace("M", "")) * 1000000);
      return parseInt(text.replace(/,/g, ""), 10);
    };

    const findDeepestSpanText = (element) => {
      if (!element) return "0";
      const span =
        element.querySelector("span span span") ||
        element.querySelector("span span") ||
        element.querySelector("span");
      return span ? span.innerText.trim() : "0";
    };

    return Array.from(document.querySelectorAll("article"))
      .map((el, index) => {
        const timeEl = el.querySelector("time");
        if (!timeEl) return null;

        const time = timeEl.getAttribute("datetime");
        const href = timeEl.parentElement?.getAttribute("href") || "";
        const tweetId = href.split("/").pop();
        const tweeter = href.split("/")[1] || "";

        const possibleText =
          el.querySelector("div[lang]")?.innerText.trim() ||
          el.querySelector('div[dir="auto"]')?.innerText.trim() ||
          Array.from(el.querySelectorAll("span"))
            .map((s) => s.innerText.trim())
            .filter((t) => t && t.length > 4 && !t.match(/^\d+$/))
            .join(" ") ||
          "";

        const text = possibleText.slice(0, 500);

        const repliesButton = el.querySelector('button[data-testid="reply"]');
        const retweetsButton = el.querySelector(
          'button[data-testid="retweet"]',
        );
        const likesButton =
          el.querySelector('button[data-testid="like"]') ||
          el.querySelector('button[data-testid="unlike"]');
        const viewsLink = el.querySelector('a[aria-label*="views"]');

        const replies = parseCount(findDeepestSpanText(repliesButton));
        const retweets = parseCount(findDeepestSpanText(retweetsButton));
        const likes = parseCount(findDeepestSpanText(likesButton));
        const views = parseCount(findDeepestSpanText(viewsLink));
        const isVerified = !!el.querySelector('[data-testid="icon-verified"]');

        return {
          statusLink: `https://x.com${href}`,
          tweetId,
          tweeter,
          textContent: text,
          datetime: time,
          replies,
          retweets,
          likes,
          views,
          isVerified,
          tweetNumber: index + 1,
          retweeter: null,
        };
      })
      .filter((t) => t && t.tweetId);
  });
}
