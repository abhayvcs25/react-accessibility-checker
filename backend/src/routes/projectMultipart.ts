import type { NextFunction, Request, Response } from 'express';
import Busboy from 'busboy';
import { PROJECT_INTAKE_LIMITS } from '../services/projectIntakeLimits.js';
import { isHostilePath, type ParsedPart } from '../services/projectIntake.js';
import { ValidationError, AppError } from '../errors.js';

export interface ParsedProjectMultipart {
  parts: ParsedPart[];
  projectLabel: string | null;
  runAi: boolean;
}

function isMultipart(req: Request): boolean {
  const ct = req.headers['content-type'] ?? '';
  return ct.startsWith('multipart/form-data');
}

/**
 * Drains a part stream, retaining at most `keepBytes` bytes in the returned
 * buffer and counting the true total size. This avoids busboy's `fileSize`
 * limit which truncates the stream and would lose the real byte count.
 */
function readPart(
  stream: NodeJS.ReadableStream,
  keepBytes: number,
): Promise<{ buffer: Buffer; size: number }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let kept = 0;
    let size = 0;
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (kept < keepBytes) {
        const take = chunk.subarray(0, keepBytes - kept);
        chunks.push(take);
        kept += take.length;
      }
    });
    stream.on('end', () => resolve({ buffer: Buffer.concat(chunks), size }));
    stream.on('error', reject);
  });
}

/**
 * Parses and validates a multipart project upload request.
 * Handles content-type, malformed multipart, transport ceiling, empty uploads,
 * and hostile traversal/absolute paths (delegating errors to `next` or `res`).
 * Returns `null` when an error response has already been sent or passed to `next`.
 */
export function parseProjectMultipart(
  req: Request,
  res: Response,
  next: NextFunction,
  logPrefix: string,
): Promise<ParsedProjectMultipart | null> {
  if (!isMultipart(req)) {
    res.status(415).json({
      error: 'Content-Type must be multipart/form-data',
      code: 'invalid-content-type',
    });
    return Promise.resolve(null);
  }

  let busboyInstance: ReturnType<typeof Busboy>;
  try {
    busboyInstance = Busboy({
      headers: req.headers,
      preservePath: true,
      limits: {
        files: PROJECT_INTAKE_LIMITS.maxInspectedFiles + 50,
        fileSize: Infinity,
      },
    });
  } catch (err: unknown) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Invalid multipart request',
      code: 'malformed-multipart',
    });
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    const parts: ParsedPart[] = [];
    const filePromises: Promise<void>[] = [];
    let projectLabel: string | null = null;
    let runAi = false;
    let requestMalformed = false;
    let malformedReason = '';
    let transportTooLarge = false;
    let totalBytes = 0;
    let fileCount = 0;
    /** Explicit `relativePath` field from a preceding form field; paired with the next file. */
    let pendingRelativePath: string | null = null;

    busboyInstance.on(
      'file',
      (
        fieldname: string,
        fileStream: NodeJS.ReadableStream,
        info: { filename: string; encoding: string; mimeType: string },
      ) => {
        fileCount++;
        if (fileCount > PROJECT_INTAKE_LIMITS.maxInspectedFiles + 50) {
          requestMalformed = true;
          malformedReason = 'too-many-parts';
          fileStream.resume();
          return;
        }

        /** Use explicit relativePath field if present, otherwise fall back to the multipart filename. */
        const relativePath = pendingRelativePath ?? (info.filename || fieldname || '').trim();
        pendingRelativePath = null;

        if (!relativePath) {
          requestMalformed = true;
          malformedReason = 'missing-relative-path';
          fileStream.resume();
          return;
        }

        const promise = readPart(fileStream, PROJECT_INTAKE_LIMITS.maxFileBytes)
          .then(({ buffer, size }) => {
            totalBytes += size;
            if (totalBytes > PROJECT_INTAKE_LIMITS.multipartTransportCeiling) {
              transportTooLarge = true;
              return;
            }
            parts.push({
              relativePath,
              content: buffer,
              byteLength: size,
            });
          })
          .catch((err: Error) => {
            requestMalformed = true;
            malformedReason = err.message || 'part-read-failed';
          });

        filePromises.push(promise);
      },
    );

    busboyInstance.on('field', (fieldname: string, value: string) => {
      if (fieldname === 'projectLabel' && typeof value === 'string') {
        projectLabel = value.trim();
      } else if (fieldname === 'runAi') {
        if (value === 'true') {
          runAi = true;
        } else if (value !== 'false') {
          requestMalformed = true;
          malformedReason = 'invalid-run-ai';
        }
      } else if (fieldname === 'relativePath' && typeof value === 'string') {
        pendingRelativePath = value.trim();
      }
    });

    busboyInstance.on('error', (err: Error) => {
      requestMalformed = true;
      malformedReason = err.message;
    });

    busboyInstance.on('finish', async () => {
      try {
        await Promise.all(filePromises);
      } catch {
        next(new ValidationError('Failed to read multipart stream', { code: 'malformed-multipart' }));
        resolve(null);
        return;
      }

      if (requestMalformed) {
        next(new ValidationError(`Malformed multipart request: ${malformedReason}`, { code: 'malformed-multipart' }));
        resolve(null);
        return;
      }

      if (transportTooLarge) {
        next(
          new AppError(
            'PAYLOAD_TOO_LARGE',
            413,
            `Project upload exceeds the ${PROJECT_INTAKE_LIMITS.multipartTransportCeiling}-byte transport ceiling`,
          ),
        );
        resolve(null);
        return;
      }

      if (parts.length === 0) {
        next(new ValidationError('No files provided in multipart request', { code: 'no-files' }));
        resolve(null);
        return;
      }

      for (const part of parts) {
        if (isHostilePath(part.relativePath)) {
          console.warn(`[${logPrefix}] Blocked hostile path: ${part.relativePath}`);
          next(new ValidationError('Absolute paths or directory traversal are not allowed', { code: 'invalid-path' }));
          resolve(null);
          return;
        }
      }

      resolve({ parts, projectLabel, runAi });
    });

    req.pipe(busboyInstance);
  });
}
