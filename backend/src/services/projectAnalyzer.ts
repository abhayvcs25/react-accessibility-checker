import type { AdvisoryReport, AnalyzeIssue, AnalyzeSummary } from '../types/checker.js';
import type { ProjectIndex, ReactSourceLocation } from '../types/reactProject.js';
import { MODEL_CANDIDATES } from '../ai/config.js';
import { processProjectIntakeWithAccepted, type ParsedPart, type ProjectIntakeResponse } from './projectIntake.js';
import { buildProjectIndex } from './reactProjectIndex.js';
import {
  buildStaticProjectionResult,
  type ProjectionOmission,
  type SourceMappingEntry,
} from './reactStaticProjection.js';
import { runBareIbmScan } from './checker.js';
import { runContextualAssessmentJobs } from './contextualAssessmentScheduler.js';
import { aggregateAdvisoryReport } from './reportAggregation.js';
import {
  adaptReactProjectIndex,
  type ProjectRuleCoverageEntry,
  type ProjectSchedulingBudget,
} from './reactProjectAdapter.js';
import type { ProjectCandidateGroup } from './reactProjectCandidates.js';
import { buildProjectFixingPrompt } from './projectFixingPrompt.js';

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
  ruleCoverage: ProjectRuleCoverageEntry[];
  candidateGroups: ProjectCandidateGroup[];
  budget: ProjectSchedulingBudget;
  advisoryReport: AdvisoryReport;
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

export function matchSourceLocation(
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
export type ProjectSchedulerFn = typeof runContextualAssessmentJobs;

export async function analyzeProject(
  parts: ParsedPart[],
  projectLabel: string | null = null,
  scanner: BareIbmScanner = runBareIbmScan,
  schedulerFn: ProjectSchedulerFn = runContextualAssessmentJobs,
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

  const ibm: ProjectIbmReport = {
    status: hasPartialArtifact ? 'partial' : 'complete',
    scanCount,
    pageRoots: projectionResult.pageRoots,
    skippedRoots: projectionResult.skippedRoots,
    summary: totalSummary,
    artifacts,
  };

  // Prompt 04: Adapt project index + IBM results and schedule six-model batch ONCE
  const adapted = adaptReactProjectIndex(index, artifacts);
  const allIbmIssues = artifacts.flatMap((a) => (a.ibmStatus === 'scanned' ? a.issues : []));
  let aiOutcomes: Parameters<typeof aggregateAdvisoryReport>[1] = [];
  let aiSchedulerFailed = false;

  try {
    const execution = await schedulerFn(
      adapted.adapterResult,
      manifest.snapshotId ?? '',
      manifest.projectLabel ?? 'react-project',
      { sourceKind: 'react-project' },
    );
    aiOutcomes = execution.outcomes;
  } catch {
    aiSchedulerFailed = true;
    console.error(
      '[analyze-project] Contextual AI scheduling failed; IBM accessibility results are unaffected.',
    );
  }

  const advisoryReport = aggregateAdvisoryReport(
    Object.values(MODEL_CANDIDATES),
    aiOutcomes,
    allIbmIssues,
  );
  if (aiSchedulerFailed) {
    advisoryReport.status = 'failed';
  }
  advisoryReport.fixingPrompt = buildProjectFixingPrompt({
    manifest,
    index,
    ibm,
    ruleCoverage: adapted.ruleCoverage,
    advisoryReport,
  });

  return {
    manifest,
    index,
    ibm,
    ruleCoverage: adapted.ruleCoverage,
    candidateGroups: adapted.candidateGroups,
    budget: adapted.budget,
    advisoryReport,
  };
}
