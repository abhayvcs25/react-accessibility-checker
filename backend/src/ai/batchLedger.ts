import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import {
  MODEL_CANDIDATES,
  type AiProviderId,
  type CandidateModelId,
} from './config.js';
import {
  validateAssessment,
  type JsonValue,
} from './assessmentValidation.js';

export type { JsonValue } from './assessmentValidation.js';

const LEDGER_SCHEMA_VERSION = 5;
const DEFAULT_RETENTION_DAYS = 7;
export const DEFAULT_ATTEMPT_LEASE_MS = 180_000;
const MAX_NORMALIZED_RESULT_BYTES = 1_000_000;

const TERMINAL_STATUSES = [
  'succeeded',
  'invalid_response',
  'retryable_failed',
  'permanent_failed',
  'blocked',
  'unknown_outcome',
] as const;

export type BatchStatus =
  | 'queued'
  | 'in_progress'
  | 'succeeded'
  | 'partial'
  | 'failed';

export type JobStatus =
  | 'queued'
  | 'in_progress'
  | (typeof TERMINAL_STATUSES)[number];

export type AttemptStatus = Exclude<JobStatus, 'queued' | 'in_progress'> | 'in_progress';

export type ValidationStatus = 'valid' | 'invalid' | 'not_run';

export interface BatchLedgerOptions {
  filePath?: string;
  retentionDays?: number;
  attemptLeaseMs?: number;
  environment?: NodeJS.ProcessEnv;
}

export interface CreateAnalysisInput {
  analysisId: string;
  projectId: string;
  snapshotId?: string | null;
  mode: 'local' | 'distributed';
  targetCeiling: number;
  extractedTargetCount?: number;
  eligibleTargetCount?: number;
}

export interface AnalysisRecord {
  analysisId: string;
  projectId: string;
  snapshotId: string | null;
  mode: 'local' | 'distributed';
  status: 'accepted' | 'in_progress' | 'succeeded' | 'partial' | 'failed' | 'cancelled';
  targetCeiling: number;
  extractedTargetCount: number;
  eligibleTargetCount: number;
  queuedTargetCount: number;
  completedTargetCount: number;
  skippedTargetCount: number;
  insufficientContextCount: number;
  technicallyFailedCount: number;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface DistributedJobCounts {
  ibm: {
    total: number;
    queued: number;
    running: number;
    completed: number;
    failed: number;
    skipped: number;
  };
  ai: {
    total: number;
    queued: number;
    running: number;
    completed: number;
    failed: number;
    insufficientContext: number;
  };
}

export interface DistributedAiOutcomeRecord {
  jobId: string;
  projectId: string;
  targetId: string;
  providerId: AiProviderId;
  modelId: CandidateModelId;
  status: string;
  attemptCount: number;
  attemptedModelIds: string[];
  requestPayload: JsonValue | null;
  leaseExpiresAt: number | null;
  ruleIds: string[];
  results: Array<{
    ruleId: string;
    status: TargetRuleResultInput['status'];
    explanation: string;
    evidenceRefIds: string[];
    confidence: number | null;
  }>;
}

export interface CreateArtifactInput {
  artifactId: string;
  analysisId: string;
  filePath: string;
  html?: string | null;
  payloadHash?: string | null;
  inputKind: 'native-html' | 'static-projection';
  shellKind: 'user-html' | 'generated';
  rootKind: 'native-html' | 'route-candidate' | 'unreferenced-module';
  routePath?: string | null;
  ibmStatus?: 'queued' | 'in_progress' | 'scanned' | 'not_scanned' | 'error';
  sourceMapping: 'available' | 'unavailable';
  errorMessage?: string | null;
}

export interface CreateTargetInput {
  targetId: string;
  analysisId: string;
  projectId: string;
  targetKind: string;
  filePath?: string | null;
  startLine?: number | null;
  startColumn?: number | null;
  endLine?: number | null;
  endColumn?: number | null;
  sourceExcerpt?: string | null;
  domPath?: string | null;
  htmlSnippet?: string | null;
}

export interface TargetRuleEligibilityInput {
  analysisId: string;
  targetId: string;
  ruleId: string;
  status: 'eligible' | 'skipped';
  reason?: string | null;
  evidenceRefIds?: readonly string[];
}

export interface CreateIbmArtifactJobInput {
  ibmJobId: string;
  analysisId: string;
  artifactId: string;
  workerInstanceId?: string | null;
  fencingToken?: string | null;
}

export interface IbmFindingInput {
  findingId: string;
  ibmJobId: string;
  artifactId: string;
  ruleId: string;
  level: string;
  message?: string | null;
  domPath?: string | null;
  snippet?: string | null;
  sourceFile?: string | null;
  startLine?: number | null;
  startColumn?: number | null;
  endLine?: number | null;
  endColumn?: number | null;
}

export interface CreateAiTargetJobInput {
  aiJobId: string;
  analysisId: string;
  targetId: string;
  ruleIds: readonly string[];
  providerId?: AiProviderId;
  modelId?: CandidateModelId;
  requestPayload?: JsonValue;
  evidenceRefIds?: readonly string[];
}

export interface ExpiredAiTargetJob {
  aiJobId: string;
  analysisId: string;
  targetId: string;
  activeAttemptId: string;
  fencingToken: string;
  workerInstanceId: string | null;
  providerId: AiProviderId;
  modelId: CandidateModelId;
  attemptCount: number;
  attemptedModelIds: string[];
  leaseExpiresAt: number;
  requestPayload: JsonValue;
}

export interface RecoverExpiredAiTargetJobInput {
  aiJobId: string;
  activeAttemptId: string;
  fencingToken: string;
  now: number;
  nextAttempt?: {
    attemptId: string;
    fencingToken: string;
    providerId: AiProviderId;
    modelId: CandidateModelId;
    requestPayload: JsonValue;
  };
}

export type RecoverExpiredAiTargetJobResult =
  | {
      kind: 'requeued';
      aiJobId: string;
      analysisId: string;
      targetId: string;
      attemptId: string;
      fencingToken: string;
      providerId: AiProviderId;
      modelId: CandidateModelId;
    }
  | {
      kind: 'terminalized';
      aiJobId: string;
      analysisId: string;
    };

export interface TargetRuleResultInput {
  aiJobId: string;
  attemptId: string;
  fencingToken: string;
  targetId: string;
  ruleId: string;
  status: 'potential_issue' | 'no_issue_detected' | 'insufficient_context';
  explanation: string;
  evidenceRefIds: readonly string[];
  confidence?: number | null;
  providerId: AiProviderId;
  modelId: CandidateModelId;
  schemaVersion: string;
}

export type TargetAssessmentStatus =
  | 'potential_issue'
  | 'no_issue_detected'
  | 'insufficient_context'
  | 'cannot_be_assessed';

export function deriveTargetAssessmentStatus(
  statuses: readonly TargetRuleResultInput['status'][],
): TargetAssessmentStatus {
  if (statuses.length === 0) return 'cannot_be_assessed';
  if (statuses.includes('potential_issue')) return 'potential_issue';
  if (statuses.every((status) => status === 'no_issue_detected')) {
    return 'no_issue_detected';
  }
  return 'insufficient_context';
}

export interface RegisterModelInput {
  modelId: string;
  providerId: AiProviderId;
  verificationStatus: 'unverified' | 'partially_verified' | 'verified';
  operatorEnabled: boolean;
  credentialEnvName?: string | null;
  apiFormat?: string | null;
  contextTokens?: number | null;
  maxOutputTokens?: number | null;
  verifiedAt?: number | null;
  metadata?: JsonValue;
}

export interface WorkerEventInput {
  eventId: string;
  workerInstanceId: string;
  workerType: 'ibm' | 'ai';
  jobId: string;
  eventType: string;
  fencingToken?: string | null;
  payload?: JsonValue;
}

export interface CreateBatchInput {
  projectId: string;
  sourceKind: string;
  projectLabel?: string;
  contentHash: string;
  extractionVersion: string;
  ruleRegistryVersion: string;
  promptVersion: string;
  schemaVersion: string;
  plannedJobCount: number;
}

export interface CreateJobInput {
  batchId: string;
  providerId: AiProviderId;
  modelId: CandidateModelId;
  componentId: string;
  ruleIds: readonly string[];
  contextHash: string;
  evidenceRefIds: readonly string[];
  requestPayloadHash: string;
  promptVersion: string;
  schemaVersion: string;
  modelConfigHash: string;
}

export interface BatchRecord {
  batchId: string;
  projectId: string;
  snapshotId: string;
  status: BatchStatus;
  promptVersion: string;
  schemaVersion: string;
  plannedJobCount: number;
  terminalJobCount: number;
  createdAt: number;
  completedAt: number | null;
}

export interface JobRecord {
  jobId: string;
  batchId: string;
  idempotencyKey: string;
  providerId: AiProviderId;
  modelId: CandidateModelId;
  componentId: string;
  ruleIds: string[];
  contextHash: string;
  evidenceRefIds: string[];
  requestPayloadHash: string;
  promptVersion: string;
  schemaVersion: string;
  modelConfigHash: string;
  status: JobStatus;
  createdAt: number;
  startedAt: number | null;
  completedAt: number | null;
  resultId: string | null;
  validationStatus: ValidationStatus;
  inputTokens: number | null;
  outputTokens: number | null;
  errorClass: string | null;
  retryAfterMs: number | null;
}

export interface AttemptRecord {
  attemptId: string;
  jobId: string;
  attemptNumber: number;
  fencingToken: string | null;
  status: AttemptStatus;
  requestStartedAt: number;
  responseReceivedAt: number | null;
  providerRequestId: string | null;
  httpStatus: number | null;
  finishReason: string | null;
  retryAfterMs: number | null;
  errorClass: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedInputTokens: number | null;
  estimatedOutputTokens: number | null;
  validationStatus: ValidationStatus;
}

export interface BudgetHistoryRecord {
  providerId: AiProviderId;
  modelId: CandidateModelId;
  requestStartedAt: number;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedInputTokens: number | null;
  estimatedOutputTokens: number | null;
}

export interface AssessmentResultRecord {
  resultId: string;
  jobId: string;
  attemptId: string;
  schemaVersion: string;
  validationStatus: 'valid';
  normalizedResult: JsonValue;
  createdAt: number;
}

export interface BeginAttemptOptions {
  retryRequested?: boolean;
  acknowledgePossibleDuplicate?: boolean;
  estimatedInputTokens?: number;
  estimatedOutputTokens?: number;
  workerInstanceId?: string;
  fencingToken?: string;
}

export interface CompleteAttemptInput {
  status: Exclude<AttemptStatus, 'in_progress'>;
  fencingToken?: string;
  providerRequestId?: string | null;
  httpStatus?: number | null;
  finishReason?: string | null;
  retryAfterMs?: number | null;
  errorClass?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  estimatedInputTokens?: number | null;
  estimatedOutputTokens?: number | null;
  validationStatus: ValidationStatus;
  normalizedResult?: JsonValue;
}

interface DatabaseRow extends Record<string, SQLOutputValue> {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredText(value: string, field: string, maxLength = 256): string {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value.length > maxLength
  ) {
    throw new TypeError(`${field} must be a non-empty string of at most ${maxLength} characters.`);
  }
  return value;
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function canonicalize(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (isRecord(value)) {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Normalized results must contain plain JSON objects.');
    }
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, canonicalize(child)]),
    );
  }
  throw new TypeError('The value is not valid JSON data.');
}

function serializeCanonical(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function requireSha256(value: string, field: string): string {
  requiredText(value, field, 64);
  if (!/^[a-f0-9]{64}$/i.test(value)) {
    throw new TypeError(`${field} must be a SHA-256 hex digest.`);
  }
  return value.toLowerCase();
}

function parseRetentionDays(
  configured: string | undefined,
  override: number | undefined,
): number {
  if (override !== undefined) {
    if (!Number.isSafeInteger(override) || override < 1 || override > 3650) {
      throw new RangeError('retentionDays must be an integer from 1 through 3650.');
    }
    return override;
  }
  if (configured === undefined || configured.trim() === '') {
    return DEFAULT_RETENTION_DAYS;
  }
  if (!/^[1-9]\d{0,3}$/.test(configured.trim())) {
    throw new RangeError(
      'USAGE_LEDGER_RETENTION_DAYS must be an integer from 1 through 3650.',
    );
  }
  const days = Number(configured);
  if (days > 3650) {
    throw new RangeError(
      'USAGE_LEDGER_RETENTION_DAYS must be an integer from 1 through 3650.',
    );
  }
  return days;
}

function toNumber(value: SQLOutputValue | undefined): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error('The AI batch ledger contains an invalid numeric value.');
  }
  return value;
}

function toNullableNumber(value: SQLOutputValue | undefined): number | null {
  return value === null || value === undefined ? null : toNumber(value);
}

function toText(value: SQLOutputValue | undefined): string {
  if (typeof value !== 'string') {
    throw new Error('The AI batch ledger contains an invalid text value.');
  }
  return value;
}

function toNullableText(value: SQLOutputValue | undefined): string | null {
  return value === null || value === undefined ? null : toText(value);
}

function parseStringArray(value: SQLOutputValue | undefined): string[] {
  const parsed: unknown = JSON.parse(toText(value));
  if (
    !Array.isArray(parsed) ||
    parsed.some((item) => typeof item !== 'string')
  ) {
    throw new Error('The AI batch ledger contains an invalid string list.');
  }
  return parsed;
}

function parseJsonValue(value: string): JsonValue {
  const parsed: unknown = JSON.parse(value);
  return parsed as JsonValue;
}

function assertTokenCount(value: number | null | undefined, field: string): void {
  if (
    value !== undefined &&
    value !== null &&
    (!Number.isSafeInteger(value) || value < 0)
  ) {
    throw new RangeError(`${field} must be a non-negative integer or null.`);
  }
}

function isProcessAlive(processId: number): boolean {
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    if (isRecord(error) && error.code === 'ESRCH') {
      return false;
    }
    return true;
  }
}

export function deriveJobIdempotencyKey(
  input: CreateJobInput,
  snapshot: {
    projectId: string;
    contentHash: string;
    extractionVersion: string;
    ruleRegistryVersion: string;
  },
): string {
  const ruleIds = [...new Set(input.ruleIds)].sort();
  return sha256(
    serializeCanonical({
      projectId: snapshot.projectId,
      snapshotContentHash: snapshot.contentHash,
      extractionVersion: snapshot.extractionVersion,
      ruleRegistryVersion: snapshot.ruleRegistryVersion,
      providerId: input.providerId,
      modelId: input.modelId,
      componentId: input.componentId,
      ruleIds,
      evidenceRefIds: [...new Set(input.evidenceRefIds)].sort(),
      contextHash: input.contextHash,
      requestPayloadHash: input.requestPayloadHash,
      promptVersion: input.promptVersion,
      schemaVersion: input.schemaVersion,
      modelConfigHash: input.modelConfigHash,
    }),
  );
}

export class BatchLedger {
  readonly filePath: string;
  readonly retentionDays: number;
  readonly attemptLeaseMs: number;
  private readonly database: DatabaseSync;
  private readonly ownerInstanceId = randomUUID();
  private readonly ownerProcessId = process.pid;
  private readonly ownerHost = hostname();
  private closed = false;

