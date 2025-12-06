<div align="center">

# Twitter Scanner

🌐 Languages: [English](README.md) | [简体中文](README_CN.md)

### **高性能 X/Twitter 数据抓取引擎：支持 Puppeteer、多代理轮换、浏览器池与异步任务队列**

一个用于抓取 Twitter/X 公共数据，比如推文、转推者、用户资料、时间线等的后端服务。
底层采用可扩展的 Puppeteer 浏览器池、MongoDB 持久化和异步任务队列处理。

<br/>

[![Node.js](https://img.shields.io/badge/Node.js-18+-green?style=for-the-badge&logo=node.js)](https://nodejs.org/)
[![Puppeteer](https://img.shields.io/badge/Powered_by-Puppeteer-orange?style=for-the-badge&logo=googlechrome)](https://pptr.dev/)
[![MongoDB](https://img.shields.io/badge/Database-MongoDB-darkgreen?style=for-the-badge&logo=mongodb)](https://www.mongodb.com/)
[![Docker](https://img.shields.io/badge/Docker-Ready-blue?style=for-the-badge&logo=docker)](https://www.docker.com/)
[![License](https://img.shields.io/badge/License-MIT-black?style=for-the-badge)](LICENSE)

<br/>

</div>

**功能特性**
- 基于 **关键词 + 用户名** 的推文搜索
- 基于 Tweet ID 的 **转推者抓取**
- 获取用户 **基本资料** / **时间线**
- Puppeteer 浏览器池
- Cookie + 代理轮换
- 基于 MongoDB 的异步任务队列
- 可选 **Telegram 实时监听器**
- 内置 API 测试页面 (`public/test.html`)

> ⚠️ **重要免责声明（Disclamer）**
>
> 本项目仅用于 **研究、教育与个人实验**。
>
> 其运行方式为自动化控制用户自己的浏览器，不会绕过登录认证、不访问私有接口，也不会以非普通用户的规模抓取数据。
>
> 使用者必须确保自身的使用行为符合：
> - Twitter/X 官方服务条款
> - 当地法律法规
> - 任何适用的数据访问或自动化规定
>
> 本项目**不是**官方 Twitter/X API 的替代品，不应用于商业级、高频或生产级的数据抓取。

---

## 1. 项目概述

本后端提供一套 REST API（附 Swagger 文档），主要能力包括：

### **1）提交扫描任务**
- 推文搜索：`/search`、`/search/max`、`/search/early`、`/search/speed`
- 扫描转推者：`/job/retweeters`、`/job/retweeters/by-id`
- 获取单条推文：`/tweet/by-id`
- 获取用户时间线：`/user/timeline`
- 批量获取用户资料：`/user/by-username`
- Solana 代币价格：`/price`

### **2）查询任务状态**
- `/job/{jobId}` 查看任务是否 `queued / processing / done / failed`
- 完成后可取得推文、转推者、价格等数据

### **3）系统状态 / 日志**
- `/logs?job_id=...`
- `/status` / `/pool/status`

### **4）身份认证（API Key）**
- `/api/request-key` 注册 API 用户
- `/api/user-status` 查看配额
- 所有付费 / 敏感接口默认使用 JWT 认证

在内部实现上，服务具备以下组件：

- 使用 **MongoDB 数据库**（库名`twscanner`），并包含以下集合：
  - `jobs` – 存储任务的元数据与执行状态
  - `tweets` – 存储推文内容及其指标
  - `users` – 存储用户资料快照与时间线相关数据
  - `logs` – 以结构化格式记录系统日志 (`utils/logger.js`)
  - 以及存放在 `solanaPrice/*` 中的与价格相关的集合

- 使用 **Puppeteer 浏览器池** (`src/utils/puppeteerPoolManager.js`) 来：
  - 在不同任务 (job) 间复用浏览器实例
  - 轮换存放于 `./src/cookies/`的登录 Cookie
  - 根据需要通过 `HTTP_PROXY` 使用代理服务器
  - 实现 watchdog 监控与自动重启机制，用于处理崩溃 / CAPTCHA 等异常情况

- 提供一个可选的 **Telegram 实时监听器** (`src/telegram/entry.js`)，其功能包括：
  - 轮询监听指定的 X（Twitter）账户
  - 在内部调用相同的扫描 API
  - 一旦发现新推文，即向 Telegram 用户或群组推送通知

---

## 2. 技术栈

- **运行时环境**: Node.js (ESM modules)
- **Web 框架**: Express 5
- **数据库**: MongoDB (official Node driver)
- **浏览器自动化**: Puppeteer + puppeteer-extra + stealth plugin
- **身份认证**: JWT (jsonwebtoke​n) + wallet-based API user registration
- **接口文档**: Swagger (swagger-jsdoc + swagger-ui-express)
- **消息推送 / 通知**: node-telegram-bot-api (optional)
- **调度与并发控制**: `p-limit`, job queue via Mongo + `setImmediate`

---

## 3. 快速开始

### 3.1 环境需求

- Node.js 18+
- MongoDB (比如 MongoDB Atlas)
- 至少一个 Twitter 登录 Cookie（Chrome 导出）

可选:

- 代理服务器 (比如 Decodo 或者 Bright Data)
- Telegram bot token (如果开启 live watcher)

---

### 3.2 安装依赖

```bash
npm install
```

---

### 3.3 创建配置文件

在项目根目录中，使用 `cp .env.api.example .env.api` 来创建`.env.api`。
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

（可选）代理可放在 `.env.proxy`:
```
HTTP_PROXY=http://user:pass@host:port
```

---

### 3.4 添加登录 Cookies

将 JSON Cookie 放到：
```
src/cookies/
```

文件位置与命名样本：
```
src/cookies/cookies_main.json
```
> 格式为 Chrome DevTools 导出的标准 JSON。

---

### 3.5 使用 Docker 运行
```
docker build -t tw-scanner:latest .
docker-compose up -d
```

---

## 4. API 使用方式

启动后访问 API 根地址：
```
http://localhost:3000
```

Swagger 文档位置如下：
```
http://localhost:3000/docs
```

一般情况下，API 的使用流程遵循以下模式：
- 你必须**提交一个任务** (比如 search, retweeters, tweet-by-id)
- 服务器返回一个 **job_id**
- 你轮询 `/job/{job_id}` 直到 status = `"completed"`

---

### 🔐 身份认证
大多数接口都需要提供 API Token。

请在请求头中加入：
```
-H "Authorization: Bearer YOUR_API_TOKEN"
```

### 4.1 搜索推文

**接口**

```
POST /search
```
**示例请求**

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
**示例响应**
```
{
  "success": true,
  "job_id": "search_173234234_xxxxxx"
}
```

### 4.2 获取任务结果

**接口**
```
GET /job/{job_id}
```
**示例请求**

```bash
curl http://localhost:3000/job/search_173234234_xxxxxx \
  -H "Authorization: Bearer YOUR_API_TOKEN"
```
**示例响应**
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

### 4.3 其他接口

#### 4.3.1 根据 Tweet ID 获取单条推文
```
POST /tweet/by-id
```
```
curl -X POST http://localhost:3000/tweet/by-id \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -d '{"tweet_id": "123456789012345678"}'
```

#### 4.3.2 扫描转推者
```
POST /job/retweeters/by-id
```
```
curl -X POST http://localhost:3000/job/retweeters/by-id \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -d '{"tweet_id": "123456789012345678"}'
```

#### 4.3.3 获取用户资料
```
POST /user/by-username
```
```
curl -X POST http://localhost:3000/user/by-username \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -d '{"usernames":["elonmusk","cz_binance"]}'
```

#### 4.3.4 获取用户时间线
```
POST /user/timeline
```
```
curl -X POST http://localhost:3000/user/timeline \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -d '{"screen_name":"elonmusk","max_tweets":50}'
```

## 5. 在浏览器中测试 API

本项目内置一个 API 测试页面，路径为：
```
public/test.html
```
在服务器启动后，你可以直接在浏览器打开：
```
http://localhost:3000/public/test.html
```

使用该界面，你可以：
- 提交 `/search` 请求
- 轮询 `/job/{job_id}` 获取任务结果
- 实时查看 JSON 应答
- 将结果导出为 CSV
- 测试带 Token 和不带 Token 的接口调用

测试页面的源码位于：
`public/test.html`  （可在仓库中查看完整代码）
