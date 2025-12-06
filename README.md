# Twitter Scanner
Node.js + Puppeteer based backend service for scanning public data from **X (Twitter)**

**This service powers:**
- Fetching a list of Tweets based on **Keyword + Twitter Username**
- Fetching a list of Retweeters based on Tweet ID
- Fetching basic user profile based on Twitter Username or UID
- Fetching a tweet by tweet ID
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

## 2. Tech Stack

- **Runtime**: Node.js (ESM modules)
- **Framework**: Express 5
- **Database**: MongoDB (official Node driver)
- **Browser automation**: Puppeteer + puppeteer-extra + stealth plugin
- **Auth**: JWT (jsonwebtoke​n) + wallet-based API user registration
- **Docs**: Swagger (swagger-jsdoc + swagger-ui-express)
- **Messaging / Notifications**: node-telegram-bot-api (optional)
- **Scheduling / Concurrency**: `p-limit`, job queue via Mongo + `setImmediate`

---

## 3. Get Started

### 3.1 Requirements

- Node.js 18+
- MongoDB (e.g. MongoDB Atlas)
- At least one valid Twitter/X login cookies file (exported from your own browser)

Optional:

- Proxy server (e.g. Decodo, Bright Data)
- Telegram bot token (if enabling live watcher)

---

### 3.2 Install Dependencies

```bash
npm install
```

---

### 3.3 Add Environment Variables

Create `.env.api` by `cp .env.api.example .env.api` in the project root:
```
API_SECRET_TOKEN=123456789
MONGO_URI=mongodb://localhost:27017
ENABLE_MONGO_LOG=true
USE_BROWSER_POOL=true
BROWSER_POOL_SIZE=2
MAX_PAGES_PER_BROWSER=1
MAX_WAIT_QUEUE=50
MAX_WAIT_MS=600000
AUTO_RESTART_TIMEOUT_MS=300000
ENABLE_LIVE_WATCHER=false
DUMP_HTML=false
```

(Optional) Create `.env.proxy`:
```
HTTP_PROXY=http://user:pass@host:port
```

---

### 3.4 Add Cookies

Place one or more cookie JSON files in:
```
src/cookies/
```

File example:
```
src/cookies/cookies_main.json
```
> Format must match Chrome DevTools’ "Export cookies" JSON.

---

### 3.5 Run the Server with Docker
```
docker build -t tw-scanner:latest .
docker-compose up -d
```

---

## 4. How to Use the API

Once your server is running (via Docker or Node), you can start making requests to:
```
http://localhost:3000
```

Swagger docs are available at:
```
http://localhost:3000/docs
```

Most endpoints follow this pattern:

- You **submit a job** (e.g., search, retweeters, tweet-by-id)
- Server returns a **job_id**
- You poll `/job/{job_id}` until status = `"done"`

---

### 4.1 Search Tweets

**Endpoint**

```
POST /search
```
**Example Request**

```bash
curl -X POST http://localhost:3000/search \
  -H "Content-Type: application/json" \
  -d '{
    "screen_name": "elonmusk",
    "keyword": ["bitcoin"],
    "start_date": "2025-01-01",
    "end_date": "2025-01-05"
  }'
```
**Example Response**
```
{
  "success": true,
  "job_id": "search_173234234_xxxxxx"
}
```

### 4.2 Get Job result

**Endpoint**
```
GET /job/{job_id}
```
**Example Request**

```bash
curl http://localhost:3000/job/search_173234234_xxxxxx
```
**Example Response**
```
{
  "job_id": "search_xxx",
  "status": "done",
  "tweets": [
    {
      "tweetId": "12345",
      "text": "...",
      "screenName": "elonmusk",
      "likes": 123,
      "retweets": 12,
      "views": 9999
    }
  ]
}
```
