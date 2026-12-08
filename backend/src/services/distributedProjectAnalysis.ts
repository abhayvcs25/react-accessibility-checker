import { createHash, randomUUID } from 'node:crypto';
import type { QueueRuntime } from '../runtime/queueRuntime.js';
import { BatchLedger, type JsonValue } from '../ai/batchLedger.js';
import {
  getConfiguredEligibleModels,
  MODEL_CANDIDATES,
  type EligibleModelCandidate,
} from '../ai/config.js';
import { adaptReactProjectIndex } from './reactProjectAdapter.js';
import {
  processProjectIntakeWithAccepted,
  type ParsedPart,
} from './projectIntake.js';
import { buildProjectIndex } from './reactProjectIndex.js';
import {
  buildStaticProjectionResult,
  type SourceMappingEntry,
} from './reactStaticProjection.js';
import {
  aggregateAdvisoryReport,
  type AdvisoryJobOutcome,
} from './reportAggregation.js';
import { buildProjectFixingPrompt } from './projectFixingPrompt.js';
import {
  matchSourceLocation,
  type ProjectAnalyzeResult,
  type ProjectIbmArtifact,
} from './projectAnalyzer.js';
import { prepareDistributedAssessment } from './contextualAssessmentScheduler.js';
import { parseWorkerModelCapabilities } from '../ai/providerRegistry.js';

type Summary = ProjectIbmArtifact['summary'];

interface DistributedProjectDraft {
  manifest: ProjectAnalyzeResult['manifest'];
  index: ProjectAnalyzeResult['index'];
  ibm: ProjectAnalyzeResult['ibm'];
  artifactKeys: Record<string, string>;
  sourceMappings: Record<string, SourceMappingEntry[] | 'unavailable'>;
  ruleCoverage?: ProjectAnalyzeResult['ruleCoverage'];
  candidateGroups?: ProjectAnalyzeResult['candidateGroups'];
  budget?: ProjectAnalyzeResult['budget'];
  finalReport?: ProjectAnalyzeResult;
  aiNotRunReason?: string;
}

export interface DistributedAnalysisStatus {
  analysisId: string;
  status: string;
  phase: 'ibm' | 'ai' | 'completed' | 'failed';
  counts: ReturnType<BatchLedger['getDistributedJobCounts']>;
  targets: {
    extracted: number;
    eligible: number;
    completed: number;
    skipped: number;
    insufficientContext: number;
    technicallyFailed: number;
    ceiling: number;
  };
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

function emptySummary(): Summary {
  return {
    total: 0,
    violations: 0,
    potentialViolations: 0,
    recommendations: 0,
    potentialRecommendations: 0,
    manual: 0,
  };
}

function addSummary(total: Summary, current: Summary): void {
  total.total += current.total;
  total.violations += current.violations;
  total.potentialViolations += current.potentialViolations;
  total.recommendations += current.recommendations;
  total.potentialRecommendations += current.potentialRecommendations;
  total.manual += current.manual;
}

function toJsonValue(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function targetLedgerId(analysisId: string, projectId: string): string {
  const digest = createHash('sha256').update(projectId, 'utf8').digest('hex');
  return `${analysisId}:${digest}`;
}

function isTerminalAnalysis(status: string): boolean {
  return ['succeeded', 'partial', 'failed', 'cancelled'].includes(status);
}

function reportDocument(
  ledger: BatchLedger,
  analysisId: string,
): DistributedProjectDraft {
  const value = ledger.getDistributedAnalysisReport(analysisId);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('The persisted analysis report is unavailable or invalid.');
  }
  return value as unknown as DistributedProjectDraft;
}

function requestForModel(
  payload: JsonValue,
  model: EligibleModelCandidate,
): JsonValue {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('The expired AI target request is not an object.');
  }
  const request = { ...payload };
  if (
    typeof request.maxOutputTokens !== 'number' ||
    !Number.isSafeInteger(request.maxOutputTokens) ||
    request.maxOutputTokens < 1 ||
    !Array.isArray(request.messages)
  ) {
    throw new Error('The expired AI target request is missing bounded messages or output limits.');
  }
  const userMessageIndex = request.messages.findIndex(
    (message) =>
      typeof message === 'object' &&
      message !== null &&
      !Array.isArray(message) &&
      message.role === 'user',
  );
  const userMessage = request.messages[userMessageIndex];
  if (
    userMessageIndex < 0 ||
    typeof userMessage !== 'object' ||
    userMessage === null ||
    Array.isArray(userMessage) ||
    typeof userMessage.content !== 'string'
  ) {
    throw new Error('The expired AI target request has no valid user message.');
  }
  const parsedContent: unknown = JSON.parse(userMessage.content);
  if (
    typeof parsedContent !== 'object' ||
    parsedContent === null ||
    Array.isArray(parsedContent)
  ) {
    throw new Error('The expired AI target user payload is invalid.');
  }
  const updatedMessages = [...request.messages];
  updatedMessages[userMessageIndex] = {
    ...userMessage,
    content: JSON.stringify({
      ...parsedContent,
      providerId: model.providerId,
      modelId: model.modelId,
    }),
  };
  return {
    ...request,
    modelId: model.modelId,
    maxOutputTokens: Math.min(model.applicationMaxOutputTokens, Math.max(
      model.modelId === 'nvidia/nemotron-3.5-lightning:free' ||
          model.modelId === 'aisingapore/Gemma-SEA-LION-v4-27B-IT'
        ? 4_096
        : 1,
      request.maxOutputTokens,
    )),
    messages: updatedMessages,
  };
}

