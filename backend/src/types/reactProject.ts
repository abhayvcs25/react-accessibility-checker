import type { ReactSourceLocation, ReactTarget } from './reactSource.js';
export type { ReactSourceLocation, ReactTarget };

export interface ProjectIndexFileStatus {
  relativePath: string;
  status: 'parsed' | 'ignored-non-script' | 'parse-error' | 'omitted';
  reason: string | null;
  byteLength?: number;
}

export type ImportEdgeStatus =
  | 'resolved'
  | 'unresolved'
  | 'ambiguous'
  | 'external'
  | 'dynamic'
  | 'rejected-path';

export interface ImportEdge {
  from: string;
  specifier: string;
  resolvedPath: string | null;
  status: ImportEdgeStatus;
  cycle: boolean;
  isDynamic: boolean;
  typeOnly?: boolean;
}

export interface ExportRecord {
  file: string;
  name: string;
  localName: string | null;
  kind: 'named' | 'default' | 'star';
  anonymous?: boolean;
  targetModule?: string | null;
}

export type ComponentRefStatus =
  | 'resolved'
  | 'unresolved'
  | 'ambiguous'
  | 'external'
  | 'dynamic'
  | 'local';

export interface ComponentReference {
  file: string;
  tag: string;
  status: ComponentRefStatus;
  targetFile: string | null;
  targetExport: string | null;
  loc: ReactSourceLocation;
}

export interface RouteCandidate {
  path: string;
  file: string;
  element: string; // JSX tag or "dynamic"
  loc: ReactSourceLocation;
}

export interface ProjectIndexParseError {
  file: string;
  line?: number;
  column?: number;
  message: string;
}

export type ProjectIndexTarget = ReactTarget & {
  /** Target ID in project format: proj:{snapshotId}:{relativePath}:{startLine}:{startColumn}:{kind} */
  projectId: string;
};

export interface ProjectIndex {
  snapshotId: string | null;
  completeness: 'complete' | 'partial';
  files: ProjectIndexFileStatus[];
  parseErrors: ProjectIndexParseError[];
  imports: ImportEdge[];
  exports: ExportRecord[];
  componentReferences: ComponentReference[];
  targets: ProjectIndexTarget[];
  limitsHit: string[];
  aliasConfig: 'available' | 'unavailable';
  externalImportCount: number;
  routeCandidates: RouteCandidate[];
}

export interface ProjectIndexResponse {
  manifest: import('../services/projectIntake.js').ProjectIntakeResponse;
  index: ProjectIndex;
}
