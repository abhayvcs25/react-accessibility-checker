import type { AnalyzeIssue, AnalyzeSummary } from '../types/checker.js';
import type { ProjectIndex, ReactSourceLocation } from '../types/reactProject.js';
import { processProjectIntakeWithAccepted, type ParsedPart, type ProjectIntakeResponse } from './projectIntake.js';
import { buildProjectIndex } from './reactProjectIndex.js';
import {
  buildStaticProjectionResult,
  type ProjectionOmission,
  type SourceMappingEntry,
} from './reactStaticProjection.js';
import { runBareIbmScan } from './checker.js';

export interface ProjectIbmIssue extends AnalyzeIssue {
  inputKind: 'native-html' | 'static-projection';
  sourceMapping: 'available' | 'unavailable';
  sourceLocation?: ReactSourceLocation;
}

export interface ProjectIbmArtifact {
  id: string;
  file: string;
  inputKind: 'native-html' | 'static-projection';
  shell: 'user-html' | 'generated';
  rootKind: 'native-html' | 'route-candidate' | 'unreferenced-module';
  routePath?: string;
  ibmStatus: 'scanned' | 'not_scanned' | 'error';
  error?: string;
  summary: AnalyzeSummary;
  issues: ProjectIbmIssue[];
  omissions: ProjectionOmission[];
}

export interface ProjectIbmReport {
  status: 'complete' | 'partial';
  scanCount: number;
  pageRoots: 'resolved' | 'none' | 'ambiguous';
  skippedRoots: ProjectionOmission[];
  summary: AnalyzeSummary;
  artifacts: ProjectIbmArtifact[];
}

export interface ProjectAnalyzeResult {
  manifest: ProjectIntakeResponse;
  index: ProjectIndex;
  ibm: ProjectIbmReport;
  advisoryReport: null;
  modelsStatus: 'not_run_in_this_stage';
}

function emptySummary(): AnalyzeSummary {
  return {
    total: 0,
    violations: 0,
    potentialViolations: 0,
    recommendations: 0,
    potentialRecommendations: 0,
    manual: 0,
  };
}

function normalizeDomPath(path: string): string {
  // Normalize `/html/body/main/img` -> `/html[1]/body[1]/main[1]/img[1]` for matching
  return path
    .split('/')
    .map((seg) => {
      if (!seg) return '';
      return /\[\d+\]$/.test(seg) ? seg : `${seg}[1]`;
    })
    .join('/');
}

function matchSourceLocation(
  domPath: string,
  sourceMapping: SourceMappingEntry[] | 'unavailable',
): ReactSourceLocation | undefined {
  if (sourceMapping === 'unavailable' || !domPath) return undefined;
  const exact = sourceMapping.find((entry) => entry.generatedPath === domPath);
  if (exact) {
    return {
      file: exact.sourceFile,
      startLine: exact.startLine,
      startColumn: exact.startColumn,
      endLine: exact.endLine,
      endColumn: exact.endColumn,
      startOffset: 0,
      endOffset: 0,
    };
  }
  const normalized = normalizeDomPath(domPath);
  const normMatch = sourceMapping.find((entry) => entry.generatedPath === normalized);
  if (normMatch) {
    return {
      file: normMatch.sourceFile,
      startLine: normMatch.startLine,
      startColumn: normMatch.startColumn,
      endLine: normMatch.endLine,
      endColumn: normMatch.endColumn,
      startOffset: 0,
      endOffset: 0,
    };
  }
  return undefined;
}

export type BareIbmScanner = typeof runBareIbmScan;

export async function analyzeProject(
  parts: ParsedPart[],
  projectLabel: string | null = null,
  scanner: BareIbmScanner = runBareIbmScan,
): Promise<ProjectAnalyzeResult> {
  const { manifest, acceptedFiles } = await processProjectIntakeWithAccepted(parts, projectLabel);
  const index = await buildProjectIndex(acceptedFiles, manifest.snapshotId);

  const fileTextMap = new Map<string, string>();
  for (const f of acceptedFiles) {
    fileTextMap.set(f.relativePath, f.content.toString('utf8'));
  }

  const projectionResult = buildStaticProjectionResult(index, fileTextMap);
  const artifacts: ProjectIbmArtifact[] = [];
  const totalSummary = emptySummary();
  let scanCount = 0;

  for (const artifact of projectionResult.artifacts) {
    if (artifact.ibmStatus === 'not_scanned' || !artifact.html.trim()) {
      artifacts.push({
        id: artifact.id,
        file: artifact.file,
        inputKind: artifact.inputKind,
        shell: artifact.shell,
        rootKind: artifact.rootKind,
        ...(artifact.routePath ? { routePath: artifact.routePath } : {}),
        ibmStatus: 'not_scanned',
        summary: emptySummary(),
        issues: [],
        omissions: artifact.omissions,
      });
      continue;
    }

    try {
      const scan = await scanner(artifact.html, `project-${artifact.inputKind}`);
      scanCount++;
      totalSummary.total += scan.summary.total;
      totalSummary.violations += scan.summary.violations;
      totalSummary.potentialViolations += scan.summary.potentialViolations;
      totalSummary.recommendations += scan.summary.recommendations;
      totalSummary.potentialRecommendations += scan.summary.potentialRecommendations;
      totalSummary.manual += scan.summary.manual;

      const mappedIssues: ProjectIbmIssue[] = scan.issues.map((issue) => {
        const loc = matchSourceLocation(issue.path, artifact.sourceMapping);
        return {
          ...issue,
          inputKind: artifact.inputKind,
          sourceMapping: loc ? 'available' : 'unavailable',
          ...(loc ? { sourceLocation: loc } : {}),
        };
      });

      artifacts.push({
        id: artifact.id,
        file: artifact.file,
        inputKind: artifact.inputKind,
        shell: artifact.shell,
        rootKind: artifact.rootKind,
        ...(artifact.routePath ? { routePath: artifact.routePath } : {}),
        ibmStatus: 'scanned',
        summary: scan.summary,
        issues: mappedIssues,
        omissions: artifact.omissions,
      });
    } catch (err) {
      artifacts.push({
        id: artifact.id,
        file: artifact.file,
        inputKind: artifact.inputKind,
        shell: artifact.shell,
        rootKind: artifact.rootKind,
        ...(artifact.routePath ? { routePath: artifact.routePath } : {}),
        ibmStatus: 'error',
        error: err instanceof Error ? err.message : 'IBM scan failed for artifact.',
        summary: emptySummary(),
        issues: [],
        omissions: artifact.omissions,
      });
    }
  }

  const hasDynamicRoutes = index.routeCandidates.some((r) => r.element === 'dynamic');
  const hasPartialArtifact =
    artifacts.some((a) => a.ibmStatus !== 'scanned' || a.omissions.length > 0) ||
    projectionResult.pageRoots === 'ambiguous' ||
    projectionResult.skippedRoots.length > 0 ||
    hasDynamicRoutes ||
    manifest.completeness === 'partial' ||
    index.completeness === 'partial';

  return {
    manifest,
    index,
    ibm: {
      status: hasPartialArtifact ? 'partial' : 'complete',
      scanCount,
      pageRoots: projectionResult.pageRoots,
      skippedRoots: projectionResult.skippedRoots,
      summary: totalSummary,
      artifacts,
    },
    advisoryReport: null,
    modelsStatus: 'not_run_in_this_stage',
  };
}