export class DistributedProjectAnalysis {
  private readonly modelCooldowns = new Map<string, number>();

  constructor(
    private readonly ledger: BatchLedger,
    private readonly runtime: QueueRuntime,
    private readonly environment: NodeJS.ProcessEnv = process.env,
  ) {}

  recordModelCooldown(
    modelId: string,
    retryAfterMs: number,
    now = Date.now(),
  ): void {
    if (!Number.isFinite(retryAfterMs) || retryAfterMs <= 0) return;
    const boundedMs = Math.min(Math.ceil(retryAfterMs), 120_000);
    const until = now + boundedMs;
    const existing = this.modelCooldowns.get(modelId) ?? 0;
    if (until > existing) {
      this.modelCooldowns.set(modelId, until);
    }
  }

  async accept(
    parts: ParsedPart[],
    projectLabel: string | null,
  ): Promise<{ analysisId: string }> {
    const targetCeiling = this.getTargetCeiling();
    const { manifest, acceptedFiles } = await processProjectIntakeWithAccepted(
      parts,
      projectLabel,
    );
    const index = await buildProjectIndex(acceptedFiles, manifest.snapshotId);
    const fileTextMap = new Map(
      acceptedFiles.map((file) => [
        file.relativePath,
        file.content.toString('utf8'),
      ]),
    );
    const projection = buildStaticProjectionResult(index, fileTextMap);
    const analysisId = randomUUID();
    const artifactKeys: Record<string, string> = {};
    const sourceMappings: Record<string, SourceMappingEntry[] | 'unavailable'> = {};

    this.ledger.createAnalysis({
      analysisId,
      projectId: manifest.snapshotId ?? analysisId,
      snapshotId: manifest.snapshotId,
      mode: 'distributed',
      targetCeiling,
      extractedTargetCount: index.targets.length,
    });

    const artifacts: ProjectIbmArtifact[] = [];
    for (const artifact of projection.artifacts) {
      const persistentArtifactId = `${analysisId}:${artifact.id}`;
      const shouldScan = artifact.ibmStatus !== 'not_scanned' && artifact.html.trim().length > 0;
      this.ledger.createArtifact({
        artifactId: persistentArtifactId,
        analysisId,
        filePath: artifact.file,
        ...(shouldScan ? { html: artifact.html } : {}),
        ...(shouldScan
          ? {
              payloadHash: createHash('sha256')
                .update(artifact.html, 'utf8')
                .digest('hex'),
            }
          : {}),
        inputKind: artifact.inputKind,
        shellKind: artifact.shell,
        rootKind: artifact.rootKind,
        routePath: artifact.routePath ?? null,
        ibmStatus: shouldScan ? 'queued' : 'not_scanned',
        sourceMapping: artifact.sourceMapping === 'unavailable'
          ? 'unavailable'
          : 'available',
      });
      artifactKeys[persistentArtifactId] = artifact.id;
      sourceMappings[persistentArtifactId] = artifact.sourceMapping;
      artifacts.push({
        id: artifact.id,
        file: artifact.file,
        inputKind: artifact.inputKind,
        shell: artifact.shell,
        rootKind: artifact.rootKind,
        ...(artifact.routePath ? { routePath: artifact.routePath } : {}),
        ibmStatus: shouldScan ? 'not_scanned' : 'not_scanned',
        summary: emptySummary(),
        issues: [],
        omissions: artifact.omissions,
      });
    }

    const draft: DistributedProjectDraft = {
      manifest,
      index,
      ibm: {
        status: 'partial',
        scanCount: 0,
        pageRoots: projection.pageRoots,
        skippedRoots: projection.skippedRoots,
        summary: emptySummary(),
        artifacts,
      },
      artifactKeys,
      sourceMappings,
    };
    this.ledger.saveDistributedAnalysisReport(analysisId, toJsonValue(draft));

    try {
      for (const artifact of projection.artifacts) {
        if (artifact.ibmStatus === 'not_scanned' || !artifact.html.trim()) continue;
        const persistentArtifactId = `${analysisId}:${artifact.id}`;
        const ibmJobId = randomUUID();
        const fencingToken = randomUUID();
        this.ledger.createIbmArtifactJob({
          ibmJobId,
          analysisId,
          artifactId: persistentArtifactId,
          fencingToken,
        });
        await this.runtime.enqueueIbmArtifact({
          kind: 'ibm',
          ibmJobId,
          analysisId,
          artifactId: persistentArtifactId,
          fencingToken,
        });
      }
    } catch (error) {
      this.ledger.setAnalysisStatus(analysisId, 'failed', true);
      throw error;
    }

    this.ledger.setAnalysisStatus(analysisId, 'in_progress');
    await this.advanceIfIbmIsTerminal(analysisId);
    return { analysisId };
  }

