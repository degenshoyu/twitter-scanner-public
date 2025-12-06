# Twitter Scanner
Node.js + Puppeteer based backend service for scanning public data from **X (Twitter)**

This service powers:
- Keyword + account based tweet search
- Retweeter list extraction by tweet ID
- Single tweet fetch by ID
- User timeline fetch + basic user profile enrichment
- Job-based asynchronous API with MongoDB persistence
- Puppeteer browser pool with cookie rotation & proxy support
- (Optional) Telegram live watcher for continuous monitoring
- Solana token historical price helper (via GeckoTerminal-style OHLCV API)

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

