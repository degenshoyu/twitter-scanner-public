# Twitter Scanner
### **High-performance X/Twitter Scraping Engine with Puppeteer, Proxy Rotation, Browser Pool & Job Queue**
A production-tested backend service for collecting public Twitter data — tweets, retweeters, user profiles, timelines — using a scalable Puppeteer browser pool, MongoDB persistence, and asynchronous job processing.

<br/>

[![Node.js](https://img.shields.io/badge/Node.js-18+-green?style=for-the-badge&logo=node.js)](https://nodejs.org/)
[![Puppeteer](https://img.shields.io/badge/Powered_by-Puppeteer-orange?style=for-the-badge&logo=googlechrome)](https://pptr.dev/)
[![MongoDB](https://img.shields.io/badge/Database-MongoDB-darkgreen?style=for-the-badge&logo=mongodb)](https://www.mongodb.com/)
[![Docker](https://img.shields.io/badge/Docker-Ready-blue?style=for-the-badge&logo=docker)](https://www.docker.com/)
[![License](https://img.shields.io/badge/License-MIT-black?style=for-the-badge)](LICENSE)

<br/>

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

### 🔐 Authentication
Most endpoints require an API token.

Include it in the `Authorization` header:
```
-H "Authorization: Bearer YOUR_API_TOKEN"
```

### 4.1 Search Tweets

**Endpoint**

```
POST /search
```
**Example Request**

```bash
curl -X POST http://localhost:3000/search \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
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
curl http://localhost:3000/job/search_173234234_xxxxxx \
  -H "Authorization: Bearer YOUR_API_TOKEN"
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

### 4.3 Other endpoints

#### 4.3.1 Fetch Single Tweet by ID
```
POST /tweet/by-id
```
```
curl -X POST http://localhost:3000/tweet/by-id \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -d '{"tweet_id": "123456789012345678"}'
```

#### 4.3.2 Scan retweeters
```
POST /job/retweeters/by-id
```
```
curl -X POST http://localhost:3000/job/retweeters/by-id \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -d '{"tweet_id": "123456789012345678"}'
```

#### 4.3.3 Fetch User profile
```
POST /user/by-username
```
```
curl -X POST http://localhost:3000/user/by-username \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -d '{"usernames":["elonmusk","cz_binance"]}'
```

#### 4.3.4 Fetch User Timeline
```
POST /user/timeline
```
```
curl -X POST http://localhost:3000/user/timeline \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -d '{"screen_name":"elonmusk","max_tweets":50}'
```

## 5. Test the API in the browser

This project ships with a built-in API tester located at:
```
public/test.html
```
You can open it directly in a browser after starting the server:
```
http://localhost:3000/public/test.html
```

This UI allows you to:

- Submit a `/search`
- Poll `/job/{job_id}`
- View JSON responses in real time
- Export results to CSV
- Test authenticated and unauthenticated endpoints

The test UI source can be found here:
`public/test.html`  (see repo for full code)