  async onIbmResult(
    analysisId: string,
    artifactId: string,
    result: {
      status: 'succeeded' | 'failed';
      summary?: unknown;
      issues?: unknown;
    },
  ): Promise<void> {
    const draft = reportDocument(this.ledger, analysisId);
    const reportArtifactId = draft.artifactKeys[artifactId];
    if (!reportArtifactId) return;
    const artifact = draft.ibm.artifacts.find((item) => item.id === reportArtifactId);
    if (!artifact) return;

    if (result.status === 'succeeded') {
      if (!result.summary || typeof result.summary !== 'object' || !Array.isArray(result.issues)) {
        throw new Error('Persisted IBM result is missing its summary or issues.');
      }
      const mapping = draft.sourceMappings[artifactId] ?? 'unavailable';
      artifact.ibmStatus = 'scanned';
      artifact.summary = result.summary as Summary;
      artifact.issues = (result.issues as Array<Record<string, unknown>>).map((issue) => {
        const sourceLocation = matchSourceLocation(
          typeof issue.path === 'string' ? issue.path : '',
          mapping,
        );
        return {
          ruleId: String(issue.ruleId),
          level: String(issue.level),
          message: typeof issue.message === 'string' ? issue.message : '',
          path: typeof issue.path === 'string' ? issue.path : '',
          snippet: typeof issue.snippet === 'string' ? issue.snippet : '',
          ...(typeof issue.help === 'string' ? { help: issue.help } : {}),
          inputKind: artifact.inputKind,
          sourceMapping: sourceLocation ? 'available' : 'unavailable',
          ...(sourceLocation ? { sourceLocation } : {}),
        };
      });
    } else {
      artifact.ibmStatus = 'error';
      artifact.error = 'IBM scan failed for this artifact.';
      artifact.summary = emptySummary();
      artifact.issues = [];
    }
    draft.ibm.scanCount = draft.ibm.artifacts.filter(
      (item) => item.ibmStatus === 'scanned',
    ).length;
    draft.ibm.summary = emptySummary();
    for (const item of draft.ibm.artifacts) {
      if (item.ibmStatus === 'scanned') addSummary(draft.ibm.summary, item.summary);
    }
    this.ledger.saveDistributedAnalysisReport(analysisId, toJsonValue(draft));
    await this.advanceIfIbmIsTerminal(analysisId);
  }

