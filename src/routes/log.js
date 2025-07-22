// src/routes/log.js
import express from "express";
import { getLogsCollection } from "../utils/logger.js";

export default function createLogRouter(jwtLimiter) {
  const router = express.Router();

  /**
   * @swagger
   * /logs:
   *   get:
   *     summary: Get logs by job_id
   *     tags: [Log]
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - name: job_id
   *         in: query
   *         required: true
   *         schema:
   *           type: string
   *       - name: limit
   *         in: query
   *         required: false
   *         schema:
   *           type: integer
   *           default: 50
   *     responses:
   *       200:
   *         description: Logs fetched successfully
   *       400:
   *         description: Missing job_id
   *       401:
   *         description: Unauthorized
   *       500:
   *         description: Internal Server Error
   */

  router.get("/logs", jwtLimiter, async (req, res) => {
    const { job_id, limit = 50 } = req.query;

    if (!job_id) {
      return res.status(400).json({ error: "Missing job_id" });
    }

    try {
      const logsCollection = getLogsCollection();
      const logs = await logsCollection
        .find({ job_id })
        .sort({ timestamp: -1 })
        .limit(parseInt(limit))
        .toArray();

      res.json({ job_id, count: logs.length, logs });
    } catch (err) {
      console.error("❌ Error fetching logs:", err);
      res.status(500).json({ error: "Internal Server Error" });
    }
  });

  return router;
}
