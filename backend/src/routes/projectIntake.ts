import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { processProjectIntake } from '../services/projectIntake.js';
import { parseProjectMultipart } from './projectMultipart.js';
import { UpstreamError } from '../errors.js';

const router = Router();

router.post(
  '/api/project-intake',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const parsed = await parseProjectMultipart(req, res, next, 'project-intake');
    if (!parsed) return;

    const { parts, projectLabel } = parsed;

    console.log(
      `[project-intake] Received project intake request: ${parts.length} files (label: ${projectLabel ?? 'none'})`,
    );

    try {
      const response = await processProjectIntake(parts, projectLabel);
      console.log(
        `[project-intake] Completed intake: ${response.counts.accepted} accepted, ${response.counts.ignored} ignored, ${response.counts.rejected} rejected, ${response.counts.omitted} omitted (snapshot: ${response.snapshotId ? response.snapshotId.slice(0, 12) + '...' : 'null'})`,
      );
      res.status(200).json(response);
    } catch (err) {
      console.error('[project-intake] Error processing intake:', err);
      next(
        new UpstreamError('Project intake processing failed', {
          originalMessage: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  },
);

export default router;