  async onAiResult(analysisId: string): Promise<void> {
    await this.finalizeIfAiIsTerminal(analysisId);
  }

  async failoverBlockRunRateLimit(input: {
    aiJobId: string;
    attemptId: string;
    fencingToken: string;
    providerId: string;
  }): Promise<boolean> {
    if (input.providerId !== 'blockrun' || !this.runtime.enqueueAiTarget) return false;
    const current = this.ledger.getAiTargetJobPayload(input.aiJobId);
    if (
      !current ||
      current.status !== 'in_progress' ||
      current.activeAttemptId !== input.attemptId ||
      current.fencingToken !== input.fencingToken ||
      !current.requestPayload ||
      current.attemptCount >= 3
    ) {
      return false;
    }

    const workerModelIds = new Set(
      parseWorkerModelCapabilities(this.environment.AI_WORKER_MODEL_IDS),
    );
    const now = Date.now();
    const fallbackProviders = new Set([
      'groq',
      'nvidia-nim',
      'cloudflare',
      'cohere',
      'sea-lion',
    ]);
    const nextModel = getConfiguredEligibleModels(this.environment).find((model) =>
      fallbackProviders.has(model.providerId) &&
      workerModelIds.has(model.modelId) &&
      !current.attemptedModelIds.includes(model.modelId) &&
      (this.modelCooldowns.get(model.modelId) ?? 0) <= now,
    );
    if (!nextModel) return false;

    const requestPayload = requestForModel(current.requestPayload, nextModel);
    const transitioned = this.ledger.tryFailoverRateLimitedAiTargetJob({
      aiJobId: input.aiJobId,
      expectedAttemptId: input.attemptId,
      expectedFencingToken: input.fencingToken,
      providerId: nextModel.providerId,
      modelId: nextModel.modelId,
      requestPayload,
    });
    if (!transitioned) return false;

    const attemptId = randomUUID();
    const fencingToken = randomUUID();
    if (!this.ledger.claimAiTargetJob(
      input.aiJobId,
      'central-failover',
      attemptId,
      fencingToken,
      nextModel.providerId,
      nextModel.modelId,
    )) {
      return false;
    }
    await this.runtime.enqueueAiTarget({
      kind: 'ai',
      aiJobId: input.aiJobId,
      analysisId: current.analysisId,
      targetId: current.targetId,
      attemptId,
      fencingToken,
      providerId: nextModel.providerId,
      modelId: nextModel.modelId,
    });
    return true;
  }

