import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { analyzeProject } from '../services/projectAnalyzer.js';
import { parseProjectMultipart } from './projectMultipart.js';
import { UpstreamError } from '../errors.js';

const router = Router();

router.post(
  '/api/analyze-project',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const parsed = await parseProjectMultipart(req, res, next, 'analyze-project');
    if (!parsed) return;

    const { parts, projectLabel } = parsed;

    console.log(
      `[analyze-project] Received project analysis request: ${parts.length} files (label: ${projectLabel ?? 'none'})`,
    );

    try {
      const result = await analyzeProject(parts, projectLabel);
      console.log(
        `[analyze-project] Completed IBM project scan: ${result.ibm.scanCount} scanned, status=${result.ibm.status}, totalIssues=${result.ibm.summary.total}`,
      );
      res.status(200).json(result);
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

export default router;
