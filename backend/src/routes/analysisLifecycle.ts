import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { BatchLedger } from '../ai/batchLedger.js';
import type { DistributedProjectAnalysis } from '../services/distributedProjectAnalysis.js';

function routeParam(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function createAnalysisLifecycleRouter(
  ledger: BatchLedger,
  coordinator: DistributedProjectAnalysis,
): Router {
  const router = Router();

  router.post(
    '/api/analyses/:analysisId/run-ai',
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const analysisId = routeParam(req.params.analysisId);
      if (!analysisId || analysisId.length > 128) {
        res.status(400).json({ error: 'Invalid analysis ID.' });
        return;
      }
      try {
        const result = await coordinator.runAi(analysisId);
        if (!result || !ledger.getAnalysis(analysisId)) {
          res.status(404).json({ error: 'Analysis was not found.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        if (!result.ready) {
          res.status(409).json({
            error: 'IBM static analysis is still in progress.',
            status: result.status,
          });
          return;
        }
        res.status(202).json({
          analysisId,
          status: result.status,
          message: 'AI contextual assessment has been requested.',
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/api/analyses/:analysisId/fix-prompt',
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const analysisId = routeParam(req.params.analysisId);
      if (!analysisId || analysisId.length > 128) {
        res.status(400).json({ error: 'Invalid analysis ID.' });
        return;
      }
      try {
        const status = await coordinator.getStatus(analysisId);
        if (!status || !ledger.getAnalysis(analysisId)) {
          res.status(404).json({ error: 'Analysis was not found.' });
          return;
        }
        if (status.counts.ibm.queued > 0 || status.counts.ibm.running > 0) {
          res.status(409).json({
            error: 'IBM static analysis must complete before generating a fix prompt.',
          });
          return;
        }
        const result = await coordinator.getFixPrompt(analysisId);
        if (!result) {
          res.status(404).json({ error: 'Analysis was not found.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({ analysisId, ...result });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/api/analyses/:analysisId/status',
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const analysisId = routeParam(req.params.analysisId);
      if (!analysisId || analysisId.length > 128) {
        res.status(400).json({ error: 'Invalid analysis ID.' });
        return;
      }
      try {
        const status = await coordinator.getStatus(analysisId);
        if (!status || !ledger.getAnalysis(analysisId)) {
          res.status(404).json({ error: 'Analysis was not found.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json(status);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/api/analyses/:analysisId/report',
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const analysisId = routeParam(req.params.analysisId);
      if (!analysisId || analysisId.length > 128) {
        res.status(400).json({ error: 'Invalid analysis ID.' });
        return;
      }
      try {
        const status = await coordinator.getStatus(analysisId);
        if (!status || !ledger.getAnalysis(analysisId)) {
          res.status(404).json({ error: 'Analysis was not found.' });
          return;
        }
        const report = await coordinator.getReport(analysisId);
        res.setHeader('Cache-Control', 'no-store');
        if (!report) {
          if (['succeeded', 'partial', 'failed', 'cancelled'].includes(status.status)) {
            res.status(500).json({
              error: 'The analysis reached a terminal state without a complete final report.',
            });
            return;
          }
          res.setHeader('Retry-After', '2');
          res.status(202).json({
            analysisId,
            status: status.status,
            message: 'The final report is not ready yet.',
          });
          return;
        }
        res.status(200).json(report);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
