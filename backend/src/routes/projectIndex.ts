import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { processProjectIntakeWithAccepted } from '../services/projectIntake.js';
import { buildProjectIndex } from '../services/reactProjectIndex.js';
import { parseProjectMultipart } from './projectMultipart.js';
import { UpstreamError } from '../errors.js';

const router = Router();

router.post(
  '/api/project-index',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const parsed = await parseProjectMultipart(req, res, next, 'project-index');
    if (!parsed) return;

    const { parts, projectLabel } = parsed;

    console.log(
      `[project-index] Received project index request: ${parts.length} files (label: ${projectLabel ?? 'none'})`,
    );

    try {
      const { manifest, acceptedFiles } = await processProjectIntakeWithAccepted(parts, projectLabel);
      const index = await buildProjectIndex(acceptedFiles, manifest.snapshotId);
      console.log(
        `[project-index] Completed index: ${index.files.length} files indexed, ${index.imports.length} imports, ${index.targets.length} targets, completeness=${index.completeness}`,
      );
      res.status(200).json({ manifest, index });
    } catch (err) {
      console.error('[project-index] Error building project index:', err);
      next(
        new UpstreamError('Project index build failed', {
          originalMessage: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  },
);

export default router;