  constructor(options: BatchLedgerOptions = {}) {
    const environment = options.environment ?? process.env;
    const localDataDirectory = environment.LOCALAPPDATA
      ? join(environment.LOCALAPPDATA, 'ReactAccessibilityChecker')
      : join(homedir(), '.react-accessibility-checker');
    this.filePath =
      options.filePath ??
      (environment.RAC_AI_BATCH_LEDGER_FILE?.trim() || null) ??
      join(localDataDirectory, 'ai-batch-ledger.sqlite');
    this.retentionDays = parseRetentionDays(
      environment.USAGE_LEDGER_RETENTION_DAYS,
      options.retentionDays,
    );
    this.attemptLeaseMs = options.attemptLeaseMs ?? DEFAULT_ATTEMPT_LEASE_MS;
    if (
      !Number.isSafeInteger(this.attemptLeaseMs) ||
      this.attemptLeaseMs < 1_000 ||
      this.attemptLeaseMs > 24 * 60 * 60 * 1_000
    ) {
      throw new RangeError('attemptLeaseMs must be an integer from 1000 through 86400000.');
    }
    mkdirSync(dirname(this.filePath), { recursive: true });
    const existingFile = existsSync(this.filePath);
    this.database = new DatabaseSync(this.filePath, {
      enableForeignKeyConstraints: true,
      timeout: 5_000,
    });
    this.database.exec('PRAGMA busy_timeout = 5000;');
    try {
      this.initializeSchema(existingFile);
      this.cleanupExpiredTerminalJobs();
    } catch (error) {
      this.database.close();
      this.closed = true;
      throw error;
    }
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error('The AI batch ledger is closed.');
    }
  }

  private transaction<T>(operation: () => T): T {
    this.assertOpen();
    this.database.exec('BEGIN IMMEDIATE;');
    try {
      const result = operation();
      this.database.exec('COMMIT;');
      return result;
    } catch (error) {
      this.database.exec('ROLLBACK;');
      throw error;
    }
  }

  private initializePhase2Schema(): void {
    this.transaction(() => {
      const fencingColumn = this.database
        .prepare(
          "SELECT 1 FROM pragma_table_info('attempts') WHERE name = 'fencing_token';",
        )
        .get();
      if (!fencingColumn) {
        this.database.exec('ALTER TABLE attempts ADD COLUMN fencing_token TEXT;');
      }
      const artifactTable = this.database
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'analysis_artifacts';",
        )
        .get();
      if (artifactTable) {
        const artifactHtmlColumn = this.database
          .prepare(
            "SELECT 1 FROM pragma_table_info('analysis_artifacts') WHERE name = 'html_payload';",
          )
          .get();
        if (!artifactHtmlColumn) {
          this.database.exec('ALTER TABLE analysis_artifacts ADD COLUMN html_payload TEXT;');
        }
        for (const [table, column, declaration] of [
          ['ibm_artifact_jobs', 'summary_json', 'TEXT'],
          ['ibm_artifact_jobs', 'finding_count', 'INTEGER NOT NULL DEFAULT 0'],
          ['ai_target_jobs', 'request_payload_json', 'TEXT'],
          ['ai_target_jobs', 'attempt_models_json', 'TEXT NOT NULL DEFAULT \'[]\''],
        ] as const) {
          const tableExists = this.database
            .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?;")
            .get(table);
          if (tableExists) {
            const columnExists = this.database
              .prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?;`)
              .get(column);
            if (!columnExists) {
              this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration};`);
            }
          }
        }
        const artifactHashColumn = this.database
          .prepare(
            "SELECT 1 FROM pragma_table_info('analysis_artifacts') WHERE name = 'payload_hash';",
          )
          .get();
        if (!artifactHashColumn) {
          this.database.exec('ALTER TABLE analysis_artifacts ADD COLUMN payload_hash TEXT;');
        }
      }
      this.database.exec(`
        CREATE TABLE IF NOT EXISTS distributed_analyses (
          analysis_id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          snapshot_id TEXT,
          mode TEXT NOT NULL CHECK (mode IN ('local', 'distributed')),
          status TEXT NOT NULL CHECK (status IN ('accepted', 'in_progress', 'succeeded', 'partial', 'failed', 'cancelled')),
          target_ceiling INTEGER NOT NULL CHECK (target_ceiling >= 1),
          extracted_target_count INTEGER NOT NULL DEFAULT 0 CHECK (extracted_target_count >= 0),
          eligible_target_count INTEGER NOT NULL DEFAULT 0 CHECK (eligible_target_count >= 0),
          queued_target_count INTEGER NOT NULL DEFAULT 0 CHECK (queued_target_count >= 0),
          completed_target_count INTEGER NOT NULL DEFAULT 0 CHECK (completed_target_count >= 0),
          skipped_target_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_target_count >= 0),
          insufficient_context_count INTEGER NOT NULL DEFAULT 0 CHECK (insufficient_context_count >= 0),
          technically_failed_count INTEGER NOT NULL DEFAULT 0 CHECK (technically_failed_count >= 0),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          completed_at INTEGER
        ) STRICT;

        CREATE TABLE IF NOT EXISTS analysis_artifacts (
          artifact_id TEXT PRIMARY KEY,
          analysis_id TEXT NOT NULL REFERENCES distributed_analyses(analysis_id) ON DELETE CASCADE,
          file_path TEXT NOT NULL,
          input_kind TEXT NOT NULL CHECK (input_kind IN ('native-html', 'static-projection')),
          shell_kind TEXT NOT NULL CHECK (shell_kind IN ('user-html', 'generated')),
          root_kind TEXT NOT NULL CHECK (root_kind IN ('native-html', 'route-candidate', 'unreferenced-module')),
          route_path TEXT,
          ibm_status TEXT NOT NULL CHECK (ibm_status IN ('queued', 'in_progress', 'scanned', 'not_scanned', 'error')),
          error_message TEXT,
          source_mapping TEXT NOT NULL CHECK (source_mapping IN ('available', 'unavailable')),
          html_payload TEXT,
          payload_hash TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          UNIQUE (analysis_id, file_path, input_kind, shell_kind)
        ) STRICT;

        CREATE TABLE IF NOT EXISTS analysis_targets (
          target_id TEXT PRIMARY KEY,
          analysis_id TEXT NOT NULL REFERENCES distributed_analyses(analysis_id) ON DELETE CASCADE,
          project_id TEXT NOT NULL,
          target_kind TEXT NOT NULL,
          file_path TEXT,
          start_line INTEGER CHECK (start_line IS NULL OR start_line > 0),
          start_column INTEGER CHECK (start_column IS NULL OR start_column >= 0),
          end_line INTEGER CHECK (end_line IS NULL OR end_line > 0),
          end_column INTEGER CHECK (end_column IS NULL OR end_column >= 0),
          source_excerpt TEXT,
          dom_path TEXT,
          html_snippet TEXT,
          created_at INTEGER NOT NULL,
          UNIQUE (analysis_id, project_id)
        ) STRICT;

        CREATE TABLE IF NOT EXISTS target_rule_eligibility (
          analysis_id TEXT NOT NULL REFERENCES distributed_analyses(analysis_id) ON DELETE CASCADE,
          target_id TEXT NOT NULL REFERENCES analysis_targets(target_id) ON DELETE CASCADE,
          rule_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('eligible', 'skipped')),
          reason TEXT,
          evidence_ref_ids_json TEXT NOT NULL DEFAULT '[]',
          created_at INTEGER NOT NULL,
          PRIMARY KEY (target_id, rule_id)
        ) STRICT;

        CREATE TABLE IF NOT EXISTS ibm_artifact_jobs (
          ibm_job_id TEXT PRIMARY KEY,
          analysis_id TEXT NOT NULL REFERENCES distributed_analyses(analysis_id) ON DELETE CASCADE,
          artifact_id TEXT NOT NULL REFERENCES analysis_artifacts(artifact_id) ON DELETE CASCADE,
          status TEXT NOT NULL CHECK (status IN ('queued', 'in_progress', 'succeeded', 'partial', 'failed')),
          worker_instance_id TEXT,
          fencing_token TEXT,
          summary_json TEXT,
          finding_count INTEGER NOT NULL DEFAULT 0 CHECK (finding_count >= 0),
          lease_expires_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          completed_at INTEGER,
          UNIQUE (analysis_id, artifact_id)
        ) STRICT;

        CREATE TABLE IF NOT EXISTS ibm_findings (
          finding_id TEXT PRIMARY KEY,
          ibm_job_id TEXT NOT NULL REFERENCES ibm_artifact_jobs(ibm_job_id) ON DELETE CASCADE,
          artifact_id TEXT NOT NULL REFERENCES analysis_artifacts(artifact_id) ON DELETE CASCADE,
          rule_id TEXT NOT NULL,
          level TEXT NOT NULL,
          message TEXT,
          dom_path TEXT,
          snippet TEXT,
          source_file TEXT,
          start_line INTEGER CHECK (start_line IS NULL OR start_line > 0),
          start_column INTEGER CHECK (start_column IS NULL OR start_column >= 0),
          end_line INTEGER CHECK (end_line IS NULL OR end_line > 0),
          end_column INTEGER CHECK (end_column IS NULL OR end_column >= 0),
          created_at INTEGER NOT NULL,
          UNIQUE (ibm_job_id, finding_id)
        ) STRICT;

        CREATE TABLE IF NOT EXISTS ai_target_jobs (
          ai_job_id TEXT PRIMARY KEY,
          analysis_id TEXT NOT NULL REFERENCES distributed_analyses(analysis_id) ON DELETE CASCADE,
          target_id TEXT NOT NULL REFERENCES analysis_targets(target_id) ON DELETE CASCADE,
          status TEXT NOT NULL CHECK (status IN ('queued', 'in_progress', 'succeeded', 'partial', 'cannot_be_assessed', 'failed')),
          attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0 AND attempt_count <= 3),
          active_attempt_id TEXT,
          worker_instance_id TEXT,
          model_id TEXT,
          provider_id TEXT,
          fencing_token TEXT,
          lease_expires_at INTEGER,
          request_payload_json TEXT,
          attempt_models_json TEXT NOT NULL DEFAULT '[]',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          completed_at INTEGER,
          UNIQUE (analysis_id, target_id)
        ) STRICT;

        CREATE TABLE IF NOT EXISTS target_rule_results (
          result_id TEXT PRIMARY KEY,
          ai_job_id TEXT NOT NULL REFERENCES ai_target_jobs(ai_job_id) ON DELETE CASCADE,
          attempt_id TEXT,
          target_id TEXT NOT NULL,
          rule_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('potential_issue', 'no_issue_detected', 'insufficient_context')),
          explanation TEXT NOT NULL,
          evidence_ref_ids_json TEXT NOT NULL,
          confidence REAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
          provider_id TEXT NOT NULL,
          model_id TEXT NOT NULL,
          schema_version TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          UNIQUE (ai_job_id, rule_id)
        ) STRICT;

        CREATE TABLE IF NOT EXISTS model_registry (
          model_id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL,
          verification_status TEXT NOT NULL CHECK (verification_status IN ('unverified', 'partially_verified', 'verified')),
          operator_enabled INTEGER NOT NULL DEFAULT 0 CHECK (operator_enabled IN (0, 1)),
          credential_env_name TEXT,
          api_format TEXT,
          context_tokens INTEGER CHECK (context_tokens IS NULL OR context_tokens > 0),
          max_output_tokens INTEGER CHECK (max_output_tokens IS NULL OR max_output_tokens > 0),
          verified_at INTEGER,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          updated_at INTEGER NOT NULL
        ) STRICT;

        CREATE TABLE IF NOT EXISTS worker_events (
          event_id TEXT PRIMARY KEY,
          worker_instance_id TEXT NOT NULL,
          worker_type TEXT NOT NULL CHECK (worker_type IN ('ibm', 'ai')),
          job_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          fencing_token TEXT,
          payload_json TEXT NOT NULL DEFAULT '{}',
          created_at INTEGER NOT NULL,
          UNIQUE (worker_instance_id, job_id, event_type, created_at)
        ) STRICT;

        CREATE INDEX IF NOT EXISTS idx_analysis_artifacts_analysis ON analysis_artifacts(analysis_id, ibm_status);
        CREATE INDEX IF NOT EXISTS idx_analysis_targets_analysis ON analysis_targets(analysis_id);
        CREATE INDEX IF NOT EXISTS idx_target_rules_target_status ON target_rule_eligibility(target_id, status);
        CREATE INDEX IF NOT EXISTS idx_ibm_jobs_status ON ibm_artifact_jobs(status, lease_expires_at);
        CREATE INDEX IF NOT EXISTS idx_ai_jobs_status ON ai_target_jobs(status, lease_expires_at);
        CREATE INDEX IF NOT EXISTS idx_rule_results_job ON target_rule_results(ai_job_id, rule_id);
        CREATE INDEX IF NOT EXISTS idx_worker_events_job ON worker_events(job_id, created_at);
        PRAGMA user_version = 4;
      `);
    });
  }

  private migrateVersion3To4(): void {
    this.database.exec('PRAGMA foreign_keys = OFF;');
    const foreignKeysDisabled = this.database
      .prepare('PRAGMA foreign_keys;')
      .get() as DatabaseRow;
    if (toNumber(foreignKeysDisabled.foreign_keys) !== 0) {
      throw new Error('Could not disable foreign-key checks for the AI ledger migration.');
    }

    try {
      this.transaction(() => {
        this.database.exec(`
          CREATE TABLE jobs_v4 (
            job_id TEXT PRIMARY KEY,
            batch_id TEXT NOT NULL REFERENCES batches(batch_id) ON DELETE CASCADE,
            snapshot_id TEXT NOT NULL REFERENCES snapshots(snapshot_id) ON DELETE CASCADE,
            idempotency_key TEXT NOT NULL UNIQUE,
            provider_id TEXT NOT NULL CHECK (length(provider_id) > 0),
            model_id TEXT NOT NULL,
            component_id TEXT NOT NULL,
            context_hash TEXT NOT NULL,
            request_payload_hash TEXT NOT NULL,
            prompt_version TEXT NOT NULL,
            schema_version TEXT NOT NULL,
            model_config_hash TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('queued', 'in_progress', 'succeeded', 'invalid_response', 'retryable_failed', 'permanent_failed', 'blocked', 'unknown_outcome')),
            created_at INTEGER NOT NULL,
            started_at INTEGER,
            completed_at INTEGER,
            result_id TEXT,
            validation_status TEXT NOT NULL CHECK (validation_status IN ('valid', 'invalid', 'not_run')),
            input_tokens INTEGER CHECK (input_tokens IS NULL OR input_tokens >= 0),
            output_tokens INTEGER CHECK (output_tokens IS NULL OR output_tokens >= 0),
            estimated_input_tokens INTEGER CHECK (estimated_input_tokens IS NULL OR estimated_input_tokens >= 0),
            estimated_output_tokens INTEGER CHECK (estimated_output_tokens IS NULL OR estimated_output_tokens >= 0),
            error_class TEXT,
            retry_after_ms INTEGER CHECK (retry_after_ms IS NULL OR retry_after_ms >= 0)
          ) STRICT;

          INSERT INTO jobs_v4 SELECT * FROM jobs;
          DROP TABLE jobs;
          ALTER TABLE jobs_v4 RENAME TO jobs;
          CREATE INDEX idx_jobs_batch_status ON jobs(batch_id, status);
          CREATE INDEX idx_jobs_provider_model ON jobs(provider_id, model_id, created_at);
          PRAGMA user_version = 4;
        `);
      });
    } finally {
      this.database.exec('PRAGMA foreign_keys = ON;');
    }

    const foreignKeyViolations = this.database
      .prepare('PRAGMA foreign_key_check;')
      .all();
    if (foreignKeyViolations.length > 0) {
      throw new Error('The AI ledger migration left invalid foreign-key references.');
    }
  }

  private migrateVersion4To5(): void {
    this.transaction(() => {
      this.database.exec(`
        CREATE TABLE IF NOT EXISTS distributed_analysis_reports (
          analysis_id TEXT PRIMARY KEY REFERENCES distributed_analyses(analysis_id) ON DELETE CASCADE,
          report_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        ) STRICT;
        PRAGMA user_version = 5;
      `);
    });
  }

  private initializeSchema(existingFile: boolean): void {
    const versionRow = this.database
      .prepare('PRAGMA user_version;')
      .get() as DatabaseRow;
    const version = toNumber(versionRow.user_version);
    if (version === LEDGER_SCHEMA_VERSION) {
      return;
    }
    if (version === 4) {
      this.migrateVersion4To5();
      return;
    }
    if (version === 3) {
      this.migrateVersion3To4();
      this.migrateVersion4To5();
      return;
    }
    if (version === 1) {
      this.transaction(() => {
        for (const column of [
          'owner_process_id',
          'owner_host',
          'owner_instance_id',
          'lease_expires_at',
          'fencing_token',
        ]) {
          const exists = this.database
            .prepare(
              `SELECT 1 FROM pragma_table_info('attempts') WHERE name = ?;`,
            )
            .get(column);
          if (!exists) {
            const columnType = column === 'owner_process_id'
              ? 'INTEGER'
              : column === 'lease_expires_at'
                ? 'INTEGER'
                : 'TEXT';
            this.database.exec(
              `ALTER TABLE attempts ADD COLUMN ${column} ${columnType};`,
            );
          }
        }
        this.database.exec(`
          CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_attempt_per_job
            ON attempts(job_id) WHERE status = 'in_progress';
        `);
        this.database.exec(`PRAGMA user_version = 2;`);
      });
      this.initializePhase2Schema();
      this.migrateVersion3To4();
      this.migrateVersion4To5();
      return;
    }
    if (version === 2) {
      this.initializePhase2Schema();
      this.migrateVersion3To4();
      this.migrateVersion4To5();
      return;
    }
    if (version !== 0) {
      throw new Error(
        `Unsupported AI batch ledger schema version ${version}; expected ${LEDGER_SCHEMA_VERSION}.`,
      );
    }
    if (existingFile) {
      const table = this.database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1;",
        )
        .get();
      if (table) {
        throw new Error(
          'The AI batch ledger has tables but no supported schema version; refusing to modify it.',
        );
      }
    }

    this.transaction(() => {
      this.database.exec(`
        CREATE TABLE projects (
          project_id TEXT PRIMARY KEY,
          source_kind TEXT NOT NULL,
          project_label TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        ) STRICT;

        CREATE TABLE snapshots (
          snapshot_id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
          content_hash TEXT NOT NULL,
          extraction_version TEXT NOT NULL,
          rule_registry_version TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          UNIQUE (project_id, content_hash, extraction_version, rule_registry_version)
        ) STRICT;

        CREATE TABLE batches (
          batch_id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
          snapshot_id TEXT NOT NULL REFERENCES snapshots(snapshot_id) ON DELETE CASCADE,
          status TEXT NOT NULL CHECK (status IN ('queued', 'in_progress', 'succeeded', 'partial', 'failed')),
          prompt_version TEXT NOT NULL,
          schema_version TEXT NOT NULL,
          planned_job_count INTEGER NOT NULL CHECK (planned_job_count >= 0),
          terminal_job_count INTEGER NOT NULL DEFAULT 0 CHECK (terminal_job_count >= 0),
          created_at INTEGER NOT NULL,
          completed_at INTEGER
        ) STRICT;

        CREATE TABLE jobs (
          job_id TEXT PRIMARY KEY,
          batch_id TEXT NOT NULL REFERENCES batches(batch_id) ON DELETE CASCADE,
          snapshot_id TEXT NOT NULL REFERENCES snapshots(snapshot_id) ON DELETE CASCADE,
          idempotency_key TEXT NOT NULL UNIQUE,
          provider_id TEXT NOT NULL CHECK (length(provider_id) > 0),
          model_id TEXT NOT NULL,
          component_id TEXT NOT NULL,
          context_hash TEXT NOT NULL,
          request_payload_hash TEXT NOT NULL,
          prompt_version TEXT NOT NULL,
          schema_version TEXT NOT NULL,
          model_config_hash TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('queued', 'in_progress', 'succeeded', 'invalid_response', 'retryable_failed', 'permanent_failed', 'blocked', 'unknown_outcome')),
          created_at INTEGER NOT NULL,
          started_at INTEGER,
          completed_at INTEGER,
          result_id TEXT,
          validation_status TEXT NOT NULL CHECK (validation_status IN ('valid', 'invalid', 'not_run')),
          input_tokens INTEGER CHECK (input_tokens IS NULL OR input_tokens >= 0),
          output_tokens INTEGER CHECK (output_tokens IS NULL OR output_tokens >= 0),
          estimated_input_tokens INTEGER CHECK (estimated_input_tokens IS NULL OR estimated_input_tokens >= 0),
          estimated_output_tokens INTEGER CHECK (estimated_output_tokens IS NULL OR estimated_output_tokens >= 0),
          error_class TEXT,
          retry_after_ms INTEGER CHECK (retry_after_ms IS NULL OR retry_after_ms >= 0)
        ) STRICT;

        CREATE TABLE job_rules (
          job_id TEXT NOT NULL REFERENCES jobs(job_id) ON DELETE CASCADE,
          rule_id TEXT NOT NULL,
          PRIMARY KEY (job_id, rule_id)
        ) STRICT;

        CREATE TABLE batch_jobs (
          batch_id TEXT NOT NULL REFERENCES batches(batch_id) ON DELETE CASCADE,
          job_id TEXT NOT NULL REFERENCES jobs(job_id) ON DELETE CASCADE,
          PRIMARY KEY (batch_id, job_id)
        ) STRICT;

        CREATE TABLE job_evidence_refs (
          job_id TEXT NOT NULL REFERENCES jobs(job_id) ON DELETE CASCADE,
          evidence_ref_id TEXT NOT NULL,
          PRIMARY KEY (job_id, evidence_ref_id)
        ) STRICT;

        CREATE TABLE attempts (
          attempt_id TEXT PRIMARY KEY,
          job_id TEXT NOT NULL REFERENCES jobs(job_id) ON DELETE CASCADE,
          attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
          status TEXT NOT NULL CHECK (status IN ('in_progress', 'succeeded', 'invalid_response', 'retryable_failed', 'permanent_failed', 'blocked', 'unknown_outcome')),
          request_started_at INTEGER NOT NULL,
          response_received_at INTEGER,
          provider_request_id TEXT,
          http_status INTEGER,
          finish_reason TEXT,
          retry_after_ms INTEGER CHECK (retry_after_ms IS NULL OR retry_after_ms >= 0),
          error_class TEXT,
          input_tokens INTEGER CHECK (input_tokens IS NULL OR input_tokens >= 0),
          output_tokens INTEGER CHECK (output_tokens IS NULL OR output_tokens >= 0),
          estimated_input_tokens INTEGER CHECK (estimated_input_tokens IS NULL OR estimated_input_tokens >= 0),
          estimated_output_tokens INTEGER CHECK (estimated_output_tokens IS NULL OR estimated_output_tokens >= 0),
          validation_status TEXT NOT NULL CHECK (validation_status IN ('valid', 'invalid', 'not_run')),
          owner_process_id INTEGER,
          owner_host TEXT,
          owner_instance_id TEXT,
          lease_expires_at INTEGER,
          UNIQUE (job_id, attempt_number)
        ) STRICT;

        CREATE TABLE assessment_results (
          result_id TEXT PRIMARY KEY,
          job_id TEXT NOT NULL UNIQUE REFERENCES jobs(job_id) ON DELETE CASCADE,
          attempt_id TEXT NOT NULL UNIQUE REFERENCES attempts(attempt_id) ON DELETE CASCADE,
          schema_version TEXT NOT NULL,
          validation_status TEXT NOT NULL CHECK (validation_status = 'valid'),
          normalized_result_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        ) STRICT;

        CREATE INDEX idx_snapshots_project ON snapshots(project_id, created_at);
        CREATE INDEX idx_batches_status ON batches(status, created_at);
        CREATE INDEX idx_jobs_batch_status ON jobs(batch_id, status);
        CREATE INDEX idx_batch_jobs_job ON batch_jobs(job_id);
        CREATE INDEX idx_jobs_provider_model ON jobs(provider_id, model_id, created_at);
        CREATE INDEX idx_attempts_started ON attempts(request_started_at);
        CREATE UNIQUE INDEX idx_one_active_attempt_per_job
          ON attempts(job_id) WHERE status = 'in_progress';
      `);
      this.database.exec('PRAGMA user_version = 2;');
    });
    this.initializePhase2Schema();
    this.migrateVersion4To5();
  }

  createAnalysis(input: CreateAnalysisInput): AnalysisRecord {
    requiredText(input.analysisId, 'analysisId');
    requiredText(input.projectId, 'projectId');
    if (!Number.isSafeInteger(input.targetCeiling) || input.targetCeiling < 1) {
      throw new RangeError('targetCeiling must be a positive integer.');
    }
    for (const [name, value] of [
      ['extractedTargetCount', input.extractedTargetCount ?? 0],
      ['eligibleTargetCount', input.eligibleTargetCount ?? 0],
    ] as const) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`${name} must be a non-negative integer.`);
      }
    }
    const now = Date.now();
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO distributed_analyses (
          analysis_id, project_id, snapshot_id, mode, status, target_ceiling,
          extracted_target_count, eligible_target_count, queued_target_count,
          completed_target_count, skipped_target_count, insufficient_context_count,
          technically_failed_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'accepted', ?, ?, ?, 0, 0, 0, 0, 0, ?, ?)
        ON CONFLICT(analysis_id) DO UPDATE SET
          project_id = excluded.project_id,
          snapshot_id = COALESCE(excluded.snapshot_id, distributed_analyses.snapshot_id),
          mode = excluded.mode,
          target_ceiling = excluded.target_ceiling,
          extracted_target_count = excluded.extracted_target_count,
          eligible_target_count = excluded.eligible_target_count,
          updated_at = excluded.updated_at;
      `).run(
        input.analysisId,
        input.projectId,
        input.snapshotId ?? null,
        input.mode,
        input.targetCeiling,
        input.extractedTargetCount ?? 0,
        input.eligibleTargetCount ?? 0,
        now,
        now,
      );
    });
    const analysis = this.getAnalysis(input.analysisId);
    if (!analysis) throw new Error('The analysis could not be read back.');
    return analysis;
  }

  getAnalysis(analysisId: string): AnalysisRecord | undefined {
    this.assertOpen();
    requiredText(analysisId, 'analysisId');
    const row = this.database
      .prepare('SELECT * FROM distributed_analyses WHERE analysis_id = ?;')
      .get(analysisId) as DatabaseRow | undefined;
    if (!row) return undefined;
    return {
      analysisId: toText(row.analysis_id),
      projectId: toText(row.project_id),
      snapshotId: toNullableText(row.snapshot_id),
      mode: toText(row.mode) as 'local' | 'distributed',
      status: toText(row.status) as AnalysisRecord['status'],
      targetCeiling: toNumber(row.target_ceiling),
      extractedTargetCount: toNumber(row.extracted_target_count),
      eligibleTargetCount: toNumber(row.eligible_target_count),
      queuedTargetCount: toNumber(row.queued_target_count),
      completedTargetCount: toNumber(row.completed_target_count),
      skippedTargetCount: toNumber(row.skipped_target_count),
      insufficientContextCount: toNumber(row.insufficient_context_count),
      technicallyFailedCount: toNumber(row.technically_failed_count),
      createdAt: toNumber(row.created_at),
      updatedAt: toNumber(row.updated_at),
      completedAt: toNullableNumber(row.completed_at),
    };
  }

  setAnalysisStatus(
    analysisId: string,
    status: AnalysisRecord['status'],
    completed = false,
  ): number {
    requiredText(analysisId, 'analysisId');
    const now = Date.now();
    const result = this.database.prepare(`
      UPDATE distributed_analyses
      SET status = ?, updated_at = ?, completed_at = ?
      WHERE analysis_id = ?;
    `).run(status, now, completed ? now : null, analysisId);
    if (result.changes !== 1) throw new Error('The analysis was not found.');
    return result.changes;
  }

  saveDistributedAnalysisReport(
    analysisId: string,
    report: JsonValue,
  ): void {
    requiredText(analysisId, 'analysisId');
    if (!this.getAnalysis(analysisId)) throw new Error('The analysis was not found.');
    this.database.prepare(`
      INSERT INTO distributed_analysis_reports (analysis_id, report_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(analysis_id) DO UPDATE SET
        report_json = excluded.report_json,
        updated_at = excluded.updated_at;
    `).run(analysisId, serializeCanonical(report), Date.now());
  }

  getDistributedAnalysisReport(analysisId: string): JsonValue | null {
    requiredText(analysisId, 'analysisId');
    const row = this.database.prepare(`
      SELECT report_json FROM distributed_analysis_reports WHERE analysis_id = ?;
    `).get(analysisId) as DatabaseRow | undefined;
    return row ? JSON.parse(toText(row.report_json)) as JsonValue : null;
  }

  getDistributedJobCounts(analysisId: string): DistributedJobCounts {
    requiredText(analysisId, 'analysisId');
    const artifactRows = this.database.prepare(`
      SELECT ibm_status AS status, COUNT(*) AS count
      FROM analysis_artifacts
      WHERE analysis_id = ?
      GROUP BY ibm_status;
    `).all(analysisId) as DatabaseRow[];
    const ibmJobRows = this.database.prepare(`
      SELECT status, COUNT(*) AS count
      FROM ibm_artifact_jobs
      WHERE analysis_id = ?
      GROUP BY status;
    `).all(analysisId) as DatabaseRow[];
    const aiJobRows = this.database.prepare(`
      SELECT status, COUNT(*) AS count
      FROM ai_target_jobs
      WHERE analysis_id = ?
      GROUP BY status;
    `).all(analysisId) as DatabaseRow[];
    const insufficientContextRow = this.database.prepare(`
      SELECT COUNT(*) AS count
      FROM target_rule_results r
      JOIN ai_target_jobs j ON j.ai_job_id = r.ai_job_id
      WHERE j.analysis_id = ? AND r.status = 'insufficient_context';
    `).get(analysisId) as DatabaseRow;
    const countsByStatus = (rows: DatabaseRow[]) =>
      new Map(rows.map((row) => [toText(row.status), toNumber(row.count)]));
    const artifactCounts = countsByStatus(artifactRows);
    const ibmJobs = countsByStatus(ibmJobRows);
    const aiJobs = countsByStatus(aiJobRows);
    const ibmCompleted = (ibmJobs.get('succeeded') ?? 0) +
      (ibmJobs.get('partial') ?? 0);
    return {
      ibm: {
        total: [...artifactCounts.values()].reduce((sum, count) => sum + count, 0),
        queued: ibmJobs.get('queued') ?? 0,
        running: ibmJobs.get('in_progress') ?? 0,
        completed: ibmCompleted,
        failed: ibmJobs.get('failed') ?? 0,
        skipped: artifactCounts.get('not_scanned') ?? 0,
      },
      ai: {
        total: [...aiJobs.values()].reduce((sum, count) => sum + count, 0),
        queued: aiJobs.get('queued') ?? 0,
        running: aiJobs.get('in_progress') ?? 0,
        completed: (aiJobs.get('succeeded') ?? 0) +
          (aiJobs.get('partial') ?? 0) +
          (aiJobs.get('cannot_be_assessed') ?? 0),
        failed: aiJobs.get('failed') ?? 0,
        insufficientContext: toNumber(insufficientContextRow.count),
      },
    };
  }

  setAnalysisTargetCounts(
    analysisId: string,
    extractedTargetCount: number,
    eligibleTargetCount: number,
  ): void {
    requiredText(analysisId, 'analysisId');
    for (const [name, value] of [
      ['extractedTargetCount', extractedTargetCount],
      ['eligibleTargetCount', eligibleTargetCount],
    ] as const) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`${name} must be a non-negative integer.`);
      }
    }
    const result = this.database.prepare(`
      UPDATE distributed_analyses
      SET extracted_target_count = ?, eligible_target_count = ?, updated_at = ?
      WHERE analysis_id = ?;
    `).run(extractedTargetCount, eligibleTargetCount, Date.now(), analysisId);
    if (result.changes !== 1) throw new Error('The analysis was not found.');
  }

  getDistributedAiOutcomeRecords(
    analysisId: string,
  ): DistributedAiOutcomeRecord[] {
    requiredText(analysisId, 'analysisId');
    const jobRows = this.database.prepare(`
      SELECT j.ai_job_id, j.target_id, j.status, j.attempt_count,
             j.attempt_models_json, j.provider_id, j.model_id,
             j.request_payload_json, j.lease_expires_at, t.project_id
      FROM ai_target_jobs j
      JOIN analysis_targets t ON t.target_id = j.target_id
      WHERE j.analysis_id = ?
      ORDER BY j.created_at, j.ai_job_id;
    `).all(analysisId) as DatabaseRow[];
    return jobRows.map((job) => {
      const requestText = toNullableText(job.request_payload_json);
      const ruleIds = (this.database.prepare(`
        SELECT rule_id FROM target_rule_eligibility
        WHERE target_id = ? AND status = 'eligible'
        ORDER BY rule_id;
      `).all(toText(job.target_id)) as DatabaseRow[])
        .map((row) => toText(row.rule_id));
      const attemptedModelIds = JSON.parse(
        toText(job.attempt_models_json),
      ) as unknown;
      if (!Array.isArray(attemptedModelIds) ||
          !attemptedModelIds.every((modelId) => typeof modelId === 'string')) {
        throw new Error('Stored AI target attempt model history is invalid.');
      }
      const resultRows = this.database.prepare(`
        SELECT rule_id, status, explanation, evidence_ref_ids_json, confidence
        FROM target_rule_results
        WHERE ai_job_id = ?
        ORDER BY rule_id;
      `).all(toText(job.ai_job_id)) as DatabaseRow[];
      return {
        jobId: toText(job.ai_job_id),
        projectId: toText(job.project_id),
        targetId: toText(job.target_id),
        providerId: toText(job.provider_id) as AiProviderId,
        modelId: toText(job.model_id) as CandidateModelId,
        status: toText(job.status),
        attemptCount: toNumber(job.attempt_count),
        attemptedModelIds,
        leaseExpiresAt: toNullableNumber(job.lease_expires_at),
        requestPayload: requestText
          ? JSON.parse(requestText) as JsonValue
          : null,
        ruleIds,
        results: resultRows.map((result) => {
          const evidenceRefs = JSON.parse(
            toText(result.evidence_ref_ids_json),
          ) as unknown;
          if (!Array.isArray(evidenceRefs) ||
              !evidenceRefs.every((value) => typeof value === 'string')) {
            throw new Error('Stored AI evidence references are invalid.');
          }
          return {
            ruleId: toText(result.rule_id),
            status: toText(result.status) as TargetRuleResultInput['status'],
            explanation: toText(result.explanation),
            evidenceRefIds: evidenceRefs,
            confidence: toNullableNumber(result.confidence),
          };
        }),
      };
    });
  }

  createArtifact(input: CreateArtifactInput): void {
    requiredText(input.artifactId, 'artifactId');
    requiredText(input.analysisId, 'analysisId');
    requiredText(input.filePath, 'filePath');
    if (!this.getAnalysis(input.analysisId)) throw new Error('The analysis was not found.');
    const now = Date.now();
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO analysis_artifacts (
          artifact_id, analysis_id, file_path, input_kind, shell_kind, root_kind,
          route_path, ibm_status, error_message, source_mapping, html_payload,
          payload_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(artifact_id) DO UPDATE SET
          file_path = excluded.file_path,
          input_kind = excluded.input_kind,
          shell_kind = excluded.shell_kind,
          root_kind = excluded.root_kind,
          route_path = excluded.route_path,
          ibm_status = excluded.ibm_status,
          error_message = excluded.error_message,
          source_mapping = excluded.source_mapping,
          html_payload = excluded.html_payload,
          payload_hash = excluded.payload_hash,
          updated_at = excluded.updated_at;
      `).run(
        input.artifactId,
        input.analysisId,
        input.filePath,
        input.inputKind,
        input.shellKind,
        input.rootKind,
        input.routePath ?? null,
        input.ibmStatus ?? 'queued',
        input.errorMessage ?? null,
        input.sourceMapping,
        input.html ?? null,
        input.payloadHash ?? null,
        now,
        now,
      );
    });
  }

  createTarget(input: CreateTargetInput): void {
    requiredText(input.targetId, 'targetId');
    requiredText(input.analysisId, 'analysisId');
    requiredText(input.projectId, 'projectId');
    requiredText(input.targetKind, 'targetKind');
    if (!this.getAnalysis(input.analysisId)) throw new Error('The analysis was not found.');
    const now = Date.now();
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO analysis_targets (
          target_id, analysis_id, project_id, target_kind, file_path,
          start_line, start_column, end_line, end_column, source_excerpt,
          dom_path, html_snippet, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(target_id) DO UPDATE SET
          analysis_id = excluded.analysis_id,
          project_id = excluded.project_id,
          target_kind = excluded.target_kind,
          file_path = excluded.file_path,
          start_line = excluded.start_line,
          start_column = excluded.start_column,
          end_line = excluded.end_line,
          end_column = excluded.end_column,
          source_excerpt = excluded.source_excerpt,
          dom_path = excluded.dom_path,
          html_snippet = excluded.html_snippet;
      `).run(
        input.targetId,
        input.analysisId,
        input.projectId,
        input.targetKind,
        input.filePath ?? null,
        input.startLine ?? null,
        input.startColumn ?? null,
        input.endLine ?? null,
        input.endColumn ?? null,
        input.sourceExcerpt ?? null,
        input.domPath ?? null,
        input.htmlSnippet ?? null,
        now,
      );
    });
  }

  setTargetRuleEligibility(input: TargetRuleEligibilityInput): void {
    requiredText(input.analysisId, 'analysisId');
    requiredText(input.targetId, 'targetId');
    requiredText(input.ruleId, 'ruleId');
    const evidenceRefIds = [...new Set(
      (input.evidenceRefIds ?? []).map((id) => requiredText(id, 'evidenceRefId')),
    )].sort();
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO target_rule_eligibility (
          analysis_id, target_id, rule_id, status, reason, evidence_ref_ids_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(target_id, rule_id) DO UPDATE SET
          analysis_id = excluded.analysis_id,
          status = excluded.status,
          reason = excluded.reason,
          evidence_ref_ids_json = excluded.evidence_ref_ids_json,
          created_at = excluded.created_at;
      `).run(
        input.analysisId,
        input.targetId,
        input.ruleId,
        input.status,
        input.reason ?? null,
        serializeCanonical(evidenceRefIds),
        Date.now(),
      );
    });
  }

  persistTargetRuleEligibility(input: TargetRuleEligibilityInput): void {
    this.setTargetRuleEligibility(input);
  }

  createIbmArtifactJob(input: CreateIbmArtifactJobInput): void {
    requiredText(input.ibmJobId, 'ibmJobId');
    requiredText(input.analysisId, 'analysisId');
    requiredText(input.artifactId, 'artifactId');
    if (input.fencingToken !== undefined && input.fencingToken !== null) {
      requiredText(input.fencingToken, 'fencingToken');
    }
    const now = Date.now();
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO ibm_artifact_jobs (
          ibm_job_id, analysis_id, artifact_id, status, worker_instance_id,
          fencing_token, created_at, updated_at
        ) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?)
        ON CONFLICT(analysis_id, artifact_id) DO NOTHING;
      `).run(
        input.ibmJobId,
        input.analysisId,
        input.artifactId,
        input.workerInstanceId ?? null,
        input.fencingToken ?? null,
        now,
        now,
      );
    });
  }

  getIbmArtifactJobPayload(
    ibmJobId: string,
  ): {
    ibmJobId: string;
    analysisId: string;
    artifactId: string;
    filePath: string;
    html: string | null;
    payloadHash: string | null;
    status: string;
  } | undefined {
    this.assertOpen();
    requiredText(ibmJobId, 'ibmJobId');
    const row = this.database
      .prepare(`
        SELECT j.ibm_job_id, j.analysis_id, j.artifact_id, j.status,
               a.file_path, a.html_payload, a.payload_hash
        FROM ibm_artifact_jobs j
        JOIN analysis_artifacts a ON a.artifact_id = j.artifact_id
        WHERE j.ibm_job_id = ?;
      `)
      .get(ibmJobId) as DatabaseRow | undefined;
    if (!row) return undefined;
    return {
      ibmJobId: toText(row.ibm_job_id),
      analysisId: toText(row.analysis_id),
      artifactId: toText(row.artifact_id),
      filePath: toText(row.file_path),
      html: toNullableText(row.html_payload),
      payloadHash: toNullableText(row.payload_hash),
      status: toText(row.status),
    };
  }

  claimIbmArtifactJob(
    ibmJobId: string,
    workerInstanceId: string,
    fencingToken: string,
  ): void {
    requiredText(ibmJobId, 'ibmJobId');
    requiredText(workerInstanceId, 'workerInstanceId');
    requiredText(fencingToken, 'fencingToken');
    const now = Date.now();
    this.transaction(() => {
      const row = this.database
        .prepare('SELECT status, fencing_token FROM ibm_artifact_jobs WHERE ibm_job_id = ?;')
        .get(ibmJobId) as DatabaseRow | undefined;
      if (!row) throw new Error('The IBM artifact job was not found.');
      if (toText(row.status) !== 'queued' && toText(row.status) !== 'in_progress') {
        throw new Error('The IBM artifact job is not claimable.');
      }
      const existingToken = toNullableText(row.fencing_token);
      if (existingToken !== null && existingToken !== fencingToken) {
        throw new Error('The IBM artifact job fencing token is stale.');
      }
      const claim = this.database.prepare(`
        UPDATE ibm_artifact_jobs SET
          status = 'in_progress',
          worker_instance_id = ?,
          fencing_token = ?,
          lease_expires_at = ?,
          updated_at = ?
        WHERE ibm_job_id = ? AND status IN ('queued', 'in_progress');
      `).run(workerInstanceId, fencingToken, now + this.attemptLeaseMs, now, ibmJobId);
      if (claim.changes !== 1) throw new Error('The IBM artifact job claim failed.');
      this.database.prepare(`
        UPDATE analysis_artifacts
        SET ibm_status = 'in_progress', updated_at = ?
        WHERE artifact_id = (
          SELECT artifact_id FROM ibm_artifact_jobs WHERE ibm_job_id = ?
        );
      `).run(now, ibmJobId);
    });
  }

  recordIbmArtifactResult(
    ibmJobId: string,
    fencingToken: string,
    status: 'succeeded' | 'failed',
    summary: JsonValue,
    findings: readonly Omit<IbmFindingInput, 'ibmJobId' | 'artifactId'>[],
  ): void {
    requiredText(ibmJobId, 'ibmJobId');
    requiredText(fencingToken, 'fencingToken');
    this.transaction(() => {
      const row = this.database.prepare(`
        SELECT j.status, j.fencing_token, j.artifact_id
        FROM ibm_artifact_jobs j WHERE j.ibm_job_id = ?;
      `).get(ibmJobId) as DatabaseRow | undefined;
      if (!row) throw new Error('The IBM artifact job was not found.');
      if (toText(row.status) !== 'in_progress') {
        throw new Error('The IBM artifact job is not in progress.');
      }
      if (toNullableText(row.fencing_token) !== fencingToken) {
        throw new Error('The IBM artifact job fencing token is stale.');
      }
      const artifactId = toText(row.artifact_id);
      const now = Date.now();
      for (const finding of findings) {
        requiredText(finding.findingId, 'findingId');
        requiredText(finding.ruleId, 'ruleId');
        requiredText(finding.level, 'level');
        this.database.prepare(`
          INSERT INTO ibm_findings (
            finding_id, ibm_job_id, artifact_id, rule_id, level, message,
            dom_path, snippet, source_file, start_line, start_column,
            end_line, end_column, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(ibm_job_id, finding_id) DO NOTHING;
        `).run(
          finding.findingId,
          ibmJobId,
          artifactId,
          finding.ruleId,
          finding.level,
          finding.message ?? null,
          finding.domPath ?? null,
          finding.snippet ?? null,
          finding.sourceFile ?? null,
          finding.startLine ?? null,
          finding.startColumn ?? null,
          finding.endLine ?? null,
          finding.endColumn ?? null,
          now,
        );
      }
      this.database.prepare(`
        UPDATE ibm_artifact_jobs SET
          status = ?,
          summary_json = ?,
          finding_count = (SELECT COUNT(*) FROM ibm_findings WHERE ibm_job_id = ?),
          lease_expires_at = NULL,
          completed_at = ?,
          updated_at = ?
        WHERE ibm_job_id = ?;
      `).run(
        status,
        serializeCanonical(summary),
        ibmJobId,
        now,
        now,
        ibmJobId,
      );
      this.database.prepare(`
        UPDATE analysis_artifacts SET
          ibm_status = ?,
          error_message = ?,
          updated_at = ?
        WHERE artifact_id = ?;
      `).run(
        status === 'failed' ? 'error' : 'scanned',
        status === 'failed' ? 'IBM scan failed for this artifact.' : null,
        now,
        artifactId,
      );
    });
  }

  completeIbmArtifactJob(
    ibmJobId: string,
    fencingToken: string,
    status: 'succeeded' | 'partial' | 'failed',
    summary?: JsonValue,
  ): void {
    requiredText(ibmJobId, 'ibmJobId');
    requiredText(fencingToken, 'fencingToken');
    this.transaction(() => {
      const row = this.database
        .prepare(`
          SELECT status, fencing_token
          FROM ibm_artifact_jobs WHERE ibm_job_id = ?;
        `)
        .get(ibmJobId) as DatabaseRow | undefined;
      if (!row) throw new Error('The IBM artifact job was not found.');
      if (toText(row.status) !== 'in_progress') {
        throw new Error('The IBM artifact job is not in progress.');
      }
      if (toNullableText(row.fencing_token) !== fencingToken) {
        throw new Error('The IBM artifact job fencing token is stale.');
      }
      const now = Date.now();
      this.database.prepare(`
        UPDATE ibm_artifact_jobs SET
          status = ?,
          summary_json = ?,
          finding_count = (SELECT COUNT(*) FROM ibm_findings WHERE ibm_job_id = ?),
          lease_expires_at = NULL,
          completed_at = ?,
          updated_at = ?
        WHERE ibm_job_id = ?;
      `).run(
        status,
        summary === undefined ? null : serializeCanonical(summary),
        ibmJobId,
        now,
        now,
        ibmJobId,
      );
      this.database.prepare(`
        UPDATE analysis_artifacts SET
          ibm_status = ?,
          updated_at = ?
        WHERE artifact_id = (
          SELECT artifact_id FROM ibm_artifact_jobs WHERE ibm_job_id = ?
        );
      `).run(
        status === 'failed' ? 'error' : 'scanned',
        now,
        ibmJobId,
      );
    });
  }

  recordIbmFinding(input: IbmFindingInput): void {
    requiredText(input.findingId, 'findingId');
    requiredText(input.ibmJobId, 'ibmJobId');
    requiredText(input.artifactId, 'artifactId');
    requiredText(input.ruleId, 'ruleId');
    requiredText(input.level, 'level');
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO ibm_findings (
          finding_id, ibm_job_id, artifact_id, rule_id, level, message,
          dom_path, snippet, source_file, start_line, start_column,
          end_line, end_column, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(ibm_job_id, finding_id) DO NOTHING;
      `).run(
        input.findingId,
        input.ibmJobId,
        input.artifactId,
        input.ruleId,
        input.level,
        input.message ?? null,
        input.domPath ?? null,
        input.snippet ?? null,
        input.sourceFile ?? null,
        input.startLine ?? null,
        input.startColumn ?? null,
        input.endLine ?? null,
        input.endColumn ?? null,
        Date.now(),
      );
    });
  }

  createAiTargetJob(input: CreateAiTargetJobInput): string {
    requiredText(input.aiJobId, 'aiJobId');
    requiredText(input.analysisId, 'analysisId');
    requiredText(input.targetId, 'targetId');
    const ruleIds = [...new Set(input.ruleIds.map((id) => requiredText(id, 'ruleId')))];
    if (ruleIds.length === 0) throw new TypeError('At least one eligible rule is required.');
    const now = Date.now();
    const evidenceRefIds = [...new Set(
      (input.evidenceRefIds ?? []).map((id) => requiredText(id, 'evidenceRefId')),
    )].sort();
    return this.transaction(() => {
      this.database.prepare(`
        INSERT INTO ai_target_jobs (
          ai_job_id, analysis_id, target_id, status, attempt_count,
          model_id, provider_id, request_payload_json, created_at, updated_at
        ) VALUES (?, ?, ?, 'queued', 0, ?, ?, ?, ?, ?)
        ON CONFLICT(analysis_id, target_id) DO NOTHING;
      `).run(
        input.aiJobId,
        input.analysisId,
        input.targetId,
        input.modelId ?? null,
        input.providerId ?? null,
        input.requestPayload ? serializeCanonical(input.requestPayload) : null,
        now,
        now,
      );
      const aiJobRow = this.database
        .prepare('SELECT ai_job_id FROM ai_target_jobs WHERE analysis_id = ? AND target_id = ?;')
        .get(input.analysisId, input.targetId) as DatabaseRow | undefined;
      if (!aiJobRow) throw new Error('The AI target job could not be persisted.');
      const aiJobId = toText(aiJobRow.ai_job_id);
      for (const ruleId of ruleIds) {
        this.database.prepare(`
          INSERT INTO target_rule_eligibility (
            analysis_id, target_id, rule_id, status, reason, evidence_ref_ids_json, created_at
          ) VALUES (?, ?, ?, 'eligible', NULL, ?, ?)
          ON CONFLICT(target_id, rule_id) DO NOTHING;
        `).run(input.analysisId, input.targetId, ruleId, serializeCanonical(evidenceRefIds), now);
      }
      return aiJobId;
    });
  }

  claimAiTargetJob(
    aiJobId: string,
    workerInstanceId: string,
    attemptId: string,
    fencingToken: string,
    providerId: AiProviderId,
    modelId: CandidateModelId,
  ): boolean {
    requiredText(aiJobId, 'aiJobId');
    requiredText(workerInstanceId, 'workerInstanceId');
    requiredText(attemptId, 'attemptId');
    requiredText(fencingToken, 'fencingToken');
    const now = Date.now();
    return this.transaction(() => {
      const row = this.database
        .prepare('SELECT status, attempt_count, active_attempt_id, fencing_token, attempt_models_json FROM ai_target_jobs WHERE ai_job_id = ?;')
        .get(aiJobId) as DatabaseRow | undefined;
      if (!row || toText(row.status) !== 'queued' ||
          toNullableText(row.active_attempt_id) !== null) return false;
      const attemptCount = toNumber(row.attempt_count);
      if (attemptCount >= 3) throw new Error('A target is limited to three model attempts.');
      let attemptedModels: unknown = [];
      try {
        attemptedModels = JSON.parse(toNullableText(row.attempt_models_json) ?? '[]') as unknown;
      } catch {
        throw new Error('Stored AI target attempt models are invalid.');
      }
      if (!Array.isArray(attemptedModels) || !attemptedModels.every((id) => typeof id === 'string')) {
        throw new Error('Stored AI target attempt models are invalid.');
      }
      const distinctModels = attemptedModels as string[];
      if (distinctModels.includes(modelId)) {
        throw new Error('A target cannot reuse the same model after a distinct-model failover attempt.');
      }
      if (distinctModels.length >= 3) {
        throw new Error('A target is limited to three distinct model attempts.');
      }
      const claim = this.database.prepare(`
        UPDATE ai_target_jobs SET
          status = 'in_progress',
          attempt_count = ?,
          active_attempt_id = ?,
          worker_instance_id = ?,
          provider_id = ?,
          model_id = ?,
          fencing_token = ?,
          lease_expires_at = ?,
          attempt_models_json = ?,
          updated_at = ?
        WHERE ai_job_id = ? AND status = 'queued'
          AND active_attempt_id IS NULL;
      `).run(
        attemptCount + 1,
        attemptId,
        workerInstanceId,
        providerId,
        modelId,
        fencingToken,
        now + this.attemptLeaseMs,
        serializeCanonical([...distinctModels, modelId]),
        now,
        aiJobId,
      );
      return claim.changes === 1;
    });
  }

  getExpiredAiTargetJobs(now = Date.now()): ExpiredAiTargetJob[] {
    if (!Number.isSafeInteger(now)) {
      throw new RangeError('now must be an integer timestamp.');
    }
    const rows = this.database.prepare(`
      SELECT ai_job_id, analysis_id, target_id, active_attempt_id,
             fencing_token, worker_instance_id, provider_id, model_id,
             attempt_count, attempt_models_json, lease_expires_at,
             request_payload_json
      FROM ai_target_jobs
      WHERE status = 'in_progress' AND lease_expires_at IS NOT NULL
        AND lease_expires_at <= ?
      ORDER BY lease_expires_at, ai_job_id;
    `).all(now) as DatabaseRow[];
    return rows.map((row) => {
      const activeAttemptId = toNullableText(row.active_attempt_id);
      const fencingToken = toNullableText(row.fencing_token);
      const providerId = toNullableText(row.provider_id);
      const modelId = toNullableText(row.model_id);
      const requestPayload = toNullableText(row.request_payload_json);
      if (!activeAttemptId || !fencingToken || !providerId || !modelId || !requestPayload) {
        throw new Error('An expired AI target attempt is missing its assignment or request.');
      }
      return {
        aiJobId: toText(row.ai_job_id),
        analysisId: toText(row.analysis_id),
        targetId: toText(row.target_id),
        activeAttemptId,
        fencingToken,
        workerInstanceId: toNullableText(row.worker_instance_id),
        providerId: providerId as AiProviderId,
        modelId: modelId as CandidateModelId,
        attemptCount: toNumber(row.attempt_count),
        attemptedModelIds: parseStringArray(row.attempt_models_json),
        leaseExpiresAt: toNumber(row.lease_expires_at),
        requestPayload: parseJsonValue(requestPayload),
      };
    });
  }

  recoverExpiredAiTargetJob(
    input: RecoverExpiredAiTargetJobInput,
  ): RecoverExpiredAiTargetJobResult | null {
    requiredText(input.aiJobId, 'aiJobId');
    requiredText(input.activeAttemptId, 'activeAttemptId');
    requiredText(input.fencingToken, 'fencingToken');
    if (!Number.isSafeInteger(input.now)) {
      throw new RangeError('now must be an integer timestamp.');
    }
    if (input.nextAttempt) {
      requiredText(input.nextAttempt.attemptId, 'attemptId');
      requiredText(input.nextAttempt.fencingToken, 'fencingToken');
      if (input.nextAttempt.attemptId === input.activeAttemptId ||
          input.nextAttempt.fencingToken === input.fencingToken) {
        throw new Error('A recovered AI attempt requires new identifiers.');
      }
    }

    return this.transaction(() => {
      const row = this.database.prepare(`
        SELECT analysis_id, target_id, status, active_attempt_id, fencing_token,
               worker_instance_id, provider_id, model_id, attempt_count,
               attempt_models_json, lease_expires_at
        FROM ai_target_jobs WHERE ai_job_id = ?;
      `).get(input.aiJobId) as DatabaseRow | undefined;
      if (!row ||
          toText(row.status) !== 'in_progress' ||
          toNullableText(row.active_attempt_id) !== input.activeAttemptId ||
          toNullableText(row.fencing_token) !== input.fencingToken) {
        return null;
      }
      const leaseExpiresAt = toNullableNumber(row.lease_expires_at);
      if (leaseExpiresAt === null || leaseExpiresAt > input.now) return null;

      const attemptCount = toNumber(row.attempt_count);
      const attemptedModelIds = parseStringArray(row.attempt_models_json);
      const nextAttempt = input.nextAttempt;
      const exhausted = attemptCount >= 3 || !nextAttempt;
      const now = input.now;
      if (exhausted) {
        const terminalized = this.database.prepare(`
          UPDATE ai_target_jobs SET
            status = 'cannot_be_assessed',
            active_attempt_id = NULL,
            worker_instance_id = NULL,
            fencing_token = NULL,
            lease_expires_at = NULL,
            completed_at = ?,
            updated_at = ?
          WHERE ai_job_id = ? AND status = 'in_progress'
            AND active_attempt_id = ? AND fencing_token = ?
            AND lease_expires_at <= ?;
        `).run(
          now,
          now,
          input.aiJobId,
          input.activeAttemptId,
          input.fencingToken,
          now,
        );
        if (terminalized.changes !== 1) return null;
        return {
          kind: 'terminalized',
          aiJobId: input.aiJobId,
          analysisId: toText(row.analysis_id),
        };
      }

      if (attemptedModelIds.includes(nextAttempt.modelId)) {
        throw new Error('An expired AI target must fail over to an untried model.');
      }
      if (MODEL_CANDIDATES[nextAttempt.modelId]?.providerId !== nextAttempt.providerId) {
        throw new Error('The recovered provider does not match the candidate model.');
      }
      if (
        typeof nextAttempt.requestPayload !== 'object' ||
        nextAttempt.requestPayload === null ||
        Array.isArray(nextAttempt.requestPayload) ||
        nextAttempt.requestPayload.modelId !== nextAttempt.modelId
      ) {
        throw new Error('The recovered AI request must match its candidate model.');
      }
      const requeued = this.database.prepare(`
        UPDATE ai_target_jobs SET
          status = 'in_progress',
          attempt_count = ?,
          active_attempt_id = ?,
          worker_instance_id = 'central-failover',
          provider_id = ?,
          model_id = ?,
          fencing_token = ?,
          lease_expires_at = ?,
          request_payload_json = ?,
          attempt_models_json = ?,
          completed_at = NULL,
          updated_at = ?
        WHERE ai_job_id = ? AND status = 'in_progress'
          AND active_attempt_id = ? AND fencing_token = ?
          AND lease_expires_at <= ?;
      `).run(
        attemptCount + 1,
        nextAttempt.attemptId,
        nextAttempt.providerId,
        nextAttempt.modelId,
        nextAttempt.fencingToken,
        now + this.attemptLeaseMs,
        serializeCanonical(nextAttempt.requestPayload),
        serializeCanonical([...attemptedModelIds, nextAttempt.modelId]),
        now,
        input.aiJobId,
        input.activeAttemptId,
        input.fencingToken,
        now,
      );
      if (requeued.changes !== 1) return null;
      return {
        kind: 'requeued',
        aiJobId: input.aiJobId,
        analysisId: toText(row.analysis_id),
        targetId: toText(row.target_id),
        attemptId: nextAttempt.attemptId,
        fencingToken: nextAttempt.fencingToken,
        providerId: nextAttempt.providerId,
        modelId: nextAttempt.modelId,
      };
    });
  }

  assignAiTargetWorker(
    aiJobId: string,
    workerInstanceId: string,
    attemptId: string,
    fencingToken: string,
    providerId: AiProviderId,
    modelId: CandidateModelId,
  ): void {
    requiredText(aiJobId, 'aiJobId');
    requiredText(workerInstanceId, 'workerInstanceId');
    requiredText(attemptId, 'attemptId');
    requiredText(fencingToken, 'fencingToken');
    this.transaction(() => {
      const row = this.database.prepare(`
        SELECT status, active_attempt_id, fencing_token, worker_instance_id,
               lease_expires_at,
               provider_id, model_id
        FROM ai_target_jobs WHERE ai_job_id = ?;
      `).get(aiJobId) as DatabaseRow | undefined;
      if (!row) throw new Error('The AI target job was not found.');
      if (
        toText(row.status) !== 'in_progress' ||
        toNullableText(row.active_attempt_id) !== attemptId ||
        toNullableText(row.fencing_token) !== fencingToken ||
        toNullableText(row.provider_id) !== providerId ||
        toNullableText(row.model_id) !== modelId
      ) {
        throw new Error('The AI target assignment is stale or invalid.');
      }
      const currentWorker = toNullableText(row.worker_instance_id);
      const now = Date.now();
      const leaseExpiresAt = toNullableNumber(row.lease_expires_at);
      if (leaseExpiresAt === null || leaseExpiresAt <= now) {
        throw new Error('The AI target lease expired before worker assignment.');
      }
      if (currentWorker !== 'central-dispatch' &&
          currentWorker !== 'central-failover') {
        throw new Error('The AI target attempt is already assigned to a worker.');
      }
      const assignment = this.database.prepare(`
        UPDATE ai_target_jobs
        SET worker_instance_id = ?, lease_expires_at = ?, updated_at = ?
        WHERE ai_job_id = ? AND status = 'in_progress'
          AND active_attempt_id = ? AND fencing_token = ?
          AND worker_instance_id = ? AND lease_expires_at > ?;
      `).run(
        workerInstanceId,
        now + this.attemptLeaseMs,
        now,
        aiJobId,
        attemptId,
        fencingToken,
        currentWorker,
        now,
      );
      if (assignment.changes !== 1) {
        throw new Error('The AI target worker assignment could not be recorded.');
      }
      return now + this.attemptLeaseMs;
    });
  }

  getAiTargetJobPayload(aiJobId: string): {
    aiJobId: string;
    analysisId: string;
    targetId: string;
    status: string;
    activeAttemptId: string | null;
    fencingToken: string | null;
    workerInstanceId: string | null;
    providerId: AiProviderId | null;
    modelId: CandidateModelId | null;
    attemptCount: number;
    attemptedModelIds: string[];
    leaseExpiresAt: number | null;
    ruleIds: string[];
    evidenceRefIds: string[];
    requestPayload: JsonValue | null;
  } | null {
    requiredText(aiJobId, 'aiJobId');
    const row = this.database.prepare(`
      SELECT ai_job_id, analysis_id, target_id, status, active_attempt_id,
             fencing_token, worker_instance_id, provider_id, model_id,
             request_payload_json, attempt_count, attempt_models_json,
             lease_expires_at
      FROM ai_target_jobs WHERE ai_job_id = ?;
    `).get(aiJobId) as DatabaseRow | undefined;
    if (!row) return null;
    const ruleIds = (
      this.database.prepare(`
        SELECT rule_id FROM target_rule_eligibility
        WHERE target_id = ? AND status = 'eligible' ORDER BY rule_id;
      `).all(toText(row.target_id)) as DatabaseRow[]
    ).map((item) => toText(item.rule_id));
    const evidenceRefIds = [
      ...new Set(
        (this.database.prepare(`
          SELECT evidence_ref_ids_json FROM target_rule_eligibility
          WHERE target_id = ? AND status = 'eligible';
        `).all(toText(row.target_id)) as DatabaseRow[])
          .flatMap((item) => {
            const parsed = JSON.parse(toText(item.evidence_ref_ids_json)) as unknown;
            return Array.isArray(parsed)
              ? parsed.filter((id): id is string => typeof id === 'string')
              : [];
          }),
      ),
    ].sort();
    const requestText = toNullableText(row.request_payload_json);
    return {
      aiJobId: toText(row.ai_job_id),
      analysisId: toText(row.analysis_id),
      targetId: toText(row.target_id),
      status: toText(row.status),
      activeAttemptId: toNullableText(row.active_attempt_id),
      fencingToken: toNullableText(row.fencing_token),
      workerInstanceId: toNullableText(row.worker_instance_id),
      providerId: toNullableText(row.provider_id) as AiProviderId | null,
      modelId: toNullableText(row.model_id) as CandidateModelId | null,
      ruleIds,
      evidenceRefIds,
      requestPayload: requestText ? JSON.parse(requestText) as JsonValue : null,
      attemptCount: toNumber(row.attempt_count),
      attemptedModelIds: parseStringArray(row.attempt_models_json),
      leaseExpiresAt: toNullableNumber(row.lease_expires_at),
    };
  }

  failoverAiTargetJob(
    aiJobId: string,
    providerId: AiProviderId,
    modelId: CandidateModelId,
  ): void {
    requiredText(aiJobId, 'aiJobId');
    this.transaction(() => {
      const row = this.database.prepare(`
        SELECT status, attempt_count, attempt_models_json
        FROM ai_target_jobs WHERE ai_job_id = ?;
      `).get(aiJobId) as DatabaseRow | undefined;
      if (!row) throw new Error('The AI target job was not found.');
      if (toText(row.status) !== 'in_progress' && toText(row.status) !== 'failed') {
        throw new Error('The AI target job is not eligible for failover.');
      }
      const attempted = JSON.parse(
        toNullableText(row.attempt_models_json) ?? '[]',
      ) as unknown;
      if (!Array.isArray(attempted) || !attempted.every((id) => typeof id === 'string')) {
        throw new Error('Stored AI target attempt models are invalid.');
      }
      const attemptedModels = attempted as string[];
      if (attemptedModels.includes(modelId)) {
        throw new Error('The target cannot fail over to the same model.');
      }
      if (attemptedModels.length >= 3 || toNumber(row.attempt_count) >= 3) {
        throw new Error('A target is limited to three distinct model attempts.');
      }
      const now = Date.now();
      this.database.prepare(`
        UPDATE ai_target_jobs SET
          status = 'queued',
          active_attempt_id = NULL,
          worker_instance_id = NULL,
          provider_id = ?,
          model_id = ?,
          fencing_token = NULL,
          lease_expires_at = NULL,
          updated_at = ?
        WHERE ai_job_id = ?;
      `).run(providerId, modelId, now, aiJobId);
    });
  }

  tryFailoverRateLimitedAiTargetJob(input: {
    aiJobId: string;
    expectedAttemptId: string;
    expectedFencingToken: string;
    providerId: AiProviderId;
    modelId: CandidateModelId;
    requestPayload: JsonValue;
  }): boolean {
    requiredText(input.aiJobId, 'aiJobId');
    requiredText(input.expectedAttemptId, 'expectedAttemptId');
    requiredText(input.expectedFencingToken, 'expectedFencingToken');
    return this.transaction(() => {
      const row = this.database.prepare(`
        SELECT status, attempt_count, attempt_models_json, active_attempt_id,
               fencing_token
        FROM ai_target_jobs WHERE ai_job_id = ?;
      `).get(input.aiJobId) as DatabaseRow | undefined;
      if (
        !row ||
        toText(row.status) !== 'in_progress' ||
        toNullableText(row.active_attempt_id) !== input.expectedAttemptId ||
        toNullableText(row.fencing_token) !== input.expectedFencingToken
      ) {
        return false;
      }
      const attempted = JSON.parse(
        toNullableText(row.attempt_models_json) ?? '[]',
      ) as unknown;
      if (!Array.isArray(attempted) || !attempted.every((id) => typeof id === 'string')) {
        throw new Error('Stored AI target attempt models are invalid.');
      }
      const attemptedModels = attempted as string[];
      if (
        toNumber(row.attempt_count) >= 3 ||
        attemptedModels.length >= 3 ||
        attemptedModels.includes(input.modelId)
      ) {
        return false;
      }
      const now = Date.now();
      const updated = this.database.prepare(`
        UPDATE ai_target_jobs SET
          status = 'queued',
          provider_id = ?,
          model_id = ?,
          request_payload_json = ?,
          active_attempt_id = NULL,
          worker_instance_id = NULL,
          fencing_token = NULL,
          lease_expires_at = NULL,
          updated_at = ?
        WHERE ai_job_id = ? AND status = 'in_progress'
          AND active_attempt_id = ? AND fencing_token = ?;
      `).run(
        input.providerId,
        input.modelId,
        serializeCanonical(input.requestPayload),
        now,
        input.aiJobId,
        input.expectedAttemptId,
        input.expectedFencingToken,
      );
      return updated.changes === 1;
    });
  }

  renewAiTargetLease(
    aiJobId: string,
    workerInstanceId: string,
    attemptId: string,
    fencingToken: string,
  ): number {
    requiredText(aiJobId, 'aiJobId');
    requiredText(workerInstanceId, 'workerInstanceId');
    requiredText(attemptId, 'attemptId');
    requiredText(fencingToken, 'fencingToken');
    const now = Date.now();
    const renewed = this.transaction(() =>
      this.database.prepare(`
        UPDATE ai_target_jobs SET
          lease_expires_at = ?,
          updated_at = ?
        WHERE ai_job_id = ? AND status = 'in_progress'
          AND active_attempt_id = ? AND fencing_token = ?
          AND worker_instance_id = ? AND lease_expires_at > ?;
      `).run(
        now + this.attemptLeaseMs,
        now,
        aiJobId,
        attemptId,
        fencingToken,
        workerInstanceId,
        now,
      ).changes,
    );
    if (renewed !== 1) {
      throw new Error('The AI target lease is stale or invalid.');
    }
    return now + this.attemptLeaseMs;
  }

  submitTargetRuleResults(results: readonly TargetRuleResultInput[]): void {
    if (!Array.isArray(results) || results.length === 0) {
      throw new TypeError('At least one target-rule result is required.');
    }
    const aiJobId = results[0].aiJobId;
    const now = Date.now();
    this.transaction(() => {
      const job = this.database
        .prepare(
          `SELECT target_id, status, active_attempt_id, fencing_token,
                  provider_id, model_id, lease_expires_at
           FROM ai_target_jobs WHERE ai_job_id = ?;`,
        )
        .get(aiJobId) as DatabaseRow | undefined;
      if (!job) throw new Error('The AI target job was not found.');
      if (toText(job.status) !== 'in_progress') {
        throw new Error('The AI target job is not in progress.');
      }
      const activeAttemptId = toNullableText(job.active_attempt_id);
      const activeFencingToken = toNullableText(job.fencing_token);
      if (!activeAttemptId || !activeFencingToken) {
        throw new Error('The AI target job has no active assignment.');
      }
      if (toNullableNumber(job.lease_expires_at) === null ||
          toNumber(job.lease_expires_at) <= now) {
        throw new Error('The AI target lease expired before result submission.');
      }
      const eligibleRows = this.database.prepare(`
        SELECT rule_id, evidence_ref_ids_json FROM target_rule_eligibility
        WHERE target_id = ? AND status = 'eligible';
      `).all(toText(job.target_id)) as DatabaseRow[];
      const eligibleEvidenceByRule = new Map<string, ReadonlySet<string>>();
      for (const row of eligibleRows) {
        const parsed = JSON.parse(toText(row.evidence_ref_ids_json)) as unknown;
        if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
          throw new Error('Stored rule evidence references are invalid.');
        }
        eligibleEvidenceByRule.set(
          toText(row.rule_id),
          new Set(parsed as string[]),
        );
      }
      const eligibleRuleIds = new Set(eligibleEvidenceByRule.keys());
      const submittedRuleIds = new Set<string>();

      for (const result of results) {
        if (result.aiJobId !== aiJobId) throw new Error('All results must belong to the same AI target job.');
        if (result.attemptId !== activeAttemptId) throw new Error('The result attempt is stale or invalid.');
        if (result.fencingToken !== activeFencingToken) throw new Error('The result fencing token is stale or invalid.');
        if (result.targetId !== toText(job.target_id)) throw new Error('The result target does not match the AI job.');
        if (!eligibleRuleIds.has(result.ruleId)) throw new Error('The result rule is not eligible for this target.');
        if (result.providerId !== toText(job.provider_id) ||
            result.modelId !== toText(job.model_id)) {
          throw new Error('The result provider and model must match the target assignment.');
        }
        if (submittedRuleIds.has(result.ruleId)) throw new Error('Duplicate target-rule results are not allowed.');
        submittedRuleIds.add(result.ruleId);
        const explanation = requiredText(result.explanation, 'explanation');
        const requiredPrefix = result.status === 'potential_issue'
          ? 'Violation:'
          : result.status === 'no_issue_detected'
            ? 'Not violation:'
            : result.status === 'insufficient_context'
              ? 'Insufficient context:'
              : undefined;
        if (!requiredPrefix || !explanation.startsWith(requiredPrefix) ||
            explanation.length > 2_000) {
          throw new Error('The target-rule result has an invalid status or explanation.');
        }
        if (result.confidence !== undefined && result.confidence !== null &&
            (!Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1)) {
          throw new RangeError('confidence must be between 0 and 1.');
        }
        const allowedEvidence = eligibleEvidenceByRule.get(result.ruleId);
        if (!allowedEvidence) throw new Error('The eligible rule has no evidence contract.');
        const evidenceIds = result.evidenceRefIds.map((id: string) =>
          requiredText(id, 'evidenceRefId'),
        );
        if (new Set(evidenceIds).size !== evidenceIds.length ||
            evidenceIds.some((id: string) => !allowedEvidence.has(id)) ||
            (result.status !== 'insufficient_context' && evidenceIds.length === 0)) {
          throw new Error('The target-rule result contains invalid evidence references.');
        }
        if (result.schemaVersion !== 'schema-v2') {
          throw new Error('Multi-rule target results must use schema-v2.');
        }
      }
      if (submittedRuleIds.size !== eligibleRuleIds.size ||
          [...eligibleRuleIds].some((ruleId) => !submittedRuleIds.has(ruleId))) {
        throw new Error('The result set must include every eligible rule exactly once.');
      }
      for (const result of results) {
        const evidenceRefIds = [...result.evidenceRefIds].sort();
        const resultId = randomUUID();
        this.database.prepare(`
          INSERT INTO target_rule_results (
            result_id, ai_job_id, attempt_id, target_id, rule_id, status,
            explanation, evidence_ref_ids_json, confidence, provider_id, model_id,
            schema_version, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(ai_job_id, rule_id) DO NOTHING;
        `).run(
          resultId,
          aiJobId,
          result.attemptId,
          result.targetId,
          result.ruleId,
          result.status,
          requiredText(result.explanation, 'explanation'),
          serializeCanonical(evidenceRefIds),
          result.confidence ?? null,
          result.providerId,
          result.modelId,
          requiredText(result.schemaVersion, 'schemaVersion'),
          now,
        );
      }
      this.database.prepare(`
        UPDATE ai_target_jobs SET
          status = 'succeeded',
          active_attempt_id = NULL,
          fencing_token = NULL,
          lease_expires_at = NULL,
          completed_at = ?,
          updated_at = ?
        WHERE ai_job_id = ?;
      `).run(now, now, aiJobId);
    });
  }

  submitTargetRuleResult(result: TargetRuleResultInput): void {
    this.submitTargetRuleResults([result]);
  }

  getTargetAssessmentStatus(aiJobId: string): TargetAssessmentStatus | null {
    requiredText(aiJobId, 'aiJobId');
    const job = this.database.prepare(`
      SELECT status FROM ai_target_jobs WHERE ai_job_id = ?;
    `).get(aiJobId) as DatabaseRow | undefined;
    if (!job) throw new Error('The AI target job was not found.');
    const rows = this.database.prepare(`
      SELECT status FROM target_rule_results WHERE ai_job_id = ?;
    `).all(aiJobId) as DatabaseRow[];
    if (rows.length === 0) {
      return ['succeeded', 'partial', 'cannot_be_assessed', 'failed'].includes(
        toText(job.status),
      )
        ? 'cannot_be_assessed'
        : null;
    }
    return deriveTargetAssessmentStatus(
      rows.map((row) => toText(row.status) as TargetRuleResultInput['status']),
    );
  }

  completeAiTargetJob(
    aiJobId: string,
    attemptId: string,
    fencingToken: string,
    status: 'succeeded' | 'partial' | 'cannot_be_assessed' | 'failed',
  ): void {
    requiredText(aiJobId, 'aiJobId');
    requiredText(attemptId, 'attemptId');
    requiredText(fencingToken, 'fencingToken');
    this.transaction(() => {
      const row = this.database.prepare(`
        SELECT status, active_attempt_id, fencing_token, lease_expires_at
        FROM ai_target_jobs WHERE ai_job_id = ?;
      `).get(aiJobId) as DatabaseRow | undefined;
      if (!row) throw new Error('The AI target job was not found.');
      if (toText(row.status) !== 'in_progress') throw new Error('The AI target job is not in progress.');
      if (toNullableText(row.active_attempt_id) !== attemptId) throw new Error('The AI target attempt is stale.');
      if (toNullableText(row.fencing_token) !== fencingToken) throw new Error('The AI target fencing token is stale.');
      const now = Date.now();
      if (toNullableNumber(row.lease_expires_at) === null ||
          toNumber(row.lease_expires_at) <= now) {
        throw new Error('The AI target lease expired before result submission.');
      }
      this.database.prepare(`
        UPDATE ai_target_jobs SET
          status = ?,
          active_attempt_id = NULL,
          fencing_token = NULL,
          lease_expires_at = NULL,
          completed_at = ?,
          updated_at = ?
        WHERE ai_job_id = ?;
      `).run(status, now, now, aiJobId);
    });
  }

  registerModel(input: RegisterModelInput): void {
    requiredText(input.modelId, 'modelId');
    const now = Date.now();
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO model_registry (
          model_id, provider_id, verification_status, operator_enabled,
          credential_env_name, api_format, context_tokens, max_output_tokens,
          verified_at, metadata_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(model_id) DO UPDATE SET
          provider_id = excluded.provider_id,
          verification_status = excluded.verification_status,
          operator_enabled = excluded.operator_enabled,
          credential_env_name = excluded.credential_env_name,
          api_format = excluded.api_format,
          context_tokens = excluded.context_tokens,
          max_output_tokens = excluded.max_output_tokens,
          verified_at = excluded.verified_at,
          metadata_json = excluded.metadata_json,
          updated_at = excluded.updated_at;
      `).run(
        input.modelId,
        input.providerId,
        input.verificationStatus,
        input.operatorEnabled ? 1 : 0,
        input.credentialEnvName ?? null,
        input.apiFormat ?? null,
        input.contextTokens ?? null,
        input.maxOutputTokens ?? null,
        input.verifiedAt ?? null,
        serializeCanonical(input.metadata ?? {}),
        now,
      );
    });
  }

  upsertModelRegistry(input: RegisterModelInput): void {
    this.registerModel(input);
  }

  hasWorkerEvent(
    jobId: string,
    eventType: string,
    fencingToken?: string,
  ): boolean {
    requiredText(jobId, 'jobId');
    requiredText(eventType, 'eventType');
    const row = this.database
      .prepare(
        fencingToken === undefined
          ? 'SELECT 1 AS present FROM worker_events WHERE job_id = ? AND event_type = ? LIMIT 1;'
          : 'SELECT 1 AS present FROM worker_events WHERE job_id = ? AND event_type = ? AND fencing_token = ? LIMIT 1;',
      )
      .get(...(
        fencingToken === undefined
          ? [jobId, eventType]
          : [jobId, eventType, fencingToken]
      )) as DatabaseRow | undefined;
    return Boolean(row);
  }

  recordWorkerEvent(input: WorkerEventInput): void {
    requiredText(input.eventId, 'eventId');
    requiredText(input.workerInstanceId, 'workerInstanceId');
    requiredText(input.jobId, 'jobId');
    requiredText(input.eventType, 'eventType');
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO worker_events (
          event_id, worker_instance_id, worker_type, job_id, event_type,
          fencing_token, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(worker_instance_id, job_id, event_type, created_at) DO NOTHING;
      `).run(
        input.eventId,
        input.workerInstanceId,
        input.workerType,
        input.jobId,
        input.eventType,
        input.fencingToken ?? null,
        serializeCanonical(input.payload ?? {}),
        Date.now(),
      );
    });
  }

  createBatch(input: CreateBatchInput): BatchRecord {
    this.assertOpen();
    requiredText(input.projectId, 'projectId');
    requiredText(input.sourceKind, 'sourceKind');
    requireSha256(input.contentHash, 'contentHash');
    requiredText(input.extractionVersion, 'extractionVersion');
    requiredText(input.ruleRegistryVersion, 'ruleRegistryVersion');
    requiredText(input.promptVersion, 'promptVersion');
    requiredText(input.schemaVersion, 'schemaVersion');
    if (!Number.isSafeInteger(input.plannedJobCount) || input.plannedJobCount < 0) {
      throw new RangeError('plannedJobCount must be a non-negative integer.');
    }
    const now = Date.now();
    const snapshotId = randomUUID();
    const batchId = randomUUID();

    this.transaction(() => {
      this.database
        .prepare(
          `INSERT INTO projects (project_id, source_kind, project_label, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(project_id) DO UPDATE SET
             source_kind = excluded.source_kind,
             project_label = COALESCE(excluded.project_label, projects.project_label),
             updated_at = excluded.updated_at;`,
        )
        .run(
          input.projectId,
          input.sourceKind,
          input.projectLabel ?? null,
          now,
          now,
        );
      this.database
        .prepare(
          `INSERT INTO snapshots (
             snapshot_id, project_id, content_hash, extraction_version,
             rule_registry_version, created_at
           ) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id, content_hash, extraction_version, rule_registry_version)
           DO NOTHING;`,
        )
        .run(
          snapshotId,
          input.projectId,
          input.contentHash,
          input.extractionVersion,
          input.ruleRegistryVersion,
          now,
        );
      const snapshotRow = this.database
        .prepare(
          `SELECT snapshot_id FROM snapshots
           WHERE project_id = ? AND content_hash = ? AND extraction_version = ?
             AND rule_registry_version = ?;`,
        )
        .get(
          input.projectId,
          input.contentHash,
          input.extractionVersion,
          input.ruleRegistryVersion,
        ) as DatabaseRow | undefined;
      if (!snapshotRow) {
        throw new Error('Could not resolve the persisted snapshot.');
      }
      this.database
        .prepare(
          `INSERT INTO batches (
             batch_id, project_id, snapshot_id, status, prompt_version,
             schema_version, planned_job_count, terminal_job_count, created_at
           ) VALUES (?, ?, ?, 'queued', ?, ?, ?, 0, ?);`,
        )
        .run(
          batchId,
          input.projectId,
          toText(snapshotRow.snapshot_id),
          input.promptVersion,
          input.schemaVersion,
          input.plannedJobCount,
          now,
        );
    });

    const batch = this.getBatch(batchId);
    if (!batch) {
      throw new Error('The created AI batch could not be read back.');
    }
    return batch;
  }

  createJob(input: CreateJobInput): {
    job: JobRecord;
    created: boolean;
  } {
    this.assertOpen();
    requiredText(input.batchId, 'batchId');
    requiredText(input.componentId, 'componentId');
    requireSha256(input.contextHash, 'contextHash');
    requireSha256(input.requestPayloadHash, 'requestPayloadHash');
    requiredText(input.promptVersion, 'promptVersion');
    requiredText(input.schemaVersion, 'schemaVersion');
    requireSha256(input.modelConfigHash, 'modelConfigHash');
    const candidate = MODEL_CANDIDATES[input.modelId];
    if (!candidate || candidate.providerId !== input.providerId) {
      throw new TypeError('providerId does not match the candidate model.');
    }
    const ruleIds = [...new Set(input.ruleIds.map((id) => requiredText(id, 'ruleId')))].sort();
    const evidenceRefIds = [
      ...new Set(
        input.evidenceRefIds.map((id) => requiredText(id, 'evidenceRefId')),
      ),
    ].sort();
    if (ruleIds.length === 0) {
      throw new TypeError('At least one included rule is required.');
    }
    const batchRow = this.database
      .prepare(
        `SELECT b.project_id, b.snapshot_id, b.prompt_version, b.schema_version,
                s.content_hash, s.extraction_version, s.rule_registry_version
         FROM batches b
         JOIN snapshots s ON s.snapshot_id = b.snapshot_id
         WHERE b.batch_id = ?;`,
      )
      .get(input.batchId) as DatabaseRow | undefined;
    if (!batchRow) {
      throw new Error('The AI batch was not found.');
    }
    if (
      input.promptVersion !== toText(batchRow.prompt_version) ||
      input.schemaVersion !== toText(batchRow.schema_version)
    ) {
      throw new Error('Job prompt/schema versions must match the batch.');
    }
    const idempotencyKey = deriveJobIdempotencyKey(input, {
      projectId: toText(batchRow.project_id),
      contentHash: toText(batchRow.content_hash),
      extractionVersion: toText(batchRow.extraction_version),
      ruleRegistryVersion: toText(batchRow.rule_registry_version),
    });
    const now = Date.now();
    const jobId = randomUUID();

    const created = this.transaction(() => {
      const insert = this.database
        .prepare(
          `INSERT INTO jobs (
             job_id, batch_id, snapshot_id, idempotency_key, provider_id,
             model_id, component_id, context_hash, request_payload_hash,
             prompt_version, schema_version, model_config_hash, status,
             created_at, validation_status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, 'not_run')
           ON CONFLICT(idempotency_key) DO NOTHING;`,
        )
        .run(
          jobId,
          input.batchId,
          toText(batchRow.snapshot_id),
          idempotencyKey,
          input.providerId,
          input.modelId,
          input.componentId,
          input.contextHash,
          input.requestPayloadHash,
          input.promptVersion,
          input.schemaVersion,
          input.modelConfigHash,
          now,
        );
      if (insert.changes === 0) {
        this.database
          .prepare(
            'INSERT INTO batch_jobs (batch_id, job_id) SELECT ?, job_id FROM jobs WHERE idempotency_key = ? ON CONFLICT(batch_id, job_id) DO NOTHING;',
          )
          .run(input.batchId, idempotencyKey);
        this.refreshBatchState(input.batchId);
        return false;
      }
      this.database
        .prepare('INSERT INTO batch_jobs (batch_id, job_id) VALUES (?, ?);')
        .run(input.batchId, jobId);
      const insertRule = this.database.prepare(
        'INSERT INTO job_rules (job_id, rule_id) VALUES (?, ?);',
      );
      for (const ruleId of ruleIds) {
        insertRule.run(jobId, ruleId);
      }
      const insertEvidence = this.database.prepare(
        'INSERT INTO job_evidence_refs (job_id, evidence_ref_id) VALUES (?, ?);',
      );
      for (const evidenceRefId of evidenceRefIds) {
        insertEvidence.run(jobId, evidenceRefId);
      }
      this.refreshBatchState(input.batchId);
      return true;
    });

    const job = this.getJobByIdempotencyKey(idempotencyKey);
    if (!job) {
      throw new Error('The created AI job could not be read back.');
    }
    return { job, created };
  }

  private refreshBatchState(batchId: string): void {
    const counts = this.database
      .prepare(
        `SELECT COUNT(*) AS job_count,
           SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS running_count,
           SUM(CASE WHEN status IN (${TERMINAL_STATUSES.map(() => '?').join(', ')})
             THEN 1 ELSE 0 END) AS terminal_count,
           SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) AS success_count
         FROM batch_jobs bj
         JOIN jobs j ON j.job_id = bj.job_id
         WHERE bj.batch_id = ?;`,
      )
      .get(...TERMINAL_STATUSES, batchId) as DatabaseRow;
    const batch = this.database
      .prepare('SELECT planned_job_count FROM batches WHERE batch_id = ?;')
      .get(batchId) as DatabaseRow | undefined;
    if (!batch) {
      throw new Error('The AI batch was not found while updating its state.');
    }
    const total = toNumber(counts.job_count);
    const running = toNumber(counts.running_count ?? 0);
    const terminal = toNumber(counts.terminal_count ?? 0);
    const succeeded = toNumber(counts.success_count ?? 0);
    const planned = Math.max(toNumber(batch.planned_job_count), total);
    const completedAt =
      terminal >= planned && planned > 0 ? Date.now() : null;
    const status: BatchStatus =
      total === 0 || (terminal < planned && running === 0)
        ? 'queued'
        : terminal < planned
          ? 'in_progress'
          : succeeded === planned
            ? 'succeeded'
            : succeeded === 0
              ? 'failed'
              : 'partial';
    this.database
      .prepare(
        `UPDATE batches
         SET status = ?, planned_job_count = ?, terminal_job_count = ?,
             completed_at = ?
         WHERE batch_id = ?;`,
      )
      .run(status, planned, terminal, completedAt, batchId);
  }

  private refreshBatchesForJob(jobId: string): void {
    const batches = this.database
      .prepare('SELECT batch_id FROM batch_jobs WHERE job_id = ?;')
      .all(jobId) as DatabaseRow[];
    for (const batch of batches) {
      this.refreshBatchState(toText(batch.batch_id));
    }
  }

  beginAttempt(
    jobId: string,
    options: BeginAttemptOptions = {},
  ): AttemptRecord {
    requiredText(jobId, 'jobId');
    assertTokenCount(options.estimatedInputTokens, 'estimatedInputTokens');
    assertTokenCount(options.estimatedOutputTokens, 'estimatedOutputTokens');
    const now = Date.now();
    const attemptId = randomUUID();
    const fencingToken = options.fencingToken?.trim() || randomUUID();
    if (options.workerInstanceId !== undefined) {
      requiredText(options.workerInstanceId, 'workerInstanceId');
    }
    this.transaction(() => {
      const job = this.database
        .prepare('SELECT status FROM jobs WHERE job_id = ?;')
        .get(jobId) as DatabaseRow | undefined;
      if (!job) {
        throw new Error('The AI job was not found.');
      }
      const status = toText(job.status) as JobStatus;
      if (status === 'queued') {
        // First attempt is allowed without a retry acknowledgement.
      } else if (status === 'retryable_failed' || status === 'invalid_response') {
        if (options.retryRequested !== true) {
          throw new Error('Retry requires explicit operator or scheduler authorization.');
        }
      } else if (status === 'unknown_outcome') {
        if (
          options.retryRequested !== true ||
          options.acknowledgePossibleDuplicate !== true
        ) {
          throw new Error(
            'Retrying an unknown outcome requires explicit duplicate-risk acknowledgement.',
          );
        }
      } else {
        throw new Error(`AI job in state ${status} cannot start an attempt.`);
      }

      const attemptNumberRow = this.database
        .prepare(
          'SELECT COALESCE(MAX(attempt_number), 0) + 1 AS next_attempt FROM attempts WHERE job_id = ?;',
        )
        .get(jobId) as DatabaseRow;
      const attemptNumber = toNumber(attemptNumberRow.next_attempt);
      if (attemptNumber > 3) {
        throw new Error('A target is limited to three distinct model attempts.');
      }
      this.database
        .prepare(
          `INSERT INTO attempts (
             attempt_id, job_id, attempt_number, status, request_started_at,
             estimated_input_tokens, estimated_output_tokens,
             validation_status, owner_process_id, owner_host, owner_instance_id,
             lease_expires_at, fencing_token
           ) VALUES (?, ?, ?, 'in_progress', ?, ?, ?, 'not_run', ?, ?, ?, ?, ?);`,
        )
        .run(
          attemptId,
          jobId,
          attemptNumber,
          now,
          options.estimatedInputTokens ?? null,
          options.estimatedOutputTokens ?? null,
          this.ownerProcessId,
          this.ownerHost,
          options.workerInstanceId?.trim() || this.ownerInstanceId,
          now + this.attemptLeaseMs,
          fencingToken,
        );
      this.database
        .prepare(
          `UPDATE jobs SET status = 'in_progress', started_at = ?, completed_at = NULL
           WHERE job_id = ?;`,
        )
        .run(now, jobId);
      this.refreshBatchesForJob(jobId);
    });

    const attempt = this.getAttempt(attemptId);
    if (!attempt) {
      throw new Error('The created AI attempt could not be read back.');
    }
    return attempt;
  }

  renewAttemptLease(jobId: string, attemptId: string, fencingToken?: string): number {
    requiredText(jobId, 'jobId');
    requiredText(attemptId, 'attemptId');
    if (fencingToken !== undefined) {
      requiredText(fencingToken, 'fencingToken');
    }
    const now = Date.now();
    const renewed = this.transaction(() =>
      this.database
        .prepare(
          `UPDATE attempts SET lease_expires_at = ?
           WHERE attempt_id = ? AND job_id = ? AND status = 'in_progress'
             AND owner_process_id = ? AND owner_host = ?
             AND owner_instance_id = ?
             ${fencingToken === undefined ? '' : 'AND fencing_token = ?'}
             AND EXISTS (
               SELECT 1 FROM jobs
               WHERE jobs.job_id = attempts.job_id AND jobs.status = 'in_progress'
             );`,
        )
        .run(...(
          fencingToken === undefined
            ? [
                now + this.attemptLeaseMs,
                attemptId,
                jobId,
                this.ownerProcessId,
                this.ownerHost,
                this.ownerInstanceId,
              ]
            : [
                now + this.attemptLeaseMs,
                attemptId,
                jobId,
                this.ownerProcessId,
                this.ownerHost,
                this.ownerInstanceId,
                fencingToken,
              ]
        )).changes,
    );
    if (renewed !== 1) {
      throw new Error('The attempt lease is no longer owned by this ledger process.');
    }
    return now + this.attemptLeaseMs;
  }

  completeAttempt(
    jobId: string,
    attemptId: string,
    input: CompleteAttemptInput,
  ): JobRecord {
    requiredText(jobId, 'jobId');
    requiredText(attemptId, 'attemptId');
    for (const field of [
      ['inputTokens', input.inputTokens],
      ['outputTokens', input.outputTokens],
      ['estimatedInputTokens', input.estimatedInputTokens],
      ['estimatedOutputTokens', input.estimatedOutputTokens],
    ] as const) {
      assertTokenCount(field[1], field[0]);
    }
    if (
      input.retryAfterMs !== undefined &&
      input.retryAfterMs !== null &&
      (!Number.isSafeInteger(input.retryAfterMs) || input.retryAfterMs < 0)
    ) {
      throw new RangeError('retryAfterMs must be a non-negative integer or null.');
    }
    if (
      input.httpStatus !== undefined &&
      input.httpStatus !== null &&
      (!Number.isSafeInteger(input.httpStatus) ||
        input.httpStatus < 100 ||
        input.httpStatus > 599)
    ) {
      throw new RangeError('httpStatus must be a valid HTTP status or null.');
    }
    const isSuccess = input.status === 'succeeded';
    if (
      isSuccess &&
      (input.validationStatus !== 'valid' ||
        input.normalizedResult === undefined)
    ) {
      throw new Error(
        'A successful attempt requires a validated normalized result.',
      );
    }
    if (
      input.status === 'invalid_response' &&
      input.validationStatus !== 'invalid'
    ) {
      throw new Error(
        'An invalid_response attempt requires an invalid validation result.',
      );
    }
    if (!isSuccess && input.normalizedResult !== undefined) {
      throw new Error('Failed attempts cannot persist assessment results.');
    }
    const now = Date.now();
    const resultId = isSuccess ? randomUUID() : null;
    this.transaction(() => {
      const job = this.database
        .prepare(
          `SELECT status, schema_version, component_id, provider_id, model_id
           FROM jobs WHERE job_id = ?;`,
        )
        .get(jobId) as DatabaseRow | undefined;
      if (!job || toText(job.status) !== 'in_progress') {
        throw new Error('Only an in-progress AI job can complete an attempt.');
      }
      const attempt = this.database
        .prepare(
          `SELECT status, owner_process_id, owner_host, owner_instance_id,
                  estimated_input_tokens, estimated_output_tokens,
                  lease_expires_at, fencing_token
           FROM attempts WHERE attempt_id = ? AND job_id = ?;`,
        )
        .get(attemptId, jobId) as DatabaseRow | undefined;
      if (!attempt || toText(attempt.status) !== 'in_progress') {
        throw new Error('The AI attempt is missing or is no longer in progress.');
      }
      if (
        toNullableNumber(attempt.owner_process_id) !== this.ownerProcessId ||
        toNullableText(attempt.owner_host) !== this.ownerHost ||
        toNullableText(attempt.owner_instance_id) !== this.ownerInstanceId
      ) {
        throw new Error('The attempt is no longer owned by this ledger process.');
      }
      if (input.fencingToken !== undefined) {
        requiredText(input.fencingToken, 'fencingToken');
        if (toNullableText(attempt.fencing_token) !== input.fencingToken) {
          throw new Error('The attempt fencing token is stale or invalid.');
        }
      }
      const estimatedInputTokens =
        input.estimatedInputTokens ??
        toNullableNumber(attempt.estimated_input_tokens);
      const estimatedOutputTokens =
        input.estimatedOutputTokens ??
        toNullableNumber(attempt.estimated_output_tokens);

      let normalizedResultJson: string | null = null;
      if (isSuccess) {
        const ruleIds = new Set(
          (
            this.database
              .prepare('SELECT rule_id FROM job_rules WHERE job_id = ?;')
              .all(jobId) as DatabaseRow[]
          ).map((rule) => toText(rule.rule_id)),
        );
        const evidenceRefIds = new Set(
          (
            this.database
              .prepare(
                'SELECT evidence_ref_id FROM job_evidence_refs WHERE job_id = ?;',
              )
              .all(jobId) as DatabaseRow[]
          ).map((reference) => toText(reference.evidence_ref_id)),
        );
        normalizedResultJson = JSON.stringify(
          validateAssessment(
            input.normalizedResult,
            {
              targetId: toText(job.component_id),
              providerId: toText(job.provider_id),
              modelId: toText(job.model_id),
              schemaVersion: toText(job.schema_version),
              allowedRuleIds: ruleIds,
              allowedEvidenceRefIds: evidenceRefIds,
            },
          ),
        );
        if (
          Buffer.byteLength(normalizedResultJson, 'utf8') >
          MAX_NORMALIZED_RESULT_BYTES
        ) {
          throw new RangeError('The normalized assessment result exceeds 1 MB.');
        }
      }

      this.database
        .prepare(
          `UPDATE attempts SET status = ?, response_received_at = ?,
             provider_request_id = ?, http_status = ?, finish_reason = ?,
             retry_after_ms = ?, error_class = ?, input_tokens = ?,
             output_tokens = ?, estimated_input_tokens = ?,
             estimated_output_tokens = ?, validation_status = ?
           WHERE attempt_id = ?;`,
        )
        .run(
          input.status,
          now,
          input.providerRequestId ?? null,
          input.httpStatus ?? null,
          input.finishReason ?? null,
          input.retryAfterMs ?? null,
          input.errorClass ?? null,
          input.inputTokens ?? null,
          input.outputTokens ?? null,
          estimatedInputTokens,
          estimatedOutputTokens,
          input.validationStatus,
          attemptId,
        );

      if (isSuccess && resultId && normalizedResultJson !== null) {
        this.database
          .prepare(
            `INSERT INTO assessment_results (
               result_id, job_id, attempt_id, schema_version,
               validation_status, normalized_result_json, created_at
             ) VALUES (?, ?, ?, ?, 'valid', ?, ?);`,
          )
          .run(
            resultId,
            jobId,
            attemptId,
            toText(job.schema_version),
            normalizedResultJson,
            now,
          );
      }
      this.database
        .prepare(
          `UPDATE jobs SET status = ?, completed_at = ?, result_id = ?,
             validation_status = ?, input_tokens = ?, output_tokens = ?,
             estimated_input_tokens = ?, estimated_output_tokens = ?,
             error_class = ?, retry_after_ms = ?
           WHERE job_id = ?;`,
        )
        .run(
          input.status,
          now,
          resultId,
          input.validationStatus,
          input.inputTokens ?? null,
          input.outputTokens ?? null,
          estimatedInputTokens,
          estimatedOutputTokens,
          input.errorClass ?? null,
          input.retryAfterMs ?? null,
          jobId,
        );
      this.refreshBatchesForJob(jobId);
    });
    const completed = this.getJob(jobId);
    if (!completed) {
      throw new Error('The completed AI job could not be read back.');
    }
    return completed;
  }

  getBatch(batchId: string): BatchRecord | undefined {
    this.assertOpen();
    const row = this.database
      .prepare('SELECT * FROM batches WHERE batch_id = ?;')
      .get(batchId) as DatabaseRow | undefined;
    if (!row) {
      return undefined;
    }
    return {
      batchId: toText(row.batch_id),
      projectId: toText(row.project_id),
      snapshotId: toText(row.snapshot_id),
      status: toText(row.status) as BatchStatus,
      promptVersion: toText(row.prompt_version),
      schemaVersion: toText(row.schema_version),
      plannedJobCount: toNumber(row.planned_job_count),
      terminalJobCount: toNumber(row.terminal_job_count),
      createdAt: toNumber(row.created_at),
      completedAt: toNullableNumber(row.completed_at),
    };
  }

  getJob(jobId: string): JobRecord | undefined {
    this.assertOpen();
    const row = this.database
      .prepare('SELECT * FROM jobs WHERE job_id = ?;')
      .get(jobId) as DatabaseRow | undefined;
    return row ? this.toJobRecord(row) : undefined;
  }

  getJobByIdempotencyKey(idempotencyKey: string): JobRecord | undefined {
    this.assertOpen();
    const row = this.database
      .prepare('SELECT * FROM jobs WHERE idempotency_key = ?;')
      .get(idempotencyKey) as DatabaseRow | undefined;
    return row ? this.toJobRecord(row) : undefined;
  }

  validateResult(jobId: string, value: unknown): JsonValue {
    this.assertOpen();
    const job = this.database
      .prepare(
        `SELECT component_id, provider_id, model_id, schema_version
         FROM jobs WHERE job_id = ?;`,
      )
      .get(jobId) as DatabaseRow | undefined;
    if (!job) {
      throw new Error('The AI job was not found.');
    }
    const ruleIds = new Set(
      (
        this.database
          .prepare('SELECT rule_id FROM job_rules WHERE job_id = ?;')
          .all(jobId) as DatabaseRow[]
      ).map((rule) => toText(rule.rule_id)),
    );
    const evidenceRefIds = new Set(
      (
        this.database
          .prepare('SELECT evidence_ref_id FROM job_evidence_refs WHERE job_id = ?;')
          .all(jobId) as DatabaseRow[]
      ).map((reference) => toText(reference.evidence_ref_id)),
    );
    return validateAssessment(
      value,
      {
        targetId: toText(job.component_id),
        providerId: toText(job.provider_id),
        modelId: toText(job.model_id),
        schemaVersion: toText(job.schema_version),
        allowedRuleIds: ruleIds,
        allowedEvidenceRefIds: evidenceRefIds,
      },
    );
  }

  private toJobRecord(row: DatabaseRow): JobRecord {
    const jobId = toText(row.job_id);
    return {
      jobId,
      batchId: toText(row.batch_id),
      idempotencyKey: toText(row.idempotency_key),
      providerId: toText(row.provider_id) as AiProviderId,
      modelId: toText(row.model_id) as CandidateModelId,
      componentId: toText(row.component_id),
      ruleIds: (
        this.database
          .prepare('SELECT rule_id FROM job_rules WHERE job_id = ? ORDER BY rule_id;')
          .all(jobId) as DatabaseRow[]
      ).map((rule) => toText(rule.rule_id)),
      contextHash: toText(row.context_hash),
      evidenceRefIds: (
        this.database
          .prepare(
            'SELECT evidence_ref_id FROM job_evidence_refs WHERE job_id = ? ORDER BY evidence_ref_id;',
          )
          .all(jobId) as DatabaseRow[]
      ).map((evidence) => toText(evidence.evidence_ref_id)),
      requestPayloadHash: toText(row.request_payload_hash),
      promptVersion: toText(row.prompt_version),
      schemaVersion: toText(row.schema_version),
      modelConfigHash: toText(row.model_config_hash),
      status: toText(row.status) as JobStatus,
      createdAt: toNumber(row.created_at),
      startedAt: toNullableNumber(row.started_at),
      completedAt: toNullableNumber(row.completed_at),
      resultId: toNullableText(row.result_id),
      validationStatus: toText(row.validation_status) as ValidationStatus,
      inputTokens: toNullableNumber(row.input_tokens),
      outputTokens: toNullableNumber(row.output_tokens),
      errorClass: toNullableText(row.error_class),
      retryAfterMs: toNullableNumber(row.retry_after_ms),
    };
  }

  getAttempts(jobId: string): AttemptRecord[] {
    this.assertOpen();
    return (
      this.database
        .prepare(
          'SELECT * FROM attempts WHERE job_id = ? ORDER BY attempt_number;',
        )
        .all(jobId) as DatabaseRow[]
    ).map((row) => ({
      attemptId: toText(row.attempt_id),
      jobId: toText(row.job_id),
      attemptNumber: toNumber(row.attempt_number),
      fencingToken: toNullableText(row.fencing_token),
      status: toText(row.status) as AttemptStatus,
      requestStartedAt: toNumber(row.request_started_at),
      responseReceivedAt: toNullableNumber(row.response_received_at),
      providerRequestId: toNullableText(row.provider_request_id),
      httpStatus: toNullableNumber(row.http_status),
      finishReason: toNullableText(row.finish_reason),
      retryAfterMs: toNullableNumber(row.retry_after_ms),
      errorClass: toNullableText(row.error_class),
      inputTokens: toNullableNumber(row.input_tokens),
      outputTokens: toNullableNumber(row.output_tokens),
      estimatedInputTokens: toNullableNumber(row.estimated_input_tokens),
      estimatedOutputTokens: toNullableNumber(row.estimated_output_tokens),
      validationStatus: toText(row.validation_status) as ValidationStatus,
    }));
  }

  getBudgetHistory(since: number): BudgetHistoryRecord[] {
    this.assertOpen();
    if (!Number.isSafeInteger(since) || since < 0) {
      throw new RangeError('The budget-history start time must be a non-negative integer.');
    }
    return (
      this.database
        .prepare(
          `SELECT jobs.provider_id, jobs.model_id, attempts.request_started_at,
                  attempts.input_tokens, attempts.output_tokens,
                  attempts.estimated_input_tokens, attempts.estimated_output_tokens
           FROM attempts
           INNER JOIN jobs ON jobs.job_id = attempts.job_id
           WHERE attempts.request_started_at >= ?
           ORDER BY attempts.request_started_at;`,
        )
        .all(since) as DatabaseRow[]
    ).map((row) => ({
      providerId: toText(row.provider_id) as AiProviderId,
      modelId: toText(row.model_id) as CandidateModelId,
      requestStartedAt: toNumber(row.request_started_at),
      inputTokens: toNullableNumber(row.input_tokens),
      outputTokens: toNullableNumber(row.output_tokens),
      estimatedInputTokens: toNullableNumber(row.estimated_input_tokens),
      estimatedOutputTokens: toNullableNumber(row.estimated_output_tokens),
    }));
  }

  private getAttempt(attemptId: string): AttemptRecord | undefined {
    const row = this.database
      .prepare('SELECT * FROM attempts WHERE attempt_id = ?;')
      .get(attemptId) as DatabaseRow | undefined;
    if (!row) {
      return undefined;
    }
    return {
      attemptId: toText(row.attempt_id),
      jobId: toText(row.job_id),
      attemptNumber: toNumber(row.attempt_number),
      fencingToken: toNullableText(row.fencing_token),
      status: toText(row.status) as AttemptStatus,
      requestStartedAt: toNumber(row.request_started_at),
      responseReceivedAt: toNullableNumber(row.response_received_at),
      providerRequestId: toNullableText(row.provider_request_id),
      httpStatus: toNullableNumber(row.http_status),
      finishReason: toNullableText(row.finish_reason),
      retryAfterMs: toNullableNumber(row.retry_after_ms),
      errorClass: toNullableText(row.error_class),
      inputTokens: toNullableNumber(row.input_tokens),
      outputTokens: toNullableNumber(row.output_tokens),
      estimatedInputTokens: toNullableNumber(row.estimated_input_tokens),
      estimatedOutputTokens: toNullableNumber(row.estimated_output_tokens),
      validationStatus: toText(row.validation_status) as ValidationStatus,
    };
  }

  getAssessmentResult(jobId: string): AssessmentResultRecord | undefined {
    this.assertOpen();
    const row = this.database
      .prepare('SELECT * FROM assessment_results WHERE job_id = ?;')
      .get(jobId) as DatabaseRow | undefined;
    if (!row) {
      return undefined;
    }
    return {
      resultId: toText(row.result_id),
      jobId: toText(row.job_id),
      attemptId: toText(row.attempt_id),
      schemaVersion: toText(row.schema_version),
      validationStatus: 'valid',
      normalizedResult: parseJsonValue(toText(row.normalized_result_json)),
      createdAt: toNumber(row.created_at),
    };
  }

  deleteProject(projectId: string): boolean {
    this.assertOpen();
    requiredText(projectId, 'projectId');
    return this.transaction(() => {
      const result = this.database
        .prepare('DELETE FROM projects WHERE project_id = ?;')
        .run(projectId);
      return result.changes > 0;
    });
  }

  recoverInterruptedJobs(): number {
    return this.transaction(() => {
      const now = Date.now();
      const candidates = this.database
        .prepare(`SELECT job_id FROM jobs WHERE status = 'in_progress';`)
        .all() as DatabaseRow[];
      let recovered = 0;
      for (const job of candidates) {
        const jobId = toText(job.job_id);
        const attempts = this.database
          .prepare(
            `SELECT attempt_id, owner_process_id, owner_host, owner_instance_id,
                    lease_expires_at
             FROM attempts WHERE job_id = ? AND status = 'in_progress';`,
          )
          .all(jobId) as DatabaseRow[];
        for (const attempt of attempts) {
          const ownerProcessId = toNullableNumber(attempt.owner_process_id);
          const leaseExpiresAt = toNullableNumber(attempt.lease_expires_at);
          const ownerHost = toNullableText(attempt.owner_host);
          const ownerInstanceId = toNullableText(attempt.owner_instance_id);
          if (
            ownerProcessId === null ||
            leaseExpiresAt === null ||
            ownerHost !== this.ownerHost ||
            ownerInstanceId === null ||
            leaseExpiresAt > now ||
            isProcessAlive(ownerProcessId)
          ) {
            continue;
          }
          const claim = this.database
            .prepare(
              `UPDATE attempts SET status = 'unknown_outcome',
                 response_received_at = ?, error_class = 'process_interrupted'
               WHERE attempt_id = ? AND job_id = ? AND status = 'in_progress'
                 AND owner_process_id = ? AND owner_host = ?
                 AND owner_instance_id = ? AND lease_expires_at <= ?;`,
            )
            .run(
              now,
              toText(attempt.attempt_id),
              jobId,
              ownerProcessId,
              ownerHost,
              ownerInstanceId,
              now,
            );
          if (claim.changes !== 1) {
            continue;
          }
          this.database
            .prepare(
              `UPDATE jobs SET status = 'unknown_outcome', completed_at = ?,
                 error_class = 'process_interrupted', validation_status = 'not_run'
               WHERE job_id = ? AND status = 'in_progress';`,
            )
            .run(now, jobId);
          this.refreshBatchesForJob(jobId);
          recovered += 1;
        }
      }
      return recovered;
    });
  }

  cleanupExpiredTerminalJobs(now = Date.now()): number {
    this.assertOpen();
    if (!Number.isSafeInteger(now)) {
      throw new RangeError('now must be an integer timestamp.');
    }
    const cutoff = now - this.retentionDays * 24 * 60 * 60 * 1000;
    return this.transaction(() => {
      const result = this.database
        .prepare(
          `DELETE FROM jobs
           WHERE status NOT IN ('queued', 'in_progress')
             AND completed_at IS NOT NULL AND completed_at < ?;`,
        )
        .run(cutoff);
      return Number(result.changes);
    });
  }

  close(): void {
    if (!this.closed) {
      this.database.close();
      this.closed = true;
    }
  }
}