  async reapExpiredAiTargets(now = Date.now()): Promise<string[]> {
    const workerModelIds = new Set(
      parseWorkerModelCapabilities(this.environment.AI_WORKER_MODEL_IDS),
    );
    const eligibleModels = getConfiguredEligibleModels(this.environment).filter((model) =>
      workerModelIds.has(model.modelId),
    );
    const terminalAnalysisIds = new Set<string>();

    for (const [modelId, until] of this.modelCooldowns) {
      if (until <= now) this.modelCooldowns.delete(modelId);
    }

    for (const expired of this.ledger.getExpiredAiTargetJobs(now)) {
      const unattemptedModels = expired.attemptCount < 3
        ? eligibleModels.filter(
            (model) => !expired.attemptedModelIds.includes(model.modelId),
          )
        : [];
      const readyModels = unattemptedModels.filter(
        (model) => (this.modelCooldowns.get(model.modelId) ?? 0) <= now,
      );
      if (unattemptedModels.length > 0 && readyModels.length === 0) {
        // Defer re-enqueue while every remaining candidate model is cooling down after a 429.
        continue;
      }
      const nextModel = readyModels[0];
      const nextAttempt = nextModel
        ? {
            attemptId: randomUUID(),
            fencingToken: randomUUID(),
            providerId: nextModel.providerId,
            modelId: nextModel.modelId,
            requestPayload: requestForModel(expired.requestPayload, nextModel),
          }
        : undefined;
      const recovered = this.ledger.recoverExpiredAiTargetJob({
        aiJobId: expired.aiJobId,
        activeAttemptId: expired.activeAttemptId,
        fencingToken: expired.fencingToken,
        now,
        ...(nextAttempt ? { nextAttempt } : {}),
      });
      if (!recovered) continue;

      if (recovered.kind === 'terminalized') {
        terminalAnalysisIds.add(recovered.analysisId);
        continue;
      }
      await this.runtime.enqueueAiTarget({
        kind: 'ai',
        aiJobId: recovered.aiJobId,
        analysisId: recovered.analysisId,
        targetId: recovered.targetId,
        attemptId: recovered.attemptId,
        fencingToken: recovered.fencingToken,
        providerId: recovered.providerId,
        modelId: recovered.modelId,
      });
    }

    return [...terminalAnalysisIds];
  }

  async getStatus(analysisId: string): Promise<DistributedAnalysisStatus | null> {
    const analysis = this.ledger.getAnalysis(analysisId);
    if (!analysis || analysis.mode !== 'distributed') return null;
    if (!isTerminalAnalysis(analysis.status)) {
      await this.advanceIfIbmIsTerminal(analysisId);
      await this.finalizeIfAiIsTerminal(analysisId);
    }
    const current = this.ledger.getAnalysis(analysisId);
    if (!current) return null;
    const counts = this.ledger.getDistributedJobCounts(analysisId);
    const phase: DistributedAnalysisStatus['phase'] =
      isTerminalAnalysis(current.status)
        ? current.status === 'failed' ? 'failed' : 'completed'
        : counts.ibm.queued > 0 || counts.ibm.running > 0
          ? 'ibm'
          : 'ai';
    const completedTargetCount = counts.ai.completed;
    const skippedTargetCount = Math.max(
      0,
      current.eligibleTargetCount - counts.ai.total,
    );
    return {
      analysisId,
      status: current.status,
      phase,
      counts,
      targets: {
        extracted: current.extractedTargetCount,
        eligible: current.eligibleTargetCount,
        completed: completedTargetCount,
        skipped: skippedTargetCount,
        insufficientContext: counts.ai.insufficientContext,
        technicallyFailed: counts.ai.failed,
        ceiling: current.targetCeiling,
      },
      createdAt: current.createdAt,
      updatedAt: current.updatedAt,
      completedAt: current.completedAt,
    };
  }

  async getReport(analysisId: string): Promise<ProjectAnalyzeResult | null> {
    const status = await this.getStatus(analysisId);
    if (!status || !isTerminalAnalysis(status.status)) return null;
    const draft = reportDocument(this.ledger, analysisId);
    return draft.finalReport ?? null;
  }

  private getTargetCeiling(): number {
    const configured = this.environment.DISTRIBUTED_TARGET_CEILING?.trim();
    if (!configured) return 100;
    const value = Number(configured);
    if (!Number.isSafeInteger(value) || value < 1 || value > 150) {
      throw new Error('DISTRIBUTED_TARGET_CEILING must be an integer from 1 through 150.');
    }
    return value;
  }

  private async advanceIfIbmIsTerminal(analysisId: string): Promise<void> {
    const counts = this.ledger.getDistributedJobCounts(analysisId);
    if (counts.ibm.queued > 0 || counts.ibm.running > 0) return;
    const draft = reportDocument(this.ledger, analysisId);
    if (draft.finalReport || draft.ruleCoverage) {
      await this.finalizeIfAiIsTerminal(analysisId);
      return;
    }
    await this.prepareAndDispatchAi(analysisId, draft);
  }

