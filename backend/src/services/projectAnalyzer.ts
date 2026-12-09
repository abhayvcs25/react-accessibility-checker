import type { AdvisoryReport, AnalyzeIssue, AnalyzeSummary } from '../types/checker.js';
import type { ProjectIndex, ReactSourceLocation } from '../types/reactProject.js';
import type { ProjectIntakeResponse } from './projectIntake.js';
import type {
  ProjectionOmission,
  SourceMappingEntry,
} from './reactStaticProjection.js';
import type { ProjectRuleCoverageEntry, ProjectSchedulingBudget } from './reactProjectAdapter.js';
import type { ProjectCandidateGroup } from './reactProjectCandidates.js';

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
