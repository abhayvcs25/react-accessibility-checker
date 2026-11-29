import { createHash } from 'node:crypto';
import {
  PROJECT_INTAKE_LIMITS,
  isAllowedExtension,
  isConfigFile,
  isDeniedSegment,
  isSecretFilename,
} from './projectIntakeLimits.js';

export interface ProjectFileResult {
  relativePath: string;
  status: 'accepted' | 'ignored' | 'rejected';
  byteLength: number;
  reason: string | null;
}

export interface ProjectIntakeResponse {
  snapshotId: string | null;
  projectLabel: string | null;
  completeness: 'complete' | 'partial';
  files: ProjectFileResult[];
  counts: {
    selected: number;
    accepted: number;
    ignored: number;
    rejected: number;
    omitted: number;
  };
  omissionReasons: string[];
}

export interface ParsedPart {
  relativePath: string;
  /** Retained bytes: at most PROJECT_INTAKE_LIMITS.maxFileBytes of this part. */
  content: Buffer;
  /** True size of the part as it streamed in, including bytes we did not retain. */
  byteLength: number;
}

export function isHostilePath(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return true;
  // Check NUL and control characters
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  // Absolute paths (POSIX / or Windows \)
  if (raw.startsWith('/') || raw.startsWith('\\')) return true;
  // UNC paths
  if (raw.startsWith('//') || raw.startsWith('\\\\')) return true;
  // Drive letter prefix (e.g. C:, D:)
  if (/^[a-zA-Z]:/.test(raw)) return true;

  // Traversal check
  const replaced = raw.replace(/\\/g, '/');
  if (replaced.startsWith('../') || replaced === '..') return true;
  const segments = replaced.split('/');
  if (segments.some((s) => s === '..')) return true;

  return false;
}

export function normalizePath(raw: string): string | null {
  if (isHostilePath(raw)) return null;

  const replaced = raw.replace(/\\/g, '/');
  const segments = replaced.split('/').filter((s) => s.length > 0 && s !== '.');

  if (segments.length === 0) return null;
  if (segments.length > PROJECT_INTAKE_LIMITS.maxPathSegments) return null;

  const normalized = segments.join('/');
  if (normalized.length > PROJECT_INTAKE_LIMITS.maxRelativePathLength) return null;
  if (normalized.includes('\\')) return null;

  return normalized;
}

/** UTF-8 BOM, stripped before the text check so a BOM is not read as binary. */
const UTF8_BOM = 0xef;

/**
 * Text-encoding check: NUL or other control bytes (other than tab, newline and
 * carriage return) in the first 8 KB mean this is a binary file that happens to
 * carry an allowed extension. We only ever see the retained prefix here, which is
 * enough because the retained prefix is longer than the window.
 */
function isBinaryContent(content: Buffer): boolean {
  const start = content[0] === UTF8_BOM && content[1] === 0xbb && content[2] === 0xbf ? 3 : 0;
  const limit = Math.min(content.length, start + 8192);
  for (let i = start; i < limit; i++) {
    const byte = content[i]!;
    if (byte === 0 || (byte <= 0x08) || byte === 0x0b || byte === 0x0c || (byte >= 0x0e && byte <= 0x1f)) {
      return true;
    }
  }
  return false;
}

export function classifyFile(
  relativePath: string,
  part: ParsedPart,
): { status: ProjectFileResult['status']; reason: string | null } {  const segments = relativePath.split('/');
  const filename = segments[segments.length - 1] ?? '';
  const ext = filename.includes('.') ? filename.slice(filename.lastIndexOf('.')) : '';

  for (const segment of segments) {
    if (isDeniedSegment(segment)) {
      return { status: 'ignored', reason: 'secret-or-dependency-path' };
    }
  }

  if (isSecretFilename(filename)) {
    return { status: 'ignored', reason: 'secret-file' };
  }

  if (isConfigFile(filename)) {
    if (part.byteLength > PROJECT_INTAKE_LIMITS.maxConfigFileBytes) {
      return { status: 'ignored', reason: 'config-too-large' };
    }
    return { status: 'accepted', reason: null };
  }

  if (isAllowedExtension(ext)) {
    if (part.byteLength > PROJECT_INTAKE_LIMITS.maxFileBytes) {
      return { status: 'rejected', reason: 'file-too-large' };
    }
    if (isBinaryContent(part.content)) {
      return { status: 'ignored', reason: 'binary-content' };
    }
    return { status: 'accepted', reason: null };
  }

  return { status: 'ignored', reason: 'unsupported-extension' };
}

