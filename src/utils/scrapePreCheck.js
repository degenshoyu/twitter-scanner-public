export async function preparePageForScraping(page, screen_name, job_id) {
  const pageTitle = await page.title();
  const bodyText = await page.evaluate(() => document.body.innerText);

  if (
    pageTitle.includes("Login") ||
    bodyText.includes("Sign up") ||
    bodyText.includes("Join today") ||
    bodyText.includes("captcha") ||
    bodyText.includes("Access Denied")
  ) {
    throw new Error("Login page or access denied or CAPTCHA triggered.");
  }

  try {
    await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll("span"));
      btns.forEach((btn) => {
        if (
          btn.innerText.includes("Accept all cookies") ||
          btn.innerText.includes("Not now")
        ) {
          btn.click();
        }
      });
    });
  } catch (err) {
    logWithTimestamp("No popup to close.", job_id);
  }

  const emptyStateFound = await page
    .waitForSelector('[data-testid="emptyState"]', { timeout: 2000 })
    .then(() => true)
    .catch(() => false);

  if (emptyStateFound) {
    logWithTimestamp(`🛑 No tweets found for @${screen_name}`, job_id);
  }
}
