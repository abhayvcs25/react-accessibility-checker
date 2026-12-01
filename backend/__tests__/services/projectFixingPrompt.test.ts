import { describe, expect, it } from 'vitest';
import type { AdvisoryReport } from '../../src/types/checker.js';
import type { ProjectIndex } from '../../src/types/reactProject.js';
import type { ProjectIbmReport } from '../../src/services/projectAnalyzer.js';
import type { ProjectRuleCoverageEntry } from '../../src/services/reactProjectAdapter.js';
import type { ProjectIntakeResponse } from '../../src/services/projectIntake.js';
import { buildProjectFixingPrompt } from '../../src/services/projectFixingPrompt.js';

describe('buildProjectFixingPrompt', () => {
  it('includes scoped IBM/model evidence, omissions, and not-assessed reasons without source dumps', () => {
    const manifest: ProjectIntakeResponse = {
      snapshotId: 'snapshot-123',
      projectLabel: 'sample',
      completeness: 'partial',
      files: [],
      counts: { selected: 3, accepted: 2, ignored: 0, rejected: 0, omitted: 1 },
      omissionReasons: ['accepted-file-cap'],
    };
    const index: ProjectIndex = {
      snapshotId: 'snapshot-123',
      completeness: 'partial',
      files: [
        {
          relativePath: 'src/Skipped.tsx',
          status: 'omitted',
          reason: 'file-cap',
        },
      ],
      parseErrors: [],
      imports: [],
      exports: [],
      componentReferences: [],
      targets: [],
      limitsHit: ['target-count-cap'],
      aliasConfig: 'unavailable',
      externalImportCount: 0,
      routeCandidates: [],
    };
    const ibm: ProjectIbmReport = {
      status: 'partial',
      scanCount: 1,
      pageRoots: 'resolved',
      skippedRoots: [],
      summary: {
        total: 1,
        violations: 1,
        potentialViolations: 0,
        recommendations: 0,
        potentialRecommendations: 0,
        manual: 0,
      },
      artifacts: [
        {
          id: 'src/App.tsx',
          file: 'src/App.tsx',
          inputKind: 'static-projection',
          shell: 'generated',
          rootKind: 'route-candidate',
          ibmStatus: 'scanned',
          summary: {
            total: 1,
            violations: 1,
            potentialViolations: 0,
            recommendations: 0,
            potentialRecommendations: 0,
            manual: 0,
          },
          issues: [
            {
              ruleId: 'IBM-IMG-ALT',
              level: 'violation',
              message: 'Image is missing alternative text.',
              path: '/html[1]/body[1]/img[1]',
              snippet: '<img> NOT_EVIDENCE_SENTINEL',
              inputKind: 'static-projection',
              sourceMapping: 'available',
              sourceLocation: {
                file: 'src/App.tsx',
                startLine: 2,
                startColumn: 3,
                endLine: 2,
                endColumn: 20,
              },
            },
          ],
          omissions: [],
        },
      ],
    };
    const ruleCoverage: ProjectRuleCoverageEntry[] = [
      {
        ruleId: 'ARIA-NAME-CLARITY',
        evidenceAvailability: 'not-available',
        scheduledUnitCount: 0,
        notAssessedCount: 1,
        reasons: ['Computed accessible name requires a browser.'],
      },
    ];
    const advisoryReport: AdvisoryReport = {
      status: 'completed',
      models: [],
      jobs: [],
      assessmentGroups: [
        {
          targetId: 'target-1',
          componentRef: 'target-1',
          sourceLocation: {
            file: 'src/App.tsx',
            startLine: 2,
            startColumn: 3,
            endLine: 2,
            endColumn: 20,
          },
          ruleId: 'BUTTON-PURPOSE-CLARITY',
          agreement: 'disagreement',
          issueCount: 1,
          validatedCount: 2,
          decisiveCount: 1,
          abstentionCount: 1,
          assessments: [
            {
              jobId: 'job-1',
              providerId: 'groq',
              modelId: 'openai/gpt-oss-120b',
              targetId: 'target-1',
              componentRef: 'target-1',
              ruleId: 'BUTTON-PURPOSE-CLARITY',
              status: 'potential_issue',
              explanation: 'The label does not explain the action.',
              evidence: [{ id: 'evidence-1', text: 'Do it' }],
              omittedEvidenceCount: 0,
            },
            {
              jobId: 'job-2',
              providerId: 'groq',
              modelId: 'openai/gpt-oss-20b',
              targetId: 'target-1',
              componentRef: 'target-1',
              ruleId: 'BUTTON-PURPOSE-CLARITY',
              status: 'insufficient_context',
              explanation: 'The action is not established by static evidence.',
              evidence: [],
              omittedEvidenceCount: 0,
            },
          ],
          equivalentFindings: [],
          relatedIbmIssueIds: [],
          omittedIbmIssueCount: 0,
        },
      ],
      findings: [],
      fixingPrompt: null,
      omittedJobCount: 0,
      omittedPromptFindingCount: 0,
    };

    const prompt = buildProjectFixingPrompt({
      manifest,
      index,
      ibm,
      ruleCoverage,
      advisoryReport,
    });

    expect(prompt).not.toBeNull();
    expect(prompt).toContain('Advisory output from a static scan; this is not a WCAG conformance statement.');
    expect(prompt).toContain('Snapshot: snapshot-123');
    expect(prompt).toContain('Static projection. This is not a browser-rendered page.');
    expect(prompt).toContain('src/App.tsx:2');
    expect(prompt).toContain('potential_issue');
    expect(prompt).toContain('insufficient_context');
    expect(prompt).toContain('Computed accessible name requires a browser.');
    expect(prompt).toContain('src/Skipped.tsx');
    expect(prompt).toContain('Do not apply changes blindly.');
    expect(prompt).toContain('Model advice is separate from IBM findings');
    expect(prompt).not.toContain('NOT_EVIDENCE_SENTINEL');
  });
});
