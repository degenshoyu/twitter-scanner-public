// src/routes/pool.js
import express from "express";
import { getPoolStatus } from "../utils/puppeteerPoolManager.js";

/**
 * @swagger
 * /pool/status:
 *   get:
 *     summary: Get current Puppeteer browser pool status
 *     tags: [System]
 *     responses:
 *       200:
 *         description: Pool status fetched
 */
export default function createPoolRouter() {
  const router = express.Router();

  router.get("/status", (req, res) => {
    const status = getPoolStatus();
    res.json({ pool_size: status.length, status });
  });

  return router;
}