  private async prepareAndDispatchAi(
    analysisId: string,
    draft: DistributedProjectDraft,
  ): Promise<void> {
    const analysis = this.ledger.getAnalysis(analysisId);
    if (!analysis) throw new Error('The analysis was not found.');
    const adapted = adaptReactProjectIndex(
      draft.index,
      draft.ibm.artifacts,
      analysis.targetCeiling,
    );
    const targetIds = new Map<string, string>();
    for (const target of draft.index.targets) {
      const id = targetLedgerId(analysisId, target.projectId);
      targetIds.set(target.projectId, id);
      this.ledger.createTarget({
        targetId: id,
        analysisId,
        projectId: target.projectId,
        targetKind: target.kind,
        filePath: target.loc.file,
        startLine: target.loc.startLine,
        startColumn: target.loc.startColumn,
        endLine: target.loc.endLine,
        endColumn: target.loc.endColumn,
        sourceExcerpt: target.sourceExcerpt,
      });
    }

    const optIn = this.environment.RAC_CONTEXTUAL_AI_ENABLED;
    if (optIn !== undefined && optIn !== 'true' && optIn !== 'false') {
      throw new Error('RAC_CONTEXTUAL_AI_ENABLED must be set to true or false.');
    }
    const eligibleModels = optIn === 'true'
      ? getConfiguredEligibleModels(this.environment).filter((model) =>
          parseWorkerModelCapabilities(this.environment.AI_WORKER_MODEL_IDS)
            .includes(model.modelId),
        )
      : [];
    const aiNotRunReason = adapted.budget.scheduledCount === 0
      ? undefined
      : eligibleModels.length > 0
        ? undefined
        : optIn === 'true'
          ? 'No model is eligible and enabled for distributed assessment.'
          : 'Distributed AI assessment is disabled by configuration.';
    const units = adapted.adapterResult.status === 'ready' ||
      adapted.adapterResult.status === 'partial'
      ? adapted.adapterResult.input.units
      : [];
    let queuedTargets = 0;
    for (const [index, unit] of units.entries()) {
      const persistentTargetId = targetIds.get(unit.focal.id);
      if (!persistentTargetId) continue;
      const model = eligibleModels.length > 0
        ? eligibleModels[index % eligibleModels.length]
        : undefined;
      const prepared = model
        ? prepareDistributedAssessment(unit, model, persistentTargetId)
        : undefined;
      const evidenceRefIds = prepared?.prepared.job.evidenceRefIds ?? [];
      for (const eligibility of unit.ruleEligibility ?? []) {
        const notRun = eligibility.status === 'eligible' && !prepared;
        this.ledger.setTargetRuleEligibility({
          analysisId,
          targetId: persistentTargetId,
          ruleId: eligibility.ruleId,
          status: eligibility.status === 'skipped' || notRun
            ? 'skipped'
            : eligibility.status,
          reason: eligibility.status === 'skipped'
            ? eligibility.reason
            : notRun
              ? aiNotRunReason ?? 'No eligible distributed assessment was prepared.'
              : null,
          evidenceRefIds: eligibility.status === 'eligible' ? evidenceRefIds : [],
        });
      }
      if (!prepared || !model) continue;

      const requestedAiJobId = randomUUID();
      const aiJobId = this.ledger.createAiTargetJob({
        aiJobId: requestedAiJobId,
        analysisId,
        targetId: persistentTargetId,
        ruleIds: prepared.ruleIds,
        providerId: model.providerId,
        modelId: model.modelId,
        requestPayload: toJsonValue(prepared.prepared.request),
      });
      for (const ruleId of prepared.ruleIds) {
        this.ledger.setTargetRuleEligibility({
          analysisId,
          targetId: persistentTargetId,
          ruleId,
          status: 'eligible',
          evidenceRefIds,
        });
      }
      const attemptId = randomUUID();
      const fencingToken = randomUUID();
      const claimed = this.ledger.claimAiTargetJob(
        aiJobId,
        'central-dispatch',
        attemptId,
        fencingToken,
        model.providerId,
        model.modelId,
      );
      if (!claimed) {
        if (this.ledger.getAiTargetJobPayload(aiJobId)) queuedTargets++;
        continue;
      }
      if (!this.runtime.enqueueAiTarget) {
        throw new Error('The distributed AI target queue is unavailable.');
      }
      await this.runtime.enqueueAiTarget({
        kind: 'ai',
        aiJobId,
        analysisId,
        targetId: persistentTargetId,
        attemptId,
        fencingToken,
        providerId: model.providerId,
        modelId: model.modelId,
      });
      queuedTargets++;
    }
    this.ledger.setAnalysisTargetCounts(
      analysisId,
      draft.index.targets.length,
      adapted.budget.scheduledCount,
    );
    draft.ruleCoverage = adapted.ruleCoverage.map((rule) => {
      if (!aiNotRunReason) return rule;
      return {
        ...rule,
        scheduledUnitCount: 0,
        notAssessedCount: rule.notAssessedCount + rule.scheduledUnitCount,
        reasons: [...new Set([...rule.reasons, aiNotRunReason])],
      };
    });
    draft.candidateGroups = adapted.candidateGroups;
    draft.budget = {
      maxUnits: adapted.budget.maxUnits,
      scheduledCount: queuedTargets,
      notAssessedCount: adapted.budget.notAssessedCount +
        (aiNotRunReason ? adapted.budget.scheduledCount : 0),
    };
    draft.aiNotRunReason = aiNotRunReason;
    this.ledger.saveDistributedAnalysisReport(analysisId, toJsonValue(draft));
    if (queuedTargets > 0) {
      this.ledger.setAnalysisStatus(analysisId, 'in_progress');
      return;
    }
    await this.finalizeReport(analysisId, draft, []);
  }

