import { v4 as uuidv4 } from "uuid";
import { MongoClient } from "mongodb";

const client = new MongoClient(process.env.MONGO_URI);
await client.connect();
const db = client.db("twscanner");

export async function getDb() {
  return db;
}

export async function createNewJob({ type, params, jobsCollection }) {
  const job_id = `${type}_${Date.now()}_${uuidv4()}`;
  const job_doc = {
    job_id,
    type,
    status: "queued",
    params,
    created_at: new Date(),
  };
  await jobsCollection.insertOne(job_doc);
  return { job_id, job_doc };
}

export async function createOrReuseJob({ type, params, jobsCollection }) {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const existingJob = await jobsCollection.findOne({
    type,
    "params.screen_name": params.screen_name,
    "params.keyword": params.keyword,
    "params.start_date": params.start_date,
    "params.end_date": params.end_date,
    created_at: { $gt: oneHourAgo },
    status: { $in: ["completed", "processing"] },
  });

  if (existingJob) {
    return {
      job_id: existingJob.job_id,
      reused: true,
      job_doc: existingJob,
    };
  }

  const job_id = `${type}_${Date.now()}_${uuidv4()}`;
  const job_doc = {
    job_id,
    type,
    status: "queued",
    params,
    created_at: new Date(),
  };

  await jobsCollection.insertOne(job_doc);

  return {
    job_id,
    reused: false,
    job_doc,
  };
}

export async function markJobFailed(jobId, reason, jobsCollection) {
  return await jobsCollection.updateOne(
    { job_id: jobId },
    {
      $set: {
        status: "failed",
        failed_at: new Date(),
        fail_reason: reason || "unknown",
      },
    }
  );
}
