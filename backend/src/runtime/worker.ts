import '../env.js';
import logger from '../logger.js';
import {
  requireDistributedRuntimeConfig,
  getAssessmentMode,
} from './assessmentMode.js';
import { runIbmArtifactWorker, runAiTargetWorker, runStubWorker } from './queueRuntime.js';
import { parseWorkerModelCapabilities } from '../ai/providerRegistry.js';

const kind = (process.env.WORKER_KIND ?? '').trim();
if (kind !== 'ibm' && kind !== 'ai') {
  throw new Error('WORKER_KIND must be "ibm" or "ai".');
}

if (getAssessmentMode() !== 'distributed') {
  throw new Error('Worker startup requires ASSESSMENT_MODE=distributed.');
}

const { redisUrl, internalToken } =
  requireDistributedRuntimeConfig();
const workerInstanceId =
  process.env.WORKER_INSTANCE_ID?.trim() ||
  `${kind}-worker-${process.env.HOSTNAME?.trim() || process.pid}`;
const backendUrl =
  process.env.BACKEND_INTERNAL_URL?.trim() ||
  'http://backend:3001';
const concurrency = Number.parseInt(
  kind === 'ibm'
    ? process.env.IBM_WORKER_CONCURRENCY ?? '1'
    : process.env.AI_WORKER_CONCURRENCY ?? '1',
  10,
);
if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 10) {
  throw new Error('Worker concurrency must be an integer from 1 through 10.');
}

const aiModelCapabilities =
  kind === 'ai'
    ? parseWorkerModelCapabilities(process.env.AI_WORKER_MODEL_IDS)
    : [];

const worker = kind === 'ibm'
  ? await runIbmArtifactWorker({
      redisUrl,
      kind,
      backendUrl,
      internalToken,
      workerInstanceId,
      concurrency,
      aiModelCapabilities,
    })
  : await runAiTargetWorker({
      redisUrl,
      kind,
      backendUrl,
      internalToken,
      workerInstanceId,
      concurrency,
      aiModelCapabilities,
    });

let stopping = false;
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ workerInstanceId, kind, signal }, 'Stopping stub worker');
  await worker.close();
}

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});
process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});
