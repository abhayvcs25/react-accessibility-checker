import { createServer } from 'node:http';
import cors from 'cors';
import express from 'express';
import { MAX_BODY_SIZE, PORT, ALLOWED_ORIGINS } from './config.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { analyzeRateLimiter, analyzeSourceRateLimiter, projectIntakeRateLimiter } from './middleware/rateLimit.js';
import analyzeRouter from './routes/analyze.js';
import analyzeSourceRouter from './routes/analyzeSource.js';
import projectIntakeRouter from './routes/projectIntake.js';
import projectIndexRouter from './routes/projectIndex.js';
import { createAnalyzeProjectRouter } from './routes/analyzeProject.js';
import { createAnalysisLifecycleRouter } from './routes/analysisLifecycle.js';
import aiRouter from './routes/ai.js';
import { closeChecker } from './services/checker.js';
import logger from './logger.js';
import { getAssessmentMode, requireDistributedRuntimeConfig } from './runtime/assessmentMode.js';
import { BatchLedger } from './ai/batchLedger.js';
import {
  createQueueRuntime,
  verifyRedisConnection,
  type QueueRuntime,
} from './runtime/queueRuntime.js';
import { createInternalRuntimeRouter } from './routes/internalRuntime.js';
import { DistributedProjectAnalysis } from './services/distributedProjectAnalysis.js';

const app = express();
const assessmentMode = getAssessmentMode();
const ledger = new BatchLedger();
let queueRuntime: QueueRuntime | null = null;
let internalWorkerToken = '';
let distributedAnalysis: DistributedProjectAnalysis | null = null;

if (assessmentMode === 'distributed') {
  const distributedConfig = requireDistributedRuntimeConfig();
  await verifyRedisConnection(distributedConfig.redisUrl);
  queueRuntime = createQueueRuntime(distributedConfig.redisUrl);
  internalWorkerToken = distributedConfig.internalToken;
  distributedAnalysis = new DistributedProjectAnalysis(ledger, queueRuntime);
  logger.info(
    { assessmentMode, redisConnected: true },
    'Distributed assessment runtime initialized',
  );
} else {
  logger.info({ assessmentMode }, 'Local assessment runtime initialized');
}

app.use(requestIdMiddleware);
app.use(
  cors({
    origin: ALLOWED_ORIGINS,
    methods: ['GET', 'POST', 'OPTIONS'],
  }),
);
app.use(express.json({ limit: MAX_BODY_SIZE }));
app.use('/api/analyze', analyzeRateLimiter);
app.use('/api/analyze-source', analyzeSourceRateLimiter);
app.use('/api/project-intake', projectIntakeRateLimiter);
app.use('/api/project-index', projectIntakeRateLimiter);
app.use('/api/analyze-project', projectIntakeRateLimiter);
app.use(analyzeRouter);
app.use(analyzeSourceRouter);
app.use(projectIntakeRouter);
app.use(projectIndexRouter);
app.use(createAnalyzeProjectRouter({
  assessmentMode,
  distributedAnalysis,
}));
if (distributedAnalysis) {
  app.use(createAnalysisLifecycleRouter(ledger, distributedAnalysis));
}
app.use(aiRouter);
app.use(createInternalRuntimeRouter(
  queueRuntime,
  ledger,
  internalWorkerToken,
  distributedAnalysis
    ? {
        onIbmResult: (analysisId, artifactId, result) =>
          distributedAnalysis!.onIbmResult(analysisId, artifactId, result),
        onAiResult: (analysisId) =>
          distributedAnalysis!.onAiResult(analysisId),
      }
    : undefined,
));
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});
app.use(errorHandler);

const server = createServer(app);
let isShuttingDown = false;
let aiLeaseReaper: NodeJS.Timeout | null = null;
let aiLeaseReaperRunning = false;

if (distributedAnalysis) {
  aiLeaseReaper = setInterval(() => {
    if (aiLeaseReaperRunning) return;
    aiLeaseReaperRunning = true;
    void distributedAnalysis!.reapExpiredAiTargets()
      .then(async (terminalAnalysisIds) => {
        for (const analysisId of terminalAnalysisIds) {
          await distributedAnalysis!.onAiResult(analysisId);
        }
      })
      .catch((error: unknown) => {
        logger.error(
          { error: error instanceof Error ? error.message : String(error) },
          'Distributed AI lease recovery failed',
        );
      })
      .finally(() => {
        aiLeaseReaperRunning = false;
      });
  }, 5_000);
  aiLeaseReaper.unref();
}

server.on('error', (error: Error) => {
  logger.error({ error: error.message, stack: error.stack }, 'Backend server error');
  process.exitCode = 1;
});

server.listen(PORT, () => {
  const address = server.address();
  if (address && typeof address !== 'string') {
    const { address: host, port } = address;
    logger.info({ host, port }, `Backend server listening at http://${host}:${port}`);
  }
});

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  logger.info({ signal }, 'Shutting down backend server');
  if (aiLeaseReaper) {
    clearInterval(aiLeaseReaper);
    aiLeaseReaper = null;
  }

  let shutdownFailed = false;
  try {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : String(error) }, 'Failed to close backend HTTP server');
    shutdownFailed = true;
  }

  try {
    await closeChecker();
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : String(error) }, 'Failed to close accessibility checker');
    shutdownFailed = true;
  }

  if (queueRuntime) {
    try {
      await queueRuntime.close();
    } catch (error) {
      logger.error({ error: error instanceof Error ? error.message : String(error) }, 'Failed to close distributed queue runtime');
      shutdownFailed = true;
    }
  }

  try {
    ledger.close();
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : String(error) }, 'Failed to close AI batch ledger');
    shutdownFailed = true;
  }

  if (shutdownFailed) {
    process.exitCode = 1;
  }
}

function handleSignal(signal: NodeJS.Signals): void {
  void shutdown(signal).catch((error: unknown) => {
    logger.error({ error: error instanceof Error ? error.message : String(error) }, 'Unexpected error during backend shutdown');
    process.exitCode = 1;
  });
}

process.once('SIGINT', () => handleSignal('SIGINT'));
process.once('SIGTERM', () => handleSignal('SIGTERM'));
