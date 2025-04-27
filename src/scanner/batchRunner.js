import { searchTwitter } from "./searchTweets.js"; 
import { logWithTimestamp } from "../utils.js";

export async function batchSearchTwitter({ screenNames, keywords, startDate, endDate }) {
  const resultsSummary = [];

  for (const screenName of screenNames) {
    try {
      logWithTimestamp(`🚀 Searching for @${screenName} with keywords: ${keywords.join(", ")}`);

      const tweets = await searchTwitter({
        screen_name: screenName,
        keyword: keywords, 
        start_date: startDate,
        end_date: endDate,
      });

      resultsSummary.push({
        screen_name: screenName,
        tweets_collected: tweets.length,
        success: true,
      });
    } catch (err) {
      console.error(`❌ Error searching @${screenName}:`, err.message);
      resultsSummary.push({
        screen_name: screenName,
        tweets_collected: 0,
        success: false,
        error: err.message,
      });
    }
  }

  return resultsSummary; 
}

