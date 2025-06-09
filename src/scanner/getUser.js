import { getPageWithQueue } from "../utils/puppeteerPoolManager.js";
import { logWithTimestamp } from "../utils/utils.js";
import { isTransientPuppeteerError } from "../utils/puppeteerErrorUtils.js";

export async function getUserInfoByUsername(page, screen_name, job_id = null) {
  try {
    const url = `https://x.com/${screen_name}`;
    logWithTimestamp(`👤 Opening user profile: ${url}`, job_id);
    await page.goto(url, { waitUntil: "networkidle2", timeout: 60000 });

    const result = await page.evaluate(() => {
      const script = document.querySelector(
        'script[data-testid="UserProfileSchema-test"]',
      );
      if (!script) return null;
      try {
        const json = JSON.parse(script.textContent);
        const user = json.mainEntity;
        return {
          twitter_id: user.identifier,
          screen_name: user.url
            ?.replace("https://x.com/", "")
            ?.replace("/", ""),
          nick_name: user.givenName || null,
          description: user.description || null,
          image: user.image?.contentUrl || null,
          thumbnail: user.image?.thumbnailUrl || null,
          followers:
            user.interactionStatistic?.find((i) => i.name === "Follows")
              ?.userInteractionCount || null,
          followings:
            user.interactionStatistic?.find((i) => i.name === "Friends")
              ?.userInteractionCount || null,
          tweets:
            user.interactionStatistic?.find((i) => i.name === "Tweets")
              ?.userInteractionCount || null,
          dateCreated: json.dateCreated || null,
        };
      } catch (e) {
        return null;
      }
    });

    if (!result) throw new Error("Failed to extract user info from page");
    logWithTimestamp(`✅ Extracted info for @${screen_name}`, job_id);
    return result;
  } catch (err) {
    logWithTimestamp(
      `❌ Failed to get user info for @${screen_name}: ${err.message}`,
      job_id,
    );
    if (isTransientPuppeteerError(err)) throw err;
    return null;
  }
}
