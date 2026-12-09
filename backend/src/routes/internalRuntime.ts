import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { Router } from 'express';
import type { QueueRuntime, StubQueueKind } from '../runtime/queueRuntime.js';
import { BatchLedger } from '../ai/batchLedger.js';
import {
  parseAssessmentResponse,
  validateAssessment,
  type JsonValue,
} from '../ai/assessmentValidation.js';
import logger from '../logger.js';

export interface DistributedResultCallbacks {
  onIbmResult?: (
    analysisId: string,
    artifactId: string,
    result: {
      status: 'succeeded' | 'failed';
      summary?: unknown;
      issues?: unknown;
    },
  ) => Promise<void>;
  onAiResult?: (analysisId: string) => Promise<void>;
  onAiModelRateLimit?: (modelId: string, retryAfterMs: number) => void;
  onAiTargetRateLimit?: (input: {
    aiJobId: string;
    attemptId: string;
    fencingToken: string;
    providerId: string;
  }) => Promise<boolean>;
}

function routeParam(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function createInternalRuntimeRouter(
  runtime: QueueRuntime | null,
  ledger: BatchLedger,
  internalToken: string,
  callbacks: DistributedResultCallbacks = {},
): Router {
  const router = Router();

  const authenticate = (req: Request, res: Response, next: NextFunction) => {
    const authorization = req.headers.authorization;
    const supplied = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : '';
    const suppliedBuffer = Buffer.from(supplied);
    const tokenBuffer = Buffer.from(internalToken);
    if (
      suppliedBuffer.length !== tokenBuffer.length ||
      !timingSafeEqual(suppliedBuffer, tokenBuffer)
    ) {
      res.status(401).json({ error: 'Unauthorized internal worker request.' });
      return;
    }
    next();
  };

  router.get('/api/internal/runtime/health', (_req, res) => {
    res.status(runtime ? 200 : 503).json({
      distributed: runtime !== null,
      ibmQueue: runtime ? 'available' : 'disabled',
      aiQueue: runtime ? 'available' : 'disabled',
    });
  });

  router.post('/api/internal/stub/enqueue', authenticate, async (req, res, next) => {
    if (!runtime) {
      res.status(409).json({ error: 'Distributed runtime is disabled.' });
      return;
    }
    const kind = req.body?.kind;
    if (kind !== 'ibm' && kind !== 'ai') {
      res.status(400).json({ error: 'kind must be "ibm" or "ai".' });
      return;
    }
    try {
      const result = await runtime.enqueueStub(kind);
      res.status(202).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post('/api/internal/ibm/enqueue', authenticate, async (req, res, next) => {
    if (!runtime) {
      res.status(409).json({ error: 'Distributed runtime is disabled.' });
      return;
    }
    const {
      analysisId,
      artifactId,
      ibmJobId,
      filePath,
      html,
      inputKind,
      shellKind,
      rootKind,
      routePath,
      sourceMapping,
    } = req.body ?? {};
    if (
      typeof analysisId !== 'string' ||
      typeof artifactId !== 'string' ||
      typeof ibmJobId !== 'string' ||
      typeof filePath !== 'string' ||
      typeof html !== 'string'
    ) {
      res.status(400).json({ error: 'Invalid IBM artifact enqueue request.' });
      return;
    }
    if (Buffer.byteLength(html, 'utf8') > 10_000_000) {
      res.status(413).json({ error: 'IBM artifact payload exceeds 10 MB.' });
      return;
    }
    if (
      inputKind !== 'native-html' &&
      inputKind !== 'static-projection'
    ) {
      res.status(400).json({ error: 'Invalid IBM input kind.' });
      return;
    }
    if (
      shellKind !== 'user-html' &&
      shellKind !== 'generated'
    ) {
      res.status(400).json({ error: 'Invalid IBM shell kind.' });
      return;
    }
    if (
      rootKind !== 'native-html' &&
      rootKind !== 'route-candidate' &&
      rootKind !== 'unreferenced-module'
    ) {
      res.status(400).json({ error: 'Invalid IBM root kind.' });
      return;
    }
    if (sourceMapping !== 'available' && sourceMapping !== 'unavailable') {
      res.status(400).json({ error: 'Invalid IBM source mapping.' });
      return;
    }
    const fencingToken = randomUUID();
    try {
      const payloadHash = createHash('sha256').update(html, 'utf8').digest('hex');
      if (!ledger.getAnalysis(analysisId)) {
        ledger.createAnalysis({
          analysisId,
          projectId: analysisId,
          mode: 'distributed',
          targetCeiling: 100,
        });
      }
      ledger.createArtifact({
        artifactId,
        analysisId,
        filePath,
        html,
        payloadHash,
        inputKind,
        shellKind,
        rootKind,
        routePath: typeof routePath === 'string' ? routePath : null,
        ibmStatus: 'queued',
        sourceMapping,
      });
      ledger.createIbmArtifactJob({
        ibmJobId,
        analysisId,
        artifactId,
        fencingToken,
      });
      await runtime.enqueueIbmArtifact({
        kind: 'ibm',
        ibmJobId,
        analysisId,
        artifactId,
        fencingToken,
      });
      res.status(202).json({ ibmJobId, artifactId, accepted: true });
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/api/internal/ai/enqueue',
    authenticate,
    (_req, res) => {
      res.status(405).json({ error: 'Use POST for AI target enqueue.' });
    },
  );

  router.post(
    '/api/internal/ai/enqueue',
    authenticate,
    async (req, res, next) => {
      if (!runtime) {
        res.status(409).json({ error: 'Distributed runtime is disabled.' });
        return;
      }
      const {
        aiJobId,
        analysisId,
        targetId,
        providerId,
        modelId,
        ruleIds,
        requestPayload,
        evidenceRefIds,
      } = req.body ?? {};
      if (
        typeof aiJobId !== 'string' ||
        typeof analysisId !== 'string' ||
        typeof targetId !== 'string' ||
        typeof providerId !== 'string' ||
        typeof modelId !== 'string' ||
        !Array.isArray(ruleIds) ||
        !ruleIds.every((ruleId) => typeof ruleId === 'string') ||
        (evidenceRefIds !== undefined &&
          (!Array.isArray(evidenceRefIds) ||
            !evidenceRefIds.every((reference) => typeof reference === 'string')))
      ) {
        res.status(400).json({ error: 'Invalid AI target enqueue request.' });
        return;
      }
      try {
        ledger.createAnalysis({
          analysisId,
          projectId: analysisId,
          mode: 'distributed',
          targetCeiling: 100,
        });
        const canonicalAiJobId = ledger.createAiTargetJob({
          aiJobId,
          analysisId,
          targetId,
          ruleIds,
          providerId: providerId as never,
          modelId: modelId as never,
          requestPayload: requestPayload as JsonValue,
          ...(evidenceRefIds !== undefined
            ? { evidenceRefIds: evidenceRefIds as string[] }
            : {}),
        });
        const attemptId = randomUUID();
        const fencingToken = randomUUID();
        const claimed = ledger.claimAiTargetJob(
          canonicalAiJobId,
          'central-dispatch',
          attemptId,
          fencingToken,
          providerId as never,
          modelId as never,
        );
        if (!claimed) {
          res.status(409).json({
            code: 'AI_TARGET_ALREADY_CLAIMED',
            error: 'The AI target job has already been claimed.',
          });
          return;
        }
        await runtime.enqueueAiTarget?.({
          kind: 'ai',
          aiJobId: canonicalAiJobId,
          analysisId,
          targetId,
          attemptId,
          fencingToken,
          providerId,
          modelId,
        });
        res.status(202).json({ aiJobId: canonicalAiJobId, attemptId, accepted: true });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/api/internal/work/ai-target/:jobId',
    authenticate,
    (req, res) => {
      const jobId = routeParam(req.params.jobId);
      const {
        workerInstanceId,
        attemptId,
        fencingToken,
        providerId,
        modelId,
      } = req.body ?? {};
      if (
        !jobId ||
        typeof workerInstanceId !== 'string' ||
        typeof attemptId !== 'string' ||
        typeof fencingToken !== 'string' ||
        typeof providerId !== 'string' ||
        typeof modelId !== 'string'
      ) {
        res.status(400).json({ error: 'Invalid AI target work assignment.' });
        return;
      }
      const payload = ledger.getAiTargetJobPayload(jobId);
      if (!payload) {
        res.status(404).json({ error: 'AI target job was not found.' });
        return;
      }
      if (
        payload.status !== 'in_progress' &&
        payload.status !== 'queued'
      ) {
        res.status(409).json({ error: 'AI target job is not claimable.' });
        return;
      }
      if (
        !payload.providerId ||
        !payload.modelId ||
        payload.providerId !== providerId ||
        payload.modelId !== modelId
      ) {
        res.status(409).json({ error: 'AI target worker assignment does not match the queued model.' });
        return;
      }
      try {
        if (payload.status === 'queued') {
          const claimed = ledger.claimAiTargetJob(
            jobId,
            workerInstanceId,
            attemptId,
            fencingToken,
            payload.providerId,
            payload.modelId,
          );
          if (!claimed) {
            res.status(409).json({ error: 'AI target job was claimed by another worker.' });
            return;
          }
        } else {
          ledger.assignAiTargetWorker(
            jobId,
            workerInstanceId,
            attemptId,
            fencingToken,
            payload.providerId,
            payload.modelId,
          );
        }
      } catch (error) {
        res.status(409).json({
          error: error instanceof Error ? error.message : 'AI target claim failed.',
        });
        return;
      }
      const assignedPayload = ledger.getAiTargetJobPayload(jobId);
      if (!assignedPayload?.requestPayload ||
          assignedPayload.activeAttemptId !== attemptId ||
          assignedPayload.workerInstanceId !== workerInstanceId) {
        res.status(409).json({ error: 'AI target request payload is unavailable.' });
        return;
      }
      res.status(200).json({
        aiJobId: assignedPayload.aiJobId,
        targetId: assignedPayload.targetId,
        providerId,
        modelId,
        request: assignedPayload.requestPayload,
        ruleIds: assignedPayload.ruleIds,
        evidenceRefIds: assignedPayload.evidenceRefIds,
        attemptId: assignedPayload.activeAttemptId,
        fencingToken: assignedPayload.fencingToken,
        leaseTtlMs: ledger.attemptLeaseMs,
      });
    },
  );

  router.post(
    '/api/internal/work/ai-target/:jobId/lease',
    authenticate,
    (req, res) => {
      const jobId = routeParam(req.params.jobId);
      const { workerInstanceId, attemptId, fencingToken } = req.body ?? {};
      if (
        !jobId ||
        typeof workerInstanceId !== 'string' ||
        typeof attemptId !== 'string' ||
        typeof fencingToken !== 'string'
      ) {
        res.status(400).json({ error: 'Invalid AI target lease renewal.' });
        return;
      }
      try {
        const leaseExpiresAt = ledger.renewAiTargetLease(
          jobId,
          workerInstanceId,
          attemptId,
          fencingToken,
        );
        res.status(200).json({ leaseExpiresAt });
      } catch (error) {
        res.status(409).json({
          error: error instanceof Error ? error.message : 'AI target lease renewal failed.',
        });
      }
    },
  );

  router.post(
    '/api/internal/results/ai-target/:jobId',
    authenticate,
    async (req, res) => {
      const jobId = routeParam(req.params.jobId);
      const {
        workerInstanceId,
        attemptId,
        fencingToken,
        providerId,
        modelId,
        completion,
        error,
      } = req.body ?? {};
      if (
        !jobId ||
        typeof workerInstanceId !== 'string' ||
        typeof attemptId !== 'string' ||
        typeof fencingToken !== 'string' ||
        typeof providerId !== 'string' ||
        typeof modelId !== 'string'
      ) {
        res.status(400).json({ error: 'Invalid AI target result.' });
        return;
      }
      if (ledger.hasWorkerEvent(jobId, 'ai_result_accepted', fencingToken)) {
        res.status(409).json({
          code: 'AI_TARGET_RESULT_ALREADY_RECORDED',
          error: 'Duplicate or late AI target result.',
        });
        return;
      }
      const payload = ledger.getAiTargetJobPayload(jobId);
      if (!payload) {
        res.status(404).json({
          code: 'AI_TARGET_JOB_NOT_FOUND',
          error: 'The AI target job no longer exists.',
        });
        return;
      }
      if (payload.status !== 'in_progress') {
        res.status(409).json({
          code: 'AI_TARGET_RESULT_ALREADY_COMPLETED',
          error: 'The AI target job is already terminal.',
        });
        return;
      }
      if (payload.activeAttemptId !== attemptId ||
          payload.fencingToken !== fencingToken ||
          payload.workerInstanceId !== workerInstanceId ||
          payload.leaseExpiresAt === null ||
          payload.leaseExpiresAt <= Date.now() ||
          payload.providerId !== providerId ||
          payload.modelId !== modelId) {
        res.status(409).json({
          code: 'AI_TARGET_RESULT_STALE_ASSIGNMENT',
          error: 'The AI target assignment was superseded or expired.',
        });
        return;
      }
      try {
        if (!completion) {
          let failedOver = false;
          if (
            typeof error === 'object' &&
            error !== null &&
            'metadata' in error &&
            typeof (error as Record<string, unknown>).metadata === 'object' &&
            (error as Record<string, unknown>).metadata !== null
          ) {
            const metadata = (error as { metadata: Record<string, unknown> }).metadata;
            if (
              metadata.kind === 'rate_limited' &&
              typeof metadata.retryAfterMs === 'number' &&
              Number.isFinite(metadata.retryAfterMs) &&
              metadata.retryAfterMs > 0
            ) {
              callbacks.onAiModelRateLimit?.(modelId, metadata.retryAfterMs);
              if (providerId === 'blockrun' && callbacks.onAiTargetRateLimit) {
                failedOver = await callbacks.onAiTargetRateLimit({
                  aiJobId: jobId,
                  attemptId,
                  fencingToken,
                  providerId,
                });
              }
            }
          }
          if (!failedOver) {
            ledger.completeAiTargetJob(
              jobId,
              attemptId,
              fencingToken,
              'failed',
            );
          }
        } else if (
          typeof completion !== 'object' ||
          completion.status !== 'complete' ||
          typeof completion.text !== 'string'
        ) {
          ledger.completeAiTargetJob(
            jobId,
            attemptId,
            fencingToken,
            'failed',
          );
        } else {
          const parsed = parseAssessmentResponse(completion.text);
          const normalized = validateAssessment(parsed, {
            targetId: payload.targetId,
            providerId,
            modelId,
            schemaVersion: 'schema-v2',
            allowedRuleIds: new Set(payload.ruleIds),
            allowedEvidenceRefIds: new Set(payload.evidenceRefIds),
          });
          if (
            typeof normalized !== 'object' ||
            normalized === null ||
            !Array.isArray((normalized as Record<string, unknown>).results)
          ) {
            throw new Error('Validated AI response has no result set.');
          }
          const results = ((normalized as Record<string, unknown>).results as Array<Record<string, unknown>>)
            .map((item) => ({
              aiJobId: jobId,
              attemptId,
              fencingToken,
              targetId: payload.targetId,
              ruleId: item.ruleId as string,
              status: item.status as 'potential_issue' | 'no_issue_detected' | 'insufficient_context',
              explanation: item.explanation as string,
              evidenceRefIds: item.evidenceRefs as string[],
              ...(typeof item.confidence === 'number' ? { confidence: item.confidence } : {}),
              providerId: providerId as never,
              modelId: modelId as never,
              schemaVersion: 'schema-v2',
            }));
          ledger.submitTargetRuleResults(results);
        }
        ledger.recordWorkerEvent({
          eventId: randomUUID(),
          workerInstanceId,
          workerType: 'ai',
          jobId,
          eventType: 'ai_result_accepted',
          fencingToken,
          payload: {
            attemptId,
            status: completion?.status ?? 'failed',
            error: typeof error === 'object' ? error : null,
          },
        });
        if (callbacks.onAiResult) {
          try {
            await callbacks.onAiResult(payload.analysisId);
          } catch (callbackError) {
            logger.error(
              { analysisId: payload.analysisId },
              `Could not refresh the persisted AI report: ${
                callbackError instanceof Error ? callbackError.message : String(callbackError)
              }`,
            );
          }
        }
        res.status(200).json({ accepted: true, duplicate: false });
      } catch (resultError) {
        const latestPayload = ledger.getAiTargetJobPayload(jobId);
        if (latestPayload && latestPayload.status !== 'in_progress') {
          res.status(409).json({
            code: 'AI_TARGET_RESULT_ALREADY_COMPLETED',
            error: 'The AI target job completed while this result was being submitted.',
          });
          return;
        }
        if (
          latestPayload &&
          (latestPayload.activeAttemptId !== attemptId ||
            latestPayload.fencingToken !== fencingToken ||
            latestPayload.workerInstanceId !== workerInstanceId ||
            latestPayload.leaseExpiresAt === null ||
            latestPayload.leaseExpiresAt <= Date.now() ||
            latestPayload.providerId !== providerId ||
            latestPayload.modelId !== modelId)
        ) {
          res.status(409).json({
            code: 'AI_TARGET_RESULT_STALE_ASSIGNMENT',
            error: 'The AI target assignment was superseded or expired.',
          });
          return;
        }
        res.status(409).json({
          error: resultError instanceof Error
            ? resultError.message
            : 'AI target result persistence failed.',
        });
      }
    },
  );

  router.post(
    '/api/internal/ai/failover/:jobId',
    authenticate,
    async (req, res, next) => {
      if (!runtime) {
        res.status(409).json({ error: 'Distributed runtime is disabled.' });
        return;
      }
      const jobId = routeParam(req.params.jobId);
      const { providerId, modelId } = req.body ?? {};
      if (
        !jobId ||
        typeof providerId !== 'string' ||
        typeof modelId !== 'string'
      ) {
        res.status(400).json({ error: 'Invalid AI target failover request.' });
        return;
      }
      try {
        ledger.failoverAiTargetJob(jobId, providerId as never, modelId as never);
        const attemptId = randomUUID();
        const fencingToken = randomUUID();
        const claimed = ledger.claimAiTargetJob(
          jobId,
          'central-failover',
          attemptId,
          fencingToken,
          providerId as never,
          modelId as never,
        );
        if (!claimed) {
          res.status(409).json({ error: 'AI target job was claimed by another worker.' });
          return;
        }
        const payload = ledger.getAiTargetJobPayload(jobId);
        await runtime.enqueueAiTarget?.({
          kind: 'ai',
          aiJobId: jobId,
          analysisId: payload?.analysisId ?? '',
          targetId: payload?.targetId ?? '',
          attemptId,
          fencingToken,
          providerId,
          modelId,
        });
        res.status(202).json({ aiJobId: jobId, attemptId, accepted: true });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/api/internal/work/:kind/:jobId',
    authenticate,
    (req, res) => {
      const kind = routeParam(req.params.kind) as StubQueueKind;
      if (kind !== 'ibm' && kind !== 'ai') {
        res.status(404).json({ error: 'Unknown stub job kind.' });
        return;
      }
      const jobId = routeParam(req.params.jobId);
      if (!jobId || jobId.length > 128) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      res.status(200).json({
        kind,
        jobId,
        payloadLimitBytes: 4096,
      });
    },
  );

  router.post(
    '/api/internal/work/ibm-artifact/:jobId',
    authenticate,
    (req, res) => {
      const jobId = routeParam(req.params.jobId);
      if (!jobId || jobId.length > 128) {
        res.status(400).json({ error: 'Invalid IBM artifact job ID.' });
        return;
      }
      const { workerInstanceId, fencingToken } = req.body ?? {};
      if (
        typeof workerInstanceId !== 'string' ||
        typeof fencingToken !== 'string'
      ) {
        res.status(400).json({ error: 'Invalid IBM worker assignment.' });
        return;
      }
      const payload = ledger.getIbmArtifactJobPayload(jobId);
      if (!payload) {
        res.status(404).json({ error: 'IBM artifact job was not found.' });
        return;
      }
      try {
        ledger.claimIbmArtifactJob(jobId, workerInstanceId, fencingToken);
      } catch (error) {
        res.status(409).json({
          error: error instanceof Error ? error.message : 'IBM job claim failed.',
        });
        return;
      }
      if (payload.html === null || payload.html.length === 0) {
        res.status(409).json({ error: 'IBM artifact payload is empty or unavailable.' });
        return;
      }
      res.status(200).json({
        ibmJobId: payload.ibmJobId,
        analysisId: payload.analysisId,
        artifactId: payload.artifactId,
        filePath: payload.filePath,
        html: payload.html,
        payloadHash: payload.payloadHash,
        fencingToken,
        payloadLimitBytes: 10_000_000,
      });
    },
  );

  router.post(
    '/api/internal/results/ibm-artifact/:jobId',
    authenticate,
    async (req, res) => {
      const ibmJobId = routeParam(req.params.jobId);
      const {
        workerInstanceId,
        fencingToken,
        status,
        summary,
        issues,
      } = req.body ?? {};
      if (
        !ibmJobId ||
        typeof workerInstanceId !== 'string' ||
        typeof fencingToken !== 'string' ||
        (status !== 'succeeded' && status !== 'failed')
      ) {
        res.status(400).json({ error: 'Invalid IBM artifact result.' });
        return;
      }
      if (Buffer.byteLength(JSON.stringify(req.body ?? {}), 'utf8') > 1_000_000) {
        res.status(413).json({ error: 'IBM artifact result exceeds 1 MB.' });
        return;
      }
      if (ledger.hasWorkerEvent(ibmJobId, 'ibm_result_accepted', fencingToken)) {
        res.status(409).json({ error: 'Duplicate or late IBM artifact result.' });
        return;
      }
      try {
        const job = ledger.getIbmArtifactJobPayload(ibmJobId);
        if (!job) {
          res.status(404).json({ error: 'IBM artifact job was not found.' });
          return;
        }
        let persistedSummary: JsonValue;
        let findingInputs: Array<{
          findingId: string;
          ruleId: string;
          level: string;
          message?: string | null;
          domPath?: string | null;
          snippet?: string | null;
          sourceFile?: string | null;
          startLine?: number | null;
          startColumn?: number | null;
          endLine?: number | null;
          endColumn?: number | null;
        }> = [];
        if (status === 'failed') {
          persistedSummary = { error: 'IBM scan failed for this artifact.' };
        } else {
          if (
            !summary ||
            typeof summary !== 'object' ||
            !Array.isArray(issues)
          ) {
            res.status(400).json({ error: 'IBM success requires summary and issues.' });
            return;
          }
          persistedSummary = summary as JsonValue;
          findingInputs = (issues as Array<Record<string, unknown>>).map((issue) => {
            if (
              typeof issue.ruleId !== 'string' ||
              typeof issue.level !== 'string'
            ) {
              throw new Error('IBM issue has invalid identity or level.');
            }
            return {
              findingId: randomUUID(),
              ruleId: issue.ruleId,
              level: issue.level,
              message: typeof issue.message === 'string' ? issue.message : null,
              domPath: typeof issue.path === 'string' ? issue.path : null,
              snippet: typeof issue.snippet === 'string' ? issue.snippet : null,
              sourceFile: typeof (issue as { sourceLocation?: { file?: string } }).sourceLocation?.file === 'string'
                ? (issue as { sourceLocation: { file: string } }).sourceLocation.file
                : null,
              startLine: typeof (issue as { sourceLocation?: { startLine?: number } }).sourceLocation?.startLine === 'number'
                ? (issue as { sourceLocation: { startLine: number } }).sourceLocation.startLine
                : null,
              startColumn: typeof (issue as { sourceLocation?: { startColumn?: number } }).sourceLocation?.startColumn === 'number'
                ? (issue as { sourceLocation: { startColumn: number } }).sourceLocation.startColumn
                : null,
              endLine: typeof (issue as { sourceLocation?: { endLine?: number } }).sourceLocation?.endLine === 'number'
                ? (issue as { sourceLocation: { endLine: number } }).sourceLocation.endLine
                : null,
              endColumn: typeof (issue as { sourceLocation?: { endColumn?: number } }).sourceLocation?.endColumn === 'number'
                ? (issue as { sourceLocation: { endColumn: number } }).sourceLocation.endColumn
                : null,
            };
          });
        }
        ledger.recordIbmArtifactResult(
          ibmJobId,
          fencingToken,
          status,
          persistedSummary,
          findingInputs,
        );
        ledger.recordWorkerEvent({
          eventId: randomUUID(),
          workerInstanceId,
          workerType: 'ibm',
          jobId: ibmJobId,
          eventType: 'ibm_result_accepted',
          fencingToken,
          payload: { status, findingCount: Array.isArray(issues) ? issues.length : 0 },
        });
        if (callbacks.onIbmResult) {
          try {
            await callbacks.onIbmResult(job.analysisId, job.artifactId, {
              status,
              ...(summary !== undefined ? { summary } : {}),
              ...(issues !== undefined ? { issues } : {}),
            });
          } catch (callbackError) {
            logger.error(
              { analysisId: job.analysisId, artifactId: job.artifactId },
              `Could not refresh the persisted IBM report: ${
                callbackError instanceof Error ? callbackError.message : String(callbackError)
              }`,
            );
          }
        }
        res.status(200).json({ accepted: true, duplicate: false });
      } catch (error) {
        res.status(409).json({
          error: error instanceof Error ? error.message : 'IBM result persistence failed.',
        });
      }
    },
  );

  router.post(
    '/api/internal/results/:kind/:jobId',
    authenticate,
    (req, res) => {
      const kind = routeParam(req.params.kind) as StubQueueKind;
      if (kind !== 'ibm' && kind !== 'ai') {
        res.status(404).json({ error: 'Unknown stub job kind.' });
        return;
      }
      if (Buffer.byteLength(JSON.stringify(req.body ?? {}), 'utf8') > 4096) {
        res.status(413).json({ error: 'Worker result payload exceeds 4096 bytes.' });
        return;
      }
      const { jobId, attemptId, fencingToken, workerInstanceId, status } =
        req.body ?? {};
      if (
        jobId !== routeParam(req.params.jobId) ||
        typeof attemptId !== 'string' ||
        typeof fencingToken !== 'string' ||
        typeof workerInstanceId !== 'string' ||
        status !== 'succeeded'
      ) {
        res.status(400).json({ error: 'Invalid stub worker result.' });
        return;
      }
      if (ledger.hasWorkerEvent(jobId, 'stub_result_accepted', fencingToken)) {
        res.status(409).json({ error: 'Duplicate or late worker result.' });
        return;
      }
      ledger.recordWorkerEvent({
        eventId: randomUUID(),
        workerInstanceId,
        workerType: kind,
        jobId,
        eventType: 'stub_result_accepted',
        fencingToken,
        payload: { attemptId, status: 'succeeded' },
      });
      res.status(200).json({ accepted: true, duplicate: false });
    },
  );

  return router;
}
