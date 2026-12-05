import { describe, expect, it } from 'vitest';
import { MODEL_CANDIDATES } from '../../src/ai/config.js';
import { AssessmentValidationError, validateAssessment } from '../../src/ai/assessmentValidation.js';
import { analyzeProject } from '../../src/services/projectAnalyzer.js';
import { buildProjectCandidateGroups } from '../../src/services/reactProjectCandidates.js';
import { adaptReactProjectIndex } from '../../src/services/reactProjectAdapter.js';
import type { ProjectIndexTarget } from '../../src/types/reactProject.js';

describe('Prompt 04 — project rules, candidates, and twenty-three-model scheduling', () => {
  it('keeps the exact 23 configured MODEL_CANDIDATES intact', () => {
    const ids = Object.values(MODEL_CANDIDATES).map((m) => m.modelId);
    expect(ids).toEqual([
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'qwen/qwen3.8-27b',
      '@cf/zai-org/glm-4.7-flash',
      '@cf/google/gemma-4-26b-a4b-it',
      '@cf/ibm-granite/granite-4.0-h-micro',
      'nvidia/nemotron-3.5-bolt',
      'nvidia/nemotron-3-ultra-550b',
      'nvidia/nemotron-3-super-120b',
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'nvidia/nemotron-3.5-bolt-e4b',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'command-a-plus-05-2026',
      'command-a-03-2025',
      'command-r-plus-08-2024',
      'nvidia/nemotron-3.5-lightning:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'baidu/ernie-5.5-flash-preview:free',
      'aisingapore/Qwen-SEA-LION-v4-32B-IT',
      'aisingapore/Gemma-SEA-LION-v4-27B-IT',
      'groq/qwen/qwen3.6-27b',
      'google/gemini-3.1-flash-lite',
      'mistral/mistral-small-latest',
    ]);
  });

  it('runs IBM first, then calls scheduler once, excludes NOT_EVIDENCE_SENTINEL and .env, and withholds rules 1, 2, 13, 15, 19', async () => {
    const callOrder: string[] = [];
    let receivedUnits: Array<{ ruleId?: string; focal: { id: string } }> = [];

    const stubScanner = async (_html: string) => {
      callOrder.push('ibm');
      return {
        summary: {
          total: 0,
          violations: 0,
          potentialViolations: 0,
          recommendations: 0,
          potentialRecommendations: 0,
          manual: 0,
        },
        issues: [],
      };
    };

    const stubScheduler = async (context: Parameters<typeof analyzeProject>[3] extends never ? never : any) => {
      expect(callOrder.length).toBeGreaterThan(0);
      expect(callOrder.every((c) => c === 'ibm')).toBe(true);
      callOrder.push('scheduler');
      receivedUnits = context?.input.units ?? [];
      const targetId = receivedUnits[0]?.focal.id ?? 'proj:none:src/App.tsx:1:1:button';
      const ruleId = (receivedUnits[0]?.ruleId ?? 'BUTTON-PURPOSE-CLARITY') as any;
      return {
        outcomes: [
          {
            jobId: 'job-1',
            providerId: 'groq' as const,
            modelId: 'openai/gpt-oss-120b',
            targetId,
            componentRef: targetId,
            ruleId,
            status: 'succeeded' as const,
            validationStatus: 'valid' as const,
            evidence: [{ id: targetId, recordType: 'target' as const, text: 'Save' }],
            normalizedResult: {
              targetId,
              ruleId,
              status: 'potential_issue' as const,
              explanation: 'Potential issue: generic label text.',
              evidenceRefs: [targetId],
              providerId: 'groq' as const,
              modelId: 'openai/gpt-oss-120b',
            },
          },
        ],
      };
    };

    const appSource = `// NOT_EVIDENCE_SENTINEL
export function App() {
  return (
    <main>
      <img src="hero.png" alt="Hero banner" />
      <button aria-label="Save changes">Save</button>
      <div role="button" aria-label="Custom">Act</div>
      <input id="email" aria-errormessage="err-1" />
    </main>
  );
}`;

    const parts = [
      { relativePath: 'src/App.tsx', content: Buffer.from(appSource), byteLength: appSource.length },
      { relativePath: '.env', content: Buffer.from('SECRET_TOKEN=dummy'), byteLength: 18 },
    ];

    const result = await analyzeProject(parts, 'proj-04', stubScanner, stubScheduler);

    expect(callOrder[callOrder.length - 1]).toBe('scheduler');
    expect(callOrder.filter((c) => c === 'scheduler')).toHaveLength(1);

    const serializedUnits = JSON.stringify(receivedUnits);
    expect(serializedUnits).not.toContain('NOT_EVIDENCE_SENTINEL');
    expect(serializedUnits).not.toContain('SECRET_TOKEN');
    expect(serializedUnits).not.toContain('.env');

    // Rules 1, 2, 13, 15, 19 must have 0 scheduled units
    const scheduledRuleIds = new Set(
      receivedUnits.flatMap((unit) => unit.rules ?? (unit.ruleId ? [unit.ruleId] : [])),
    );
    expect(scheduledRuleIds.has('IMG-ALT-RELEVANCE')).toBe(false);
    expect(scheduledRuleIds.has('IMG-ALT-CLARITY')).toBe(false);
    expect(scheduledRuleIds.has('ARIA-NAME-CLARITY')).toBe(false);
    expect(scheduledRuleIds.has('ARIA-NAME-CONFLICT')).toBe(false);
    expect(scheduledRuleIds.has('CONTENT-ERROR-CLARITY')).toBe(false);

    expect(result.ruleCoverage).toHaveLength(20);
    for (const withheld of ['ARIA-NAME-CLARITY', 'ARIA-NAME-CONFLICT', 'CONTENT-ERROR-CLARITY']) {
      const row = result.ruleCoverage.find((r) => r.ruleId === withheld);
      expect(row).toBeDefined();
      expect(row!.scheduledUnitCount).toBe(0);
    }

    expect(result.advisoryReport.findings.length).toBeGreaterThan(0);
  });

function makeButtonTarget(
  id: string,
  file: string,
  line: number,
  label: string,
): ProjectIndexTarget {
  return {
    id,
    projectId: `proj:snap:${file}:${line}:5:button`,
    kind: 'button',
    tagName: 'button',
    loc: { file, startLine: line, startColumn: 5, endLine: line, endColumn: 25, startOffset: 0, endOffset: 20 },
    sourceExcerpt: `<button>${label}</button>`,
    sourceExcerptTruncated: false,
    ancestors: [],
    idProp: { status: 'absent' },
    role: { status: 'absent' },
    title: { status: 'absent' },
    className: { status: 'absent' },
    ariaLabel: { status: 'absent' },
    ariaLabelledby: { status: 'absent' },
    ariaDescribedby: { status: 'absent' },
    ariaErrormessage: { status: 'absent' },
    ariaHidden: { status: 'absent' },
    ariaInvalid: { status: 'absent' },
    ariaLive: { status: 'absent' },
    hasPropSpread: false,
    literalChildren: { text: label, truncated: false, hasDynamicChildren: false },
    buttonType: { status: 'absent' },
    disabled: { status: 'absent' },
    ariaPressed: { status: 'absent' },
    ariaExpanded: { status: 'absent' },
    ariaDisabled: { status: 'absent' },
  };
}

  it('groups two Save buttons across files into a rule-6 candidate without creating a deterministic violation', () => {
    const targets: ProjectIndexTarget[] = [
      makeButtonTarget('rs-1', 'src/A.tsx', 2, 'Save'),
      makeButtonTarget('rs-2', 'src/B.tsx', 4, 'Save'),
    ];

    const groups = buildProjectCandidateGroups(targets);
    const rule6 = groups.find((g) => g.ruleId === 'BUTTON-ACTION-CONSISTENCY');
    expect(rule6).toBeDefined();
    expect(rule6!.equivalence).toBe('not_proven');
    expect(rule6!.members).toHaveLength(2);
  });

  it('caps scheduled units at 20 and marks excess eligible units as not_assessed with request-budget', () => {
    const targets: ProjectIndexTarget[] = [];
    for (let i = 1; i <= 25; i++) {
      targets.push(makeButtonTarget(`rs-${i}`, 'src/Page.tsx', i, `Action ${i}`));
    }

    const adapted = adaptReactProjectIndex(
      {
        snapshotId: 'snap',
        completeness: 'complete',
        files: [{ relativePath: 'src/Page.tsx', status: 'parsed', reason: null, byteLength: 500 }],
        parseErrors: [],
        imports: [],
        exports: [],
        componentReferences: [],
        targets,
        limitsHit: [],
        aliasConfig: 'unavailable',
        externalImportCount: 0,
        routeCandidates: [],
      },
      [],
    );

    expect(adapted.budget.scheduledCount).toBe(20);
    expect(adapted.budget.notAssessedCount).toBeGreaterThan(0);
    expect(adapted.adapterResult.status === 'ready' || adapted.adapterResult.status === 'partial').toBe(true);
    if (adapted.adapterResult.status === 'ready' || adapted.adapterResult.status === 'partial') {
      expect(adapted.adapterResult.input.units).toHaveLength(25);
      expect(adapted.adapterResult.input.units.filter((unit) => (unit.rules?.length ?? 0) > 0))
        .toHaveLength(20);
    }
    const hasBudgetReason = adapted.ruleCoverage.some((r) => r.reasons.includes('request-budget'));
    expect(hasBudgetReason).toBe(true);
  });

  it('rejects model outcome citing an unknown evidence id and preserves IBM results when scheduler throws', async () => {
    expect(() =>
      validateAssessment(
        {
          targetId: 'proj:snap:src/App.tsx:2:1:button',
          ruleId: 'BUTTON-PURPOSE-CLARITY',
          status: 'potential_issue',
          explanation: 'Potential issue: unclear label.',
          evidenceRefs: ['unknown-evidence-id'],
          providerId: 'groq',
          modelId: 'openai/gpt-oss-120b',
        },
        {
          targetId: 'proj:snap:src/App.tsx:2:1:button',
          providerId: 'groq',
          modelId: 'openai/gpt-oss-120b',
          schemaVersion: 'schema-v1',
          allowedRuleIds: new Set(['BUTTON-PURPOSE-CLARITY']),
          allowedEvidenceRefIds: new Set(['proj:snap:src/App.tsx:2:1:button']),
        },
      ),
    ).toThrow(AssessmentValidationError);

    const stubScanner = async () => ({
      summary: { total: 1, violations: 1, potentialViolations: 0, recommendations: 0, potentialRecommendations: 0, manual: 0 },
      issues: [{ ruleId: 'WCAG20_Img_HasAlt', level: 'violation', message: 'Missing alt', path: '/html/body/img', snippet: '<img>' }],
    });
    const failingScheduler = async () => {
      throw new Error('Provider outage');
    };

    const result = await analyzeProject(
      [{ relativePath: 'public/index.html', content: Buffer.from('<html><body><img src="/x.png"></body></html>'), byteLength: 43 }],
      'fail-test',
      stubScanner,
      failingScheduler,
    );

    expect(result.ibm.scanCount).toBe(1);
    expect(result.ibm.summary.violations).toBe(1);
    expect(result.advisoryReport.status).toBe('failed');
  });
});
