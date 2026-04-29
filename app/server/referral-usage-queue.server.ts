import Bottleneck from "bottleneck";
import { Queue, Worker, type JobsOptions } from "bullmq";
import IORedis from "ioredis";
import { billReferralAppUsage } from "./referral-usage-billing.server";

/**
 * Queue strategy:
 * - Preferred: BullMQ + Redis (persistent retries across restarts/instances).
 * - Fallback: in-process Bottleneck for local/dev setups without Redis.
 */
const inProcessLimiter = new Bottleneck({
  maxConcurrent: 1,
  minTime: 250,
});

const BILLING_QUEUE_NAME = "referral-usage-billing";
const BILLING_JOB_NAME = "bill-referral-usage";

const persistentJobOptions: JobsOptions = {
  attempts: 5,
  backoff: {
    type: "exponential",
    delay: 1_000,
  },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

let queue: Queue<{ referralEventId: string }> | null = null;
let worker: Worker<{ referralEventId: string }> | null = null;
let redisConnection: IORedis | null = null;
let initialized = false;

function getRedisUrl(): string | null {
  const raw = process.env.REDIS_URL?.trim();
  if (!raw) return null;
  return raw;
}

function ensureQueueInfra(): void {
  if (initialized) return;
  initialized = true;

  const redisUrl = getRedisUrl();
  if (!redisUrl) {
    console.info(
      "[billing:queue] REDIS_URL not configured; using in-process limiter fallback",
    );
    return;
  }

  redisConnection = new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });

  queue = new Queue(BILLING_QUEUE_NAME, {
    connection: redisConnection,
    defaultJobOptions: persistentJobOptions,
  });

  worker = new Worker<{ referralEventId: string }>(
    BILLING_QUEUE_NAME,
    async (job) => {
      await billReferralAppUsage(job.data.referralEventId);
    },
    {
      connection: redisConnection,
      concurrency: 1,
    },
  );

  worker.on("failed", (job, err) => {
    console.warn(
      "[billing:queue] job failed",
      JSON.stringify({
        jobId: job?.id ?? null,
        referralEventId: job?.data?.referralEventId ?? null,
        message: err?.message ?? "Unknown error",
      }),
    );
  });
}

export async function enqueueReferralAppUsage(
  referralEventId: string,
): Promise<void> {
  ensureQueueInfra();

  if (queue) {
    await queue.add(
      BILLING_JOB_NAME,
      { referralEventId },
      { jobId: `referral:${referralEventId}` },
    );
    return;
  }

  await inProcessLimiter.schedule(() => billReferralAppUsage(referralEventId));
}
