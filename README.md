# Twitter Scanner
Node.js + Puppeteer based backend service for scanning public data from **X (Twitter)**

**This service powers:**
- **Keyword + Twitter Username** based tweet search
- Retweeter list extraction by tweet ID
- Single tweet fetch by ID
- User timeline fetch + basic user profile enrichment
- Job-based asynchronous API with MongoDB persistence
- Puppeteer browser pool with cookie rotation & proxy support
- (Optional) Telegram live watcher for continuous monitoring

> ⚠️ **Important disclaimer**
>
> This project is intended solely for **research, education, and personal experimentation**.
>
> It operates by automating a **user-controlled browser session** and does **not** bypass authentication, access private endpoints, or scrape data at a scale beyond typical user behavior.
>
> Users are fully responsible for ensuring that their usage complies with:
> - the **Twitter/X Terms of Service**
> - local laws and regulations regarding data access and automation
> - any other applicable platform or legal restrictions
>
> This project is **not** a replacement for the official Twitter/X API and should not be used for commercial, high-volume, or production-grade data extraction.

---

## 1. High-level Overview

The backend exposes a REST API (documented via Swagger) that allows clients to:

1. **Submit scan jobs**  
   - Search tweets by query (`/search`, `/search/max`, `/search/early`, `/search/speed`)
   - Scan retweeters for a given tweet (`/job/retweeters`, `/job/retweeters/by-id`)
   - Fetch a single tweet by ID (`/tweet/by-id`)
   - Fetch a user timeline (`/user/timeline`)
   - Fetch user profiles in batch (`/user/by-username`)
   - Request / update Solana token price snapshots (`/price`)

2. **Poll job status and retrieve results**  
   - `/job/:jobId` returns current status (`queued`, `processing`, `done`, `failed`)  
     and, once finished, returns the stored tweets / retweeter list / price data.

3. **Inspect logs and system health**
   - `/logs` to query structured logs by `job_id`
   - `/status` and `/pool/status` to see service and Puppeteer pool status

4. **Authenticate and manage API users**
   - `/api/request-key` to register an API user by wallet address
   - `/api/user-status` etc. for quota / usage checks
   - JWT-based auth middleware for protecting paid / private endpoints

Internally, the service:

- Uses a **MongoDB** database (`twscanner`) with collections:
  - `jobs` – job metadata and status
  - `tweets` – tweet documents and metrics
  - `users` – user profile snapshots & timeline metadata
  - `logs` – structured logs (via `utils/logger.js`)
  - plus price-related collections inside `solanaPrice/*` helper

- Uses a **Puppeteer browser pool** (`src/utils/puppeteerPoolManager.js`) to:
  - Reuse browser instances across jobs
  - Rotate login cookies stored under `./src/cookies/`
  - Optionally route traffic via `HTTP_PROXY`
  - Implement watchdog + auto-restart to handle crashes / CAPTCHAs

- Provides an optional **Telegram Live Watcher** (`src/telegram/entry.js`) that:
  - Polls configured X accounts
  - Calls the same scan APIs internally
  - Pushes new tweets to Telegram users/groups

---
