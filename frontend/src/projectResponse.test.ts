import { describe, expect, it } from 'vitest'
import { isProjectAnalyzeResponse, parseProjectAnalyzeResponse } from './projectResponse'

function validPayload(): Record<string, unknown> {
  const ruleIds = [
    'IMG-ALT-RELEVANCE',
    'IMG-ALT-CLARITY',
    'IMG-ALT-REDUNDANCY',
    'BUTTON-PURPOSE-CLARITY',
    'BUTTON-NAME-AMBIGUITY',
    'BUTTON-ACTION-CONSISTENCY',
    'LINK-PURPOSE-CLARITY',
    'LINK-GENERIC-TEXT',
    'LINK-SIMILAR-CHOICES',
    'FORM-LABEL-RELEVANCE',
    'FORM-LABEL-AMBIGUITY',
    'FORM-PLACEHOLDER-ONLY',
    'ARIA-NAME-CLARITY',
    'ARIA-NAMING-CONSISTENCY',
    'ARIA-NAME-CONFLICT',
    'HEADING-CLARITY',
    'HEADING-CONTENT-RELEVANCE',
    'CONTENT-INSTRUCTION-AMBIGUITY',
    'CONTENT-ERROR-CLARITY',
    'CONTENT-TERM-CONSISTENCY',
  ]
  const summary = {
    total: 0,
    violations: 0,
    potentialViolations: 0,
    recommendations: 0,
    potentialRecommendations: 0,
    manual: 0,
  }
  return {
    manifest: {
      snapshotId: 'snapshot-1',
      projectLabel: 'sample',
      completeness: 'complete',
      files: [{ relativePath: 'src/App.tsx', status: 'accepted', byteLength: 100, reason: null }],
      counts: { selected: 1, accepted: 1, ignored: 0, rejected: 0, omitted: 0 },
      omissionReasons: [],
    },
    index: {
      snapshotId: 'snapshot-1',
      completeness: 'complete',
      files: [{ relativePath: 'src/App.tsx', status: 'parsed', reason: null }],
      parseErrors: [],
      imports: [],
      exports: [],
      componentReferences: [],
      targets: [],
      limitsHit: [],
      aliasConfig: 'available',
      externalImportCount: 0,
      routeCandidates: [],
    },
    ibm: {
      status: 'complete',
      scanCount: 1,
      pageRoots: 'resolved',
      skippedRoots: [],
      summary,
      artifacts: [{
        id: 'src/App.tsx',
        file: 'src/App.tsx',
        inputKind: 'static-projection',
        shell: 'generated',
        rootKind: 'route-candidate',
        ibmStatus: 'scanned',
        summary,
        issues: [],
        omissions: [],
      }],
    },
    ruleCoverage: ruleIds.map((ruleId) => ({
      ruleId,
      evidenceAvailability: 'static-extractable',
      scheduledUnitCount: ruleId === 'BUTTON-PURPOSE-CLARITY' ? 1 : 0,
      notAssessedCount: 0,
      reasons: [],
    })),
    candidateGroups: [],
    budget: { maxUnits: 20, scheduledCount: 1, notAssessedCount: 0 },
    advisoryReport: {
      status: 'not_run',
      models: [],
      jobs: [],
      assessmentGroups: [],
      findings: [],
      fixingPrompt: null,
      omittedJobCount: 0,
      omittedPromptFindingCount: 0,
    },
  }
}

describe('project analysis response parsing', () => {
  it('accepts a complete project response', () => {
    const result = parseProjectAnalyzeResponse(validPayload())

    expect(result.complete).toBe(true)
    expect(result.errors).toEqual([])
    expect(isProjectAnalyzeResponse(validPayload())).toBe(true)
  })

  it('preserves a valid IBM section when a model finding has an unknown status', () => {
    const payload = validPayload()
    const invalidAssessmentGroup = {
      targetId: 'target-1',
      componentRef: 'target-1',
      ruleId: 'BUTTON-PURPOSE-CLARITY',
      agreement: 'issue_detected',
      issueCount: 1,
      validatedCount: 1,
      decisiveCount: 1,
      abstentionCount: 0,
      assessments: [{
        jobId: 'job-1',
        providerId: 'groq',
        modelId: 'openai/gpt-oss-120b',
        targetId: 'target-1',
        componentRef: 'target-1',
        ruleId: 'BUTTON-PURPOSE-CLARITY',
        status: 'unexpected_status',
        explanation: 'Invalid status.',
        evidence: [],
        omittedEvidenceCount: 0,
      }],
      equivalentFindings: [],
      relatedIbmIssueIds: [],
      omittedIbmIssueCount: 0,
    }
    payload.advisoryReport = {
      status: 'completed',
      models: [],
      jobs: [],
      assessmentGroups: [invalidAssessmentGroup],
      findings: [invalidAssessmentGroup],
      fixingPrompt: null,
      omittedJobCount: 0,
      omittedPromptFindingCount: 0,
    }

    const result = parseProjectAnalyzeResponse(payload)

    expect(result.complete).toBe(false)
    expect(result.parts.ibm).toBeDefined()
    expect(result.parts.advisoryReport).toBeUndefined()
    expect(result.errors).toContain('Advisory report is missing or invalid.')
  })
})