  private async finalizeIfAiIsTerminal(analysisId: string): Promise<void> {
    const counts = this.ledger.getDistributedJobCounts(analysisId);
    if (counts.ai.queued > 0 || counts.ai.running > 0) return;
    const draft = reportDocument(this.ledger, analysisId);
    if (!draft.ruleCoverage || draft.finalReport) return;
    const outcomes = this.makeAiOutcomes(draft, analysisId);
    await this.finalizeReport(analysisId, draft, outcomes);
  }

  private makeAiOutcomes(
    draft: DistributedProjectDraft,
    analysisId: string,
  ): AdvisoryJobOutcome[] {
    const targetByProjectId = new Map(
      draft.index.targets.map((target) => [target.projectId, target]),
    );
    return this.ledger.getDistributedAiOutcomeRecords(analysisId).flatMap((job) => {
      const target = targetByProjectId.get(job.projectId);
      const request = job.requestPayload;
      let evidence: Array<{ id: string; text?: string }> = [];
      if (request && typeof request === 'object' && !Array.isArray(request)) {
        const messages = request.messages;
        if (Array.isArray(messages)) {
          const userMessage = messages.find(
            (message) => typeof message === 'object' &&
              message !== null && !Array.isArray(message) &&
              (message as Record<string, JsonValue>).role === 'user',
          );
          const content = userMessage && typeof userMessage === 'object' &&
            !Array.isArray(userMessage)
            ? (userMessage as Record<string, JsonValue>).content
            : null;
          if (typeof content === 'string') {
            const parsed = JSON.parse(content) as {
              context?: { evidence?: Array<{ id?: unknown; text?: unknown }> };
            };
            evidence = (parsed.context?.evidence ?? []).flatMap((item) =>
              typeof item.id === 'string'
                ? [{
                    id: item.id,
                    ...(typeof item.text === 'string' ? { text: item.text } : {}),
                  }]
                : [],
            );
          }
        }
      }
      const resultsByRule = new Map(job.results.map((result) => [result.ruleId, result]));
      return job.ruleIds.map((ruleId) => {
        const result = resultsByRule.get(ruleId);
        const successful = job.status === 'succeeded' && result !== undefined;
        const normalizedResult = successful
          ? {
              targetId: job.projectId,
              ruleId,
              providerId: job.providerId,
              modelId: job.modelId,
              status: result.status,
              explanation: result.explanation,
              evidenceRefs: result.evidenceRefIds,
              ...(result.confidence !== null ? { confidence: result.confidence } : {}),
            }
          : null;
        return {
          jobId: `${job.jobId}:${ruleId}`,
          providerId: job.providerId,
          modelId: job.modelId,
          targetId: job.projectId,
          componentRef: job.projectId,
          ...(target
            ? {
                sourceExcerpt: target.sourceExcerpt,
                sourceLanguage: /\.tsx?$/i.test(target.loc.file) ? 'tsx' as const : 'jsx' as const,
                sourceLocation: {
                  file: target.loc.file,
                  startLine: target.loc.startLine,
                  startColumn: target.loc.startColumn,
                  endLine: target.loc.endLine,
                  endColumn: target.loc.endColumn,
                },
              }
            : {}),
          ruleId,
          status: successful ? 'succeeded' as const : 'permanent_failed' as const,
          validationStatus: successful ? 'valid' as const : 'not_run' as const,
          errorClass: successful ? null : 'technical_failure',
          attemptCount: job.attemptCount,
          attemptedModelIds: job.attemptedModelIds,
          normalizedResult,
          evidence,
        };
      });
    });
  }