export function computeSnapshotId(
  acceptedFiles: Array<{ relativePath: string; content: Buffer }>,
): string | null {
  if (acceptedFiles.length === 0) return null;
  const sorted = [...acceptedFiles].sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );
  const parts = sorted.map((f) => {
    const fileHash = createHash('sha256').update(f.content).digest('hex');
    return `${f.relativePath}\n${fileHash}`;
  });
  return createHash('sha256').update(parts.join('')).digest('hex');
}

export interface ProjectIntakeWithAccepted {
  manifest: ProjectIntakeResponse;
  acceptedFiles: Array<{ relativePath: string; content: Buffer }>;
}

export async function processProjectIntake(
  parts: ParsedPart[],
  projectLabel: string | null,
): Promise<ProjectIntakeResponse> {
  const { manifest } = await processProjectIntakeWithAccepted(parts, projectLabel);
  return manifest;
}

export async function processProjectIntakeWithAccepted(
  parts: ParsedPart[],
  projectLabel: string | null,
): Promise<ProjectIntakeWithAccepted> {
  const omissionReasons: string[] = [];
  let totalAcceptedBytes = 0;
  let acceptedCount = 0;
  let inspectedCount = 0;
  const seenPaths = new Set<string>();
  const files: ProjectFileResult[] = [];
  const acceptedFiles: Array<{ relativePath: string; content: Buffer }> = [];

  for (const part of parts) {
    if (inspectedCount >= PROJECT_INTAKE_LIMITS.maxInspectedFiles) {
      omissionReasons.push('inspected-file-cap');
      break;
    }
    inspectedCount++;

    const normalized = normalizePath(part.relativePath);
    if (!normalized) {
      files.push({
        relativePath: part.relativePath.slice(0, PROJECT_INTAKE_LIMITS.maxRelativePathLength),
        status: 'rejected',
        byteLength: part.byteLength,
        reason: 'invalid-path',
      });
      continue;
    }

    if (seenPaths.has(normalized)) {
      files.push({
        relativePath: normalized,
        status: 'rejected',
        byteLength: part.byteLength,
        reason: 'duplicate-path',
      });
      continue;
    }
    seenPaths.add(normalized);

    const { status, reason } = classifyFile(normalized, part);

    if (status === 'accepted') {
      if (acceptedCount >= PROJECT_INTAKE_LIMITS.maxAcceptedFiles) {
        omissionReasons.push('accepted-file-cap');
        files.push({
          relativePath: normalized,
          status: 'ignored',
          byteLength: part.byteLength,
          reason: 'accepted-file-cap',
        });
        continue;
      }
      if (totalAcceptedBytes + part.byteLength > PROJECT_INTAKE_LIMITS.maxTotalAcceptedBytes) {
        omissionReasons.push('total-byte-cap');
        files.push({
          relativePath: normalized,
          status: 'ignored',
          byteLength: part.byteLength,
          reason: 'total-byte-cap',
        });
        continue;
      }
      totalAcceptedBytes += part.byteLength;
      acceptedCount++;
      acceptedFiles.push({ relativePath: normalized, content: part.content });
    }

    files.push({
      relativePath: normalized,
      status,
      byteLength: part.byteLength,
      reason,
    });
  }

  const uninspectedCount = parts.length - inspectedCount;
  const omittedCount =
    files.filter(
      (f) =>
        f.reason === 'accepted-file-cap' ||
        f.reason === 'total-byte-cap' ||
        f.reason === 'inspected-file-cap',
    ).length + uninspectedCount;

  const snapshotId = computeSnapshotId(acceptedFiles);

  const boundedLabel = projectLabel
    ? projectLabel.slice(0, PROJECT_INTAKE_LIMITS.maxProjectLabelLength)
    : null;

  const manifest: ProjectIntakeResponse = {
    snapshotId,
    projectLabel: boundedLabel,
    completeness: omissionReasons.length === 0 && uninspectedCount === 0 ? 'complete' : 'partial',
    files,
    counts: {
      selected: parts.length,
      accepted: acceptedCount,
      ignored: files.filter((f) => f.status === 'ignored').length,
      rejected: files.filter((f) => f.status === 'rejected').length,
      omitted: omittedCount,
    },
    omissionReasons: [...new Set(omissionReasons)],
  };

  return { manifest, acceptedFiles };
}
