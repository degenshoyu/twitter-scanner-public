import { searchTwitter } from "./searchTweets.js";
import { logWithTimestamp } from "../utils/utils.js";

export async function batchSearchTwitter({
  screen_name,
  keyword,
  start_date,
  end_date,
  tweetsCollection,
  jobsCollection,
  job_id,
}) {
  const resultsSummary = [];

  for (const name of screen_name) {
    try {
      logWithTimestamp(
        `🚀 Searching for @${name} with keywords: ${keyword.join(", ")}`,
        job_id
      );

      const { tweets, tweetIds } = await searchTwitter(
        { screen_name: name, keyword, start_date, end_date },
        tweetsCollection,
        jobsCollection,
        job_id,
      );

      resultsSummary.push({
        screen_name: name,
        tweets_collected: tweetIds.length,
        success: true,
      });
    } catch (err) {
      console.error(`❌ [job ${job_id}] Error searching @${name}:`, err.message);
      resultsSummary.push({
        screen_name: name,
        tweets_collected: 0,
        success: false,
        error: err.message,
      });
    }
  }

  return resultsSummary;
}