  private async finalizeReport(
    analysisId: string,
    draft: DistributedProjectDraft,
    outcomes: readonly AdvisoryJobOutcome[],
  ): Promise<void> {
    const allIbmIssues = draft.ibm.artifacts.flatMap((artifact) =>
      artifact.ibmStatus === 'scanned' ? artifact.issues : [],
    );
    const advisoryReport = aggregateAdvisoryReport(
      Object.values(MODEL_CANDIDATES),
      outcomes,
      allIbmIssues,
    );
    if (draft.aiNotRunReason) {
      advisoryReport.models = advisoryReport.models.map((model) => ({
        ...model,
        reason: [model.reason, draft.aiNotRunReason].filter(Boolean).join(' '),
      }));
    }
    const ibmHasPartialCoverage =
      draft.ibm.artifacts.some(
        (artifact) => artifact.ibmStatus !== 'scanned' || artifact.omissions.length > 0,
      ) ||
      draft.ibm.pageRoots === 'ambiguous' ||
      draft.ibm.skippedRoots.length > 0 ||
      draft.index.routeCandidates.some((route) => route.element === 'dynamic') ||
      draft.manifest.completeness === 'partial' ||
      draft.index.completeness === 'partial';
    draft.ibm.status = ibmHasPartialCoverage ? 'partial' : 'complete';
    advisoryReport.fixingPrompt = buildProjectFixingPrompt({
      manifest: draft.manifest,
      index: draft.index,
      ibm: draft.ibm,
      ruleCoverage: draft.ruleCoverage ?? [],
      advisoryReport,
    });
    const finalReport: ProjectAnalyzeResult = {
      manifest: draft.manifest,
      index: draft.index,
      ibm: draft.ibm,
      ruleCoverage: draft.ruleCoverage ?? [],
      candidateGroups: draft.candidateGroups ?? [],
      budget: draft.budget ?? {
        maxUnits: this.getTargetCeiling(),
        scheduledCount: 0,
        notAssessedCount: 0,
      },
      advisoryReport,
    };
    draft.finalReport = finalReport;
    this.ledger.saveDistributedAnalysisReport(analysisId, toJsonValue(draft));
    const counts = this.ledger.getDistributedJobCounts(analysisId);
    const analysis = this.ledger.getAnalysis(analysisId);
    const hasFailures = counts.ibm.failed > 0 ||
      counts.ai.failed > 0 ||
      (analysis?.eligibleTargetCount ?? 0) > counts.ai.total ||
      (draft.budget?.notAssessedCount ?? 0) > 0;
    this.ledger.setAnalysisStatus(
      analysisId,
      hasFailures || ibmHasPartialCoverage ? 'partial' : 'succeeded',
      true,
    );
  }
}
