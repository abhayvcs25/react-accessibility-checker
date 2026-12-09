import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  type AdvisoryAssessment,
  type AdvisoryFindingGroup,
  type AdvisoryJobReport,
  type AdvisoryReport,
} from '../types'
import { AdvisoryReport as AdvisoryReportView } from './AdvisoryReport'

function makeAssessment(
  overrides: Partial<AdvisoryAssessment> = {},
): AdvisoryAssessment {
  return {
    jobId: 'job-potential',
    providerId: 'groq',
    modelId: 'openai/gpt-oss-120b',
    targetId: 'target-potential',
    componentRef: 'target-potential',
    ruleId: 'CONTENT-INSTRUCTION-AMBIGUITY',
    status: 'potential_issue',
    explanation: 'Unable to determine if “Danger Zone” is an ambiguous instruction.',
    evidence: [],
    omittedEvidenceCount: 0,
    ...overrides,
  }
}

function makeFinding(
  overrides: Partial<AdvisoryFindingGroup> & Pick<AdvisoryFindingGroup, 'targetId' | 'ruleId'>,
): AdvisoryFindingGroup {
  const { targetId, ruleId, ...otherOverrides } = overrides
  const assessment = overrides.assessments?.[0] ?? makeAssessment({
    targetId,
    ruleId,
  })
  return {
    targetId,
    componentRef: targetId,
    ruleId,
    agreement: 'unanimous_issue',
    issueCount: 1,
    validatedCount: 1,
    decisiveCount: 1,
    abstentionCount: 0,
    assessments: [assessment],
    equivalentFindings: [],
    relatedIbmIssueIds: [],
    omittedIbmIssueCount: 0,
    ...otherOverrides,
  }
}

function makeJob(overrides: Partial<AdvisoryJobReport> = {}): AdvisoryJobReport {
  return {
    jobId: 'job-withheld',
    providerId: 'groq',
    modelId: 'model-2',
    targetId: 'target-withheld',
    componentRef: 'target-withheld',
    ruleId: 'BUTTON-ACTION-CONSISTENCY',
    status: 'permanent_failed',
    validationStatus: 'not_run',
    errorClass: 'technical_failure',
    providerRequestId: null,
    inputTokens: null,
    outputTokens: null,
    tokenUsageSource: 'unknown',
    ...overrides,
  }
}

function makeReport(): AdvisoryReport {
  const excerpt = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join('\n')
  const potential = makeFinding({
    targetId: 'target-potential',
    ruleId: 'CONTENT-INSTRUCTION-AMBIGUITY',
    sourceExcerpt: excerpt,
    sourceLanguage: 'tsx',
    sourceLocation: {
      file: 'analytics-dashboard/src/App.tsx',
      startLine: 26,
      startColumn: 4,
      endLine: 36,
      endColumn: 8,
    },
    assessments: [makeAssessment()],
  })
  const manual = makeFinding({
    targetId: 'target-manual',
    ruleId: 'ARIA-NAME-CONFLICT',
    agreement: 'insufficient_context',
    issueCount: 0,
    abstentionCount: 1,
    assessments: [
      makeAssessment({
        jobId: 'job-manual',
        targetId: 'target-manual',
        ruleId: 'ARIA-NAME-CONFLICT',
        status: 'insufficient_context',
        explanation: 'The available context does not show the rendered name.',
      }),
    ],
  })
  const passed = makeFinding({
    targetId: 'target-passed',
    ruleId: 'HEADING-CLARITY',
    agreement: 'unanimous_no_issue',
    issueCount: 0,
    assessments: [
      makeAssessment({
        jobId: 'job-passed',
        targetId: 'target-passed',
        ruleId: 'HEADING-CLARITY',
        status: 'no_issue_detected',
        explanation: 'No issue was detected.',
      }),
    ],
  })

  return {
    status: 'partial',
    models: [],
    jobs: [makeJob()],
    assessmentGroups: [manual, passed, potential],
    findings: [potential],
    fixingPrompt: null,
    omittedJobCount: 0,
    omittedPromptFindingCount: 0,
  }
}

describe('AdvisoryReport', () => {
  it('summarizes exact action buckets and keeps excerpts and diagnostics compact', () => {
    const { container } = render(
      <AdvisoryReportView advisoryReport={makeReport()} showFixingPrompt={false} />,
    )

    expect(screen.getByRole('heading', { name: 'AI Contextual Review Summary' })).toBeInTheDocument()
    expect(screen.getByText('Potential Issues').parentElement).toHaveTextContent('1')
    expect(screen.getAllByText('Needs Manual Check').length).toBeGreaterThan(0)
    expect(screen.getByText('Passed Checks').parentElement).toHaveTextContent('1')
    expect(container.querySelector('.advisory-summary-grid')?.children[1]).toHaveTextContent('2')
    expect(screen.getByText('Partial review. Unvalidated work is excluded from Passed Checks.')).toBeInTheDocument()

    const priorityGroups = container.querySelectorAll('details.advisory-priority-group')
    expect(priorityGroups[0]).toHaveAttribute('open')
    expect(priorityGroups[1]).not.toHaveAttribute('open')
    expect(priorityGroups[2]).not.toHaveAttribute('open')

    const firstExcerpt = container.querySelector('.advisory-source-excerpt > pre code')
    expect(firstExcerpt).toHaveTextContent('line 1')
    expect(firstExcerpt).toHaveTextContent('line 8')
    expect(firstExcerpt).not.toHaveTextContent('line 9')
    expect(screen.getByText('Show full excerpt')).toBeInTheDocument()
    expect(screen.getByText('Unable to determine if “Danger Zone” is an ambiguous instruction.')).toBeInTheDocument()
    expect(screen.queryByText(/Exact matching validated assessments/)).not.toBeInTheDocument()
    expect(screen.getByText('Models and raw diagnostics (0 models · 1 jobs)').closest('details')).not.toHaveAttribute('open')
  })
})
