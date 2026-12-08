import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BatchLedger } from '../../src/ai/batchLedger.js';
import {
  getEligibleModels,
  MODEL_CANDIDATES,
  type CandidateModelId,
  type EligibleModelCandidate,
  type ModelCandidate,
} from '../../src/ai/config.js';
import type {
  SchedulerBatchInput,
  SchedulerRunResult,
} from '../../src/ai/scheduler.js';
import {
  adaptContextSnapshotV2,
} from '../../src/services/contextAdapterV2.js';
import { extractHtmlContextResultV2 } from '../../src/services/contextExtractionV2.js';
import { adaptReactSourceSnapshot } from '../../src/services/reactSourceAdapter.js';
import { extractReactSourceTargets } from '../../src/services/reactSourceExtractor.js';
import { SOURCE_RULE_POLICIES } from '../../src/services/reactSourceRuleMap.js';
import {
  ASSESSMENT_SCHEMA,
  computeTargetMaxOutputTokens,
  runContextualAssessmentJobs,
} from '../../src/services/contextualAssessmentScheduler.js';
import type { ContextAdapterResult } from '../../src/types/contextV2.js';

const html = '<!doctype html><html><body><button>Continue</button></body></html>';
const filename = 'sample.html';

const optedInGroqEnvironment = {
  RAC_CONTEXTUAL_AI_ENABLED: 'true',
  GROQ_API_KEY: 'test-groq-secret-placeholder',
} as const;

const model = {
  providerId: 'groq',
  modelId: 'openai/gpt-oss-120b',
  applicationMaxOutputTokens: 512,
} as unknown as EligibleModelCandidate;
const originalCandidates = new Map<CandidateModelId, ModelCandidate>();

function enableTestModels(...modelIds: CandidateModelId[]) {
  for (const modelId of modelIds) {
    const candidate = MODEL_CANDIDATES[modelId];
    if (!originalCandidates.has(modelId)) {
      originalCandidates.set(modelId, structuredClone(candidate));
    }
    candidate.verificationStatus = 'verified';
    candidate.accountVerificationStatus = 'verified';
    candidate.runtimeVerificationStatus = 'verified';
    candidate.accountEligibility = 'zero_cost_eligible';
    candidate.eligibility = 'eligible';
    candidate.operatorEnabled = true;
    candidate.structuredOutput = 'strict_json_schema';
    candidate.documentedCapabilities.apiParameters.responseFormat = 'documented';
    candidate.documentedCapabilities.strictJsonSchemaParameter = 'documented';
    candidate.documentedCapabilities.strictJsonSchemaModelSupport = 'documented';
    candidate.maxOutputTokens ??= 4_096;
    candidate.outputLimitEvidence = 'provider_documented';
  }
}

function createScheduler(
  status: SchedulerRunResult['jobs'][number]['status'] = 'succeeded',
) {
  let preparedRequest: ReturnType<
    SchedulerBatchInput['assessments'][number]['prepare']
  > | undefined;
  const scheduler = {
    run: vi.fn(async (batches: readonly SchedulerBatchInput[]) => {
      const batch = batches[0];
      const assessment = batch?.assessments[0];
      if (!batch || !assessment) {
        throw new Error('Expected one prepared assessment.');
      }
      preparedRequest = assessment.prepare(model);
      const normalizedResult =
        status === 'succeeded'
          ? {
              targetId: preparedRequest.job.componentId,
              providerId: model.providerId,
              modelId: model.modelId,
              results: preparedRequest.job.ruleIds.map((ruleId) => ({
                targetId: preparedRequest.job.componentId,
                ruleId,
                status: 'potential_issue',
                explanation: 'Violation: The available label may not explain the action.',
                evidenceRefs: [...preparedRequest.sentEvidenceRefIds],
                providerId: model.providerId,
                modelId: model.modelId,
              })),
            }
          : null;
      return {
        batches: [],
        jobs: [
          {
            batchId: 'batch-1',
            jobId: 'job-1',
            providerId: model.providerId,
            modelId: model.modelId,
            componentId: preparedRequest.job.componentId,
            ruleId: preparedRequest.job.ruleIds[0] ?? '',
            status,
            errorClass: status === 'succeeded' ? null : 'provider_authentication',
            result: normalizedResult,
          },
        ],
        blockedModels: [],
        preflightIssues: [],
      } satisfies SchedulerRunResult;
    }),
  };
  return {
    scheduler,
    getPreparedRequest: () => preparedRequest,
  };
}

