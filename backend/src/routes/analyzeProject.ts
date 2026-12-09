import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { parseProjectMultipart } from './projectMultipart.js';
import { UpstreamError } from '../errors.js';
import type { AssessmentMode } from '../runtime/assessmentMode.js';
import type { DistributedProjectAnalysis } from '../services/distributedProjectAnalysis.js';

export interface AnalyzeProjectRouterOptions {
  assessmentMode?: AssessmentMode;
  distributedAnalysis?: DistributedProjectAnalysis | null;
}

export function createAnalyzeProjectRouter(
  options: AnalyzeProjectRouterOptions = {},
): Router {
  const router = Router();
  router.post(
    '/api/analyze-project',
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const parsed = await parseProjectMultipart(req, res, next, 'analyze-project');
      if (!parsed) return;

      const { parts, projectLabel, runAi } = parsed;

      console.log(
        `[analyze-project] Received project analysis request: ${parts.length} files (label: ${projectLabel ?? 'none'})`,
      );

      try {
        if (!options.distributedAnalysis) {
          res.status(503).json({
            error: 'Distributed analysis is unavailable.',
          });
          return;
        }
        const { analysisId } = await options.distributedAnalysis.accept(
          parts,
          projectLabel,
          runAi,
        );
        res.status(202).json({
          analysisId,
          statusUrl: `/api/analyses/${encodeURIComponent(analysisId)}/status`,
          reportUrl: `/api/analyses/${encodeURIComponent(analysisId)}/report`,
        });
      } catch (err) {
        console.error('[analyze-project] Error analyzing project:', err);
        next(
          new UpstreamError('Project analysis failed', {
            originalMessage: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    },
  );
  return router;
}

export default createAnalyzeProjectRouter();
