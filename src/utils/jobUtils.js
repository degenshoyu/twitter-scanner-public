import { v4 as uuidv4 } from "uuid";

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