describe('contextual assessment scheduler integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    originalCandidates.clear();
  });

  afterEach(() => {
    for (const [modelId, candidate] of originalCandidates) {
      Object.assign(MODEL_CANDIDATES[modelId], candidate);
    }
    originalCandidates.clear();
  });

  it('does not invoke scheduling when credentials exist without explicit opt-in', async () => {
    const context = adaptContextSnapshotV2(extractHtmlContextResultV2(html));
    const disabledScheduler = createScheduler().scheduler;

    await expect(
      runContextualAssessmentJobs(context, html, filename, {
        environment: {
          GROQ_API_KEY: 'test-groq-secret-placeholder',
          CLOUDFLARE_ACCOUNT_ID: 'test-account-id',
          CLOUDFLARE_API_TOKEN: 'test-cloudflare-secret-placeholder',
        },
        scheduler: disabledScheduler,
      }),
    ).resolves.toEqual({ outcomes: [] });
    expect(disabledScheduler.run).not.toHaveBeenCalled();
  });

  it('does not schedule eligible models whose provider credentials are missing', async () => {
    const context = adaptContextSnapshotV2(extractHtmlContextResultV2(html));
    const missingCredentialScheduler = createScheduler().scheduler;

    await expect(
      runContextualAssessmentJobs(context, html, filename, {
        environment: { RAC_CONTEXTUAL_AI_ENABLED: 'true' },
        scheduler: missingCredentialScheduler,
      }),
    ).resolves.toEqual({ outcomes: [] });
    expect(missingCredentialScheduler.run).not.toHaveBeenCalled();
  });

  it('rejects malformed opt-in values without scheduling', async () => {
    const context = adaptContextSnapshotV2(extractHtmlContextResultV2(html));
    const disabledScheduler = createScheduler().scheduler;
    await expect(
      runContextualAssessmentJobs(context, html, filename, {
        environment: { RAC_CONTEXTUAL_AI_ENABLED: 'yes' },
        scheduler: disabledScheduler,
      }),
    ).rejects.toThrow('RAC_CONTEXTUAL_AI_ENABLED must be set to true or false.');
    expect(disabledScheduler.run).not.toHaveBeenCalled();
  });

  it('preserves snapshot, target, rule, and sent-evidence identity', async () => {
    const context = adaptContextSnapshotV2(extractHtmlContextResultV2(html));
    expect(context.status).toBe('ready');
    const { scheduler, getPreparedRequest } = createScheduler();
    const execution = await runContextualAssessmentJobs(
      context,
      html,
      filename,
      {
        environment: optedInGroqEnvironment,
        scheduler,
      },
    );
    const batch = scheduler.run.mock.calls[0]?.[0][0];
    const prepared = getPreparedRequest();

    expect(batch?.batch.contentHash).toBe(
      createHash('sha256').update(html, 'utf8').digest('hex'),
    );
    expect(prepared?.job.componentId).toBe(context.input.units[0]?.focal.id);
    expect(prepared?.job.ruleIds).toEqual(['BUTTON-PURPOSE-CLARITY']);
    expect(prepared?.sentEvidenceRefIds).toEqual(
      prepared?.job.evidenceRefIds,
    );
    expect(prepared?.sentEvidenceRefIds).toContain(
      context.input.units[0]?.focal.id,
    );

    const requestBody = JSON.parse(
      prepared?.request.messages[1]?.content ?? '{}',
    ) as {
      targetId?: string;
      rules?: Array<{ ruleId?: string; guidance?: string }>;
      context?: {
        evidence?: Array<{ id: string; text?: string; recordType?: string }>;
      };
    };
    expect(requestBody.targetId).toBe(prepared?.job.componentId);
    expect(requestBody).not.toHaveProperty('providerId');
    expect(requestBody).not.toHaveProperty('modelId');
    expect(requestBody.rules?.[0]?.ruleId).toBe('BUTTON-PURPOSE-CLARITY');
    expect(requestBody.rules?.[0]?.guidance).toContain(
      'Do not infer handler behavior',
    );
    expect(requestBody.context?.evidence?.map(({ id }) => id)).toEqual(
      prepared?.sentEvidenceRefIds,
    );
    expect(prepared?.request.messages[1]?.content).not.toContain(html);
    expect(prepared?.request.messages[0]?.content).toContain(
      'result value: violation, pass, or incomplete',
    );
    expect(prepared?.request.responseSchema.schema).toMatchObject({
      required: ['results'],
      properties: {
        results: {
          items: {
            required: [
              'targetId',
              'ruleId',
              'result',
              'message',
              'reason',
              'evidenceRefs',
            ],
          },
        },
      },
    });
    expect(prepared?.request.responseSchema.schema).not.toHaveProperty(
      'properties.providerId',
    );
    expect(prepared?.request.responseSchema.schema).not.toHaveProperty(
      'properties.modelId',
    );
    expect(prepared?.request.messages[0]?.content).toContain(
      'Do not suggest IBM, another analyzer, a generic website, or an external source',
    );
    expect(prepared?.request.timeoutMs).toBe(45_000);
    expect(execution.outcomes).toMatchObject([
      {
        jobId: 'job-1',
        targetId: prepared?.job.componentId,
        ruleId: 'BUTTON-PURPOSE-CLARITY',
        status: 'succeeded',
        validationStatus: 'valid',
      },
    ]);
  });

  it('creates one schema-v2 job and one report outcome per eligible target rule', async () => {
    const extracted = adaptContextSnapshotV2(extractHtmlContextResultV2(html));
    if (extracted.status !== 'ready' && extracted.status !== 'partial') {
      throw new Error('Expected HTML context extraction to produce a target.');
    }
    const firstUnit = extracted.input.units[0];
    if (!firstUnit) throw new Error('Expected one extracted target unit.');
    const multiRuleContext: ContextAdapterResult = {
      ...extracted,
      input: {
        ...extracted.input,
        units: [{
          ...firstUnit,
          rules: ['BUTTON-PURPOSE-CLARITY', 'BUTTON-NAME-AMBIGUITY'],
        }, ...extracted.input.units.slice(1)],
      },
    };
    const { scheduler, getPreparedRequest } = createScheduler();
    const execution = await runContextualAssessmentJobs(
      multiRuleContext,
      html,
      filename,
      {
        environment: optedInGroqEnvironment,
        scheduler,
      },
    );
    const prepared = getPreparedRequest();
    const requestBody = JSON.parse(
      prepared?.request.messages[1]?.content ?? '{}',
    ) as { rules?: Array<{ ruleId?: string; allowedEvidenceRefIds?: string[] }> };

    expect(scheduler.run).toHaveBeenCalledTimes(1);
    expect(prepared?.job.ruleIds).toEqual([
      'BUTTON-PURPOSE-CLARITY',
      'BUTTON-NAME-AMBIGUITY',
    ]);
    expect(requestBody.rules?.map((rule) => rule.ruleId)).toEqual(
      prepared?.job.ruleIds,
    );
    expect(requestBody.rules?.every((rule) =>
      rule.allowedEvidenceRefIds?.every((id) =>
        prepared?.sentEvidenceRefIds.includes(id),
      ),
    )).toBe(true);
    expect(execution.outcomes.map((outcome) => outcome.ruleId)).toEqual(
      prepared?.job.ruleIds,
    );
  });

  it('dispatches bounded JSX source with source-specific prompts and batch metadata', async () => {
    const source = '<button aria-label="Save changes">{actionLabel}</button>';
    const extraction = extractReactSourceTargets(source, 'SaveButton.tsx');
    expect(extraction.status).toBe('available');
    if (extraction.status !== 'available') {
      throw new Error('Expected React source extraction to succeed.');
    }
    const context = adaptReactSourceSnapshot(extraction.snapshot);
    expect(context.status).toBe('ready');
    const { scheduler, getPreparedRequest } = createScheduler();
    const execution = await runContextualAssessmentJobs(
      context,
      source,
      'SaveButton.tsx',
      {
        environment: optedInGroqEnvironment,
        scheduler,
        sourceKind: 'react-source-file',
      },
    );
    const batch = scheduler.run.mock.calls[0]?.[0][0];
    const prepared = getPreparedRequest();
    const requestBody = JSON.parse(
      prepared?.request.messages[1]?.content ?? '{}',
    ) as {
      rules?: Array<{ ruleId?: string; guidance?: string }>;
      context?: {
        target?: {
          htmlSnippet?: string;
          sourceExcerpt?: string;
          sourceLanguage?: string;
          sourceLocation?: { file?: string; startLine?: number };
          sourceEvidence?: { hasDynamicChildren?: boolean };
        };
      };
    };

    expect(batch?.batch).toMatchObject({
      sourceKind: 'react-source-file',
      projectId: expect.stringMatching(/^react-source-file:/),
      extractionVersion: 'react-source-v1',
    });
    expect(prepared?.job.promptVersion).toContain('react-source-v1');
    expect(requestBody.context?.target).toMatchObject({
      sourceExcerpt: '<button aria-label="Save changes">{actionLabel}</button>',
      sourceLanguage: 'tsx',
      sourceLocation: { file: 'SaveButton.tsx', startLine: 1 },
      sourceEvidence: { hasDynamicChildren: true },
    });
    expect(requestBody.context?.target?.htmlSnippet).toBeUndefined();
    expect(requestBody.rules?.find((rule) => rule.ruleId === 'BUTTON-PURPOSE-CLARITY')?.guidance).toBe(
      SOURCE_RULE_POLICIES['BUTTON-PURPOSE-CLARITY'].ruleGuidance,
    );
    expect(prepared?.request.messages[0]?.content).toContain(
      'do not infer runtime behavior',
    );
    expect(execution.outcomes[0]).toMatchObject({
      sourceExcerpt: '<button aria-label="Save changes">{actionLabel}</button>',
      sourceLanguage: 'tsx',
    });
  });

  it('sends bounded associated static context and explicit rule criteria', async () => {
    const contextualHtml =
      '<!doctype html><html><body><form aria-label="Profile settings"><fieldset><legend>Contact details</legend><label for="email">Email address</label><input id="email" name="email" type="email"><label for="phone">Phone number</label><input id="phone" name="phone" type="tel"></fieldset></form></body></html>';
    const extraction = extractHtmlContextResultV2(
      contextualHtml,
      'single-document',
      filename,
    );
    expect(extraction.status).toBe('available');
    if (extraction.status !== 'available') {
      throw new Error('Expected static context extraction to succeed.');
    }
    const context = adaptContextSnapshotV2(extraction.snapshot);
    const { scheduler, getPreparedRequest } = createScheduler();

    await runContextualAssessmentJobs(context, contextualHtml, filename, {
      environment: optedInGroqEnvironment,
      scheduler,
      projectContext: extraction.projectContext,
    });

    const requestBody = JSON.parse(
      getPreparedRequest()?.request.messages[1]?.content ?? '{}',
    ) as {
      rules?: Array<{ ruleId?: string; guidance?: string }>;
      context?: {
        target?: {
          attributes?: {
            inputType?: {
              status: string;
              value?: { value: string };
            };
          };
        };
        evidence?: Array<{
          id: string;
          text?: string;
          recordType?: string;
          tagName?: string;
          category?: string;
          targetKind?: string;
          parentId?: string;
          parentContext?: boolean;
          attributes?: Record<string, unknown>;
        }>;
        parentContext?: {
          rootRecordId: string;
          recordIds: string[];
          complete: boolean;
        };
      };
    };
    const formRuleGuidance = requestBody.rules?.find(
      (rule) => rule.ruleId === 'FORM-LABEL-RELEVANCE',
    )?.guidance;
    expect(formRuleGuidance).toContain(
      'A name attribute alone does not establish purpose',
    );
    expect(formRuleGuidance).toContain(
      'input-format constraint',
    );
    const formContext = requestBody.context?.evidence?.find(
      (item) => item.tagName === 'form',
    );
    const fieldsetContext = requestBody.context?.evidence?.find(
      (item) => item.tagName === 'fieldset',
    );
    const siblingControl = requestBody.context?.evidence?.find(
      (item) =>
        item.targetKind === 'form-control' &&
        item.id !== requestBody.context?.evidence?.find(
          (evidence) => evidence.targetKind === 'form-control',
        )?.id,
    );
    expect(formContext).toMatchObject({
      category: 'form',
      parentContext: true,
      attributes: {
        'aria-label': {
          status: 'present',
          value: 'Profile settings',
        },
      },
    });
    expect(requestBody.context?.target?.attributes?.inputType).toMatchObject({
      status: 'present',
      value: { value: 'email' },
    });
    expect(fieldsetContext).toMatchObject({
      category: 'group',
      parentId: formContext?.id,
      parentContext: true,
    });
    expect(siblingControl?.attributes).toMatchObject({
      inputType: { status: 'present', value: { value: 'tel' } },
    });
    expect(requestBody.context?.parentContext).toMatchObject({
      rootRecordId: formContext?.id,
      complete: true,
    });
    expect(requestBody.context?.evidence).toContainEqual(
      expect.objectContaining({
        tagName: 'legend',
        text: 'Contact details',
      }),
    );
  });

  it('marks a resolved native label as explicitly associated in the model payload', async () => {
    const contextualHtml =
      '<!doctype html><html><body><form><label for="month">Favorite color</label><input id="month" type="month" placeholder="Month"></form></body></html>';
    const extraction = extractHtmlContextResultV2(
      contextualHtml,
      'single-document',
      filename,
    );
    expect(extraction.status).toBe('available');
    if (extraction.status !== 'available') {
      throw new Error('Expected static context extraction to succeed.');
    }
    const context = adaptContextSnapshotV2(extraction.snapshot);
    const { scheduler, getPreparedRequest } = createScheduler();

    await runContextualAssessmentJobs(context, contextualHtml, filename, {
      environment: optedInGroqEnvironment,
      scheduler,
      projectContext: extraction.projectContext,
    });

    const requestBody = JSON.parse(
      getPreparedRequest()?.request.messages[1]?.content ?? '{}',
    ) as {
      rules?: Array<{ ruleId?: string; guidance?: string }>;
      context?: {
        target?: {
          attributes?: {
            inputType?: { status: string; value?: { value: string } };
          };
        };
        evidence?: Array<{
          id: string;
          text?: string;
          associations?: Array<{ kind: string; provenance: string }>;
        }>;
      };
    };
    expect(requestBody.context?.target?.attributes?.inputType).toMatchObject({
      status: 'present',
      value: { value: 'month' },
    });
    expect(requestBody.context?.evidence).toContainEqual(
      expect.objectContaining({
        text: 'Favorite color',
        associations: [
          { kind: 'native-label', provenance: 'native-html' },
        ],
      }),
    );
    expect(requestBody.rules?.find((rule) => rule.ruleId === 'FORM-LABEL-RELEVANCE')?.guidance).toContain(
      'month, time, week, email',
    );
  });

  it('passes an IBM-style DOM path and exact bounded HTML source snippet', async () => {
    const sourceHtml =
      '<!doctype html><html><body><main><form><label for="email">Email</label><input id="email" type="email"></form></main></body></html>';
    const extraction = extractHtmlContextResultV2(
      sourceHtml,
      'single-document',
      filename,
    );
    expect(extraction.status).toBe('available');
    if (extraction.status !== 'available') {
      throw new Error('Expected static context extraction to succeed.');
    }
    const context = adaptContextSnapshotV2(extraction.snapshot);
    const { scheduler, getPreparedRequest } = createScheduler();
    const execution = await runContextualAssessmentJobs(
      context,
      sourceHtml,
      filename,
      {
        environment: optedInGroqEnvironment,
        scheduler,
        projectContext: extraction.projectContext,
      },
    );
    const requestBody = JSON.parse(
      getPreparedRequest()?.request.messages[1]?.content ?? '{}',
    ) as {
      context?: {
        target?: { domPath?: string; htmlSnippet?: string };
      };
    };

    expect(requestBody.context?.target).toMatchObject({
      domPath: '/html[1]/body[1]/main[1]/form[1]/input[1]',
      htmlSnippet: '<input id="email" type="email">',
    });
    expect(execution.outcomes[0]).toMatchObject({
      domPath: '/html[1]/body[1]/main[1]/form[1]/input[1]',
      htmlSnippet: '<input id="email" type="email">',
    });
  });

  it('does not assess authored ARIA names without browser-computed names', async () => {
    const widgetHtml =
      '<!doctype html><html><body><div role="button" aria-label="Thing" tabindex="0"></div></body></html>';
    const context = adaptContextSnapshotV2(
      extractHtmlContextResultV2(widgetHtml),
    );
    const scheduler = { run: vi.fn() };

    await expect(
      runContextualAssessmentJobs(context, widgetHtml, filename, {
        environment: optedInGroqEnvironment,
        scheduler,
      }),
    ).resolves.toEqual({ outcomes: [] });
    expect(scheduler.run).not.toHaveBeenCalled();
  });

  it('randomizes model order while assigning each component to one distinct model', async () => {
    enableTestModels('openai/gpt-oss-20b', 'qwen/qwen3.8-27b');
    const twoButtonHtml =
      '<!doctype html><html><body><button>Save</button><button>Cancel</button></body></html>';
    const context = adaptContextSnapshotV2(
      extractHtmlContextResultV2(twoButtonHtml),
    );
    expect(context.status).toBe('ready');
    expect(context.input.units).toHaveLength(2);

    const { scheduler } = createScheduler();
    await runContextualAssessmentJobs(context, twoButtonHtml, filename, {
      environment: optedInGroqEnvironment,
      scheduler,
      random: () => 0,
    });

    const batch = scheduler.run.mock.calls[0]?.[0][0];
    expect(batch?.assessments).toHaveLength(2);
    expect(batch?.assessments.map((assessment) => assessment.modelId)).toEqual([
      'openai/gpt-oss-20b',
      'qwen/qwen3.8-27b',
    ]);
  });

  it('does not retry a different model when a valid rule result abstains', async () => {
    enableTestModels(
      'openai/gpt-oss-20b',
      'qwen/qwen3.8-27b',
      '@cf/zai-org/glm-4.7-flash',
    );
    const context = adaptContextSnapshotV2(extractHtmlContextResultV2(html));
    const modelIds: string[] = [];
    let runNumber = 0;
    const statuses = ['insufficient_context'] as const;
    const scheduler = {
      run: vi.fn(async (batches: readonly SchedulerBatchInput[]) => {
        const batch = batches[0];
        const assessment = batch?.assessments[0];
        if (!batch || !assessment?.modelId) {
          throw new Error('Expected an explicitly assigned model assessment.');
        }
        const candidate = getEligibleModels().find(
          (item) => item.modelId === assessment.modelId,
        );
        if (!candidate) {
          throw new Error('The assigned model should be eligible.');
        }
        modelIds.push(candidate.modelId);
        const prepared = assessment.prepare(candidate);
        const status = statuses[runNumber++];
        if (!status) {
          throw new Error('The scheduler exceeded its one-target-job bound.');
        }
        return {
          batches: [],
          blockedModels: [],
          preflightIssues: [],
          jobs: [{
            batchId: `batch-${runNumber}`,
            jobId: `job-${runNumber}`,
            providerId: candidate.providerId,
            modelId: candidate.modelId,
            componentId: prepared.job.componentId,
            ruleId: prepared.job.ruleIds[0] ?? '',
            status: 'succeeded',
            errorClass: null,
            result: {
              targetId: prepared.job.componentId,
              providerId: candidate.providerId,
              modelId: candidate.modelId,
              results: prepared.job.ruleIds.map((ruleId) => ({
                targetId: prepared.job.componentId,
                ruleId,
                providerId: candidate.providerId,
                modelId: candidate.modelId,
                status,
                explanation: 'Insufficient context: the supplied evidence is incomplete.',
                evidenceRefs: [],
              })),
            },
          }],
        } satisfies SchedulerRunResult;
      }),
    };

    const execution = await runContextualAssessmentJobs(context, html, filename, {
      environment: optedInGroqEnvironment,
      scheduler,
      random: () => 0,
    });

    expect(scheduler.run).toHaveBeenCalledTimes(1);
    expect(modelIds).toHaveLength(1);
    expect(execution.outcomes).toHaveLength(1);
    expect(execution.outcomes.map((item) => item.normalizedResult?.status))
      .toEqual(statuses);
  });

  it('persists eligible and withheld rule coverage with specific reasons', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'rac-multi-rule-'));
    const ledgerPath = join(directory, 'eligibility.sqlite');
    const ledger = new BatchLedger({ filePath: ledgerPath, environment: {} });
    const source = '<img alt="Home icon" src="/home.svg" />';
    const extraction = extractReactSourceTargets(source, 'HomeIcon.tsx');
    if (extraction.status !== 'available') {
      throw new Error('Expected static image source extraction to succeed.');
    }
    const context = adaptReactSourceSnapshot(extraction.snapshot);
    const { scheduler } = createScheduler();

    try {
      await runContextualAssessmentJobs(context, source, 'HomeIcon.tsx', {
        environment: optedInGroqEnvironment,
        scheduler,
        ledger,
        sourceKind: 'react-source-file',
      });

      const database = new DatabaseSync(ledgerPath, { readOnly: true });
      const rows = database.prepare(`
        SELECT rule_id, status, reason FROM target_rule_eligibility
        ORDER BY rule_id;
      `).all();
      database.close();
      expect(rows).toEqual(expect.arrayContaining([
        {
          rule_id: 'IMG-ALT-REDUNDANCY',
          status: 'eligible',
          reason: null,
        },
        expect.objectContaining({
          rule_id: 'IMG-ALT-RELEVANCE',
          status: 'skipped',
          reason: expect.stringContaining('[IMAGE]'),
        }),
      ]));
    } finally {
      ledger.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('reports failed scheduler jobs without turning them into findings', async () => {
    const context = adaptContextSnapshotV2(extractHtmlContextResultV2(html));
    const { scheduler } = createScheduler('permanent_failed');
    const execution = await runContextualAssessmentJobs(
      context,
      html,
      filename,
      {
        environment: optedInGroqEnvironment,
        scheduler,
      },
    );

    expect(execution.outcomes).toMatchObject([
      {
        status: 'permanent_failed',
        validationStatus: 'not_run',
        normalizedResult: null,
        errorClass: 'provider_authentication',
      },
    ]);
    expect(scheduler.run).toHaveBeenCalledOnce();
  });

  it('reuses unchanged snapshots and creates a new snapshot when HTML changes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'rac-prompt17-'));
    const ledger = new BatchLedger({
      filePath: join(directory, 'acceptance.sqlite'),
      environment: {},
    });
    const snapshotIds: string[] = [];
    const scheduler = {
      run: vi.fn(async (batches) => {
        const batch = batches[0];
        if (!batch) {
          throw new Error('Expected one scheduler batch.');
        }
        const record = ledger.createBatch({
          ...batch.batch,
          plannedJobCount: 0,
        });
        snapshotIds.push(record.snapshotId);
        return {
          batches: [record],
          jobs: [],
          blockedModels: [],
          preflightIssues: [],
        } satisfies SchedulerRunResult;
      }),
    };

    try {
      const context = adaptContextSnapshotV2(extractHtmlContextResultV2(html));
      for (const content of [html, html, `${html}<!-- changed -->`]) {
        await runContextualAssessmentJobs(context, content, filename, {
          environment: optedInGroqEnvironment,
          scheduler,
        });
      }

      expect(snapshotIds).toHaveLength(3);
      expect(snapshotIds[0]).toBe(snapshotIds[1]);
      expect(snapshotIds[2]).not.toBe(snapshotIds[1]);
      expect(scheduler.run).toHaveBeenCalledTimes(3);
    } finally {
      ledger.close();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('requires every declared property in ASSESSMENT_SCHEMA for strict-mode providers', () => {
    expect(ASSESSMENT_SCHEMA.additionalProperties).toBe(false);
    expect(new Set(ASSESSMENT_SCHEMA.required)).toEqual(
      new Set(Object.keys(ASSESSMENT_SCHEMA.properties)),
    );

    const itemSchema = ASSESSMENT_SCHEMA.properties.results.items;
    expect(itemSchema.additionalProperties).toBe(false);
    expect(new Set(itemSchema.required)).toEqual(
      new Set(Object.keys(itemSchema.properties)),
    );
    const containsMaxLength = (value: unknown): boolean => {
      if (Array.isArray(value)) return value.some(containsMaxLength);
      if (typeof value !== 'object' || value === null) return false;
      return Object.entries(value).some(
        ([key, child]) => key === 'maxLength' || containsMaxLength(child),
      );
    };
    expect(containsMaxLength(ASSESSMENT_SCHEMA)).toBe(false);
  });

  it('scales maxOutputTokens with rule count and computes >= 2048 for a 5-rule target', () => {
    expect(computeTargetMaxOutputTokens(5, 16_384)).toBeGreaterThanOrEqual(2_048);
    expect(computeTargetMaxOutputTokens(5, 16_384)).toBe(3_584);
    expect(computeTargetMaxOutputTokens(5, 2_048)).toBe(2_048);
    expect(computeTargetMaxOutputTokens(1, 16_384)).toBe(1_536);
    expect(
      computeTargetMaxOutputTokens(
        1,
        4_096,
        'nvidia/nemotron-3.5-lightning:free',
      ),
    ).toBe(4_096);
    expect(
      computeTargetMaxOutputTokens(
        1,
        4_096,
        'aisingapore/Gemma-SEA-LION-v4-27B-IT',
      ),
    ).toBe(4_096);
  });
});
