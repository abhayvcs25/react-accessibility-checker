import { useState } from 'react'
import { type AdvisoryFindingGroup, type AdvisoryJobReport, type AdvisoryReport } from '../types'

interface AdvisoryReportProps {
  advisoryReport: AdvisoryReport
  showFixingPrompt?: boolean
}

type FindingBucket = 'potential_issue' | 'insufficient_context' | 'no_issue_detected'

function getFindingBucket(finding: AdvisoryFindingGroup): FindingBucket | null {
  const statuses = finding.assessments.map((assessment) => assessment.status)
  if (statuses.includes('potential_issue')) return 'potential_issue'
  if (statuses.includes('insufficient_context') || finding.agreement === 'insufficient_context') {
    return 'insufficient_context'
  }
  if (statuses.length > 0 && statuses.every((status) => status === 'no_issue_detected')) {
    return 'no_issue_detected'
  }
  return null
}

function getFindingKey(targetId: string, ruleId: string): string {
  return `${targetId}\u0000${ruleId}`
}

function getFindingPath(finding: AdvisoryFindingGroup): string {
  return finding.sourceLocation?.file ?? finding.componentRef
}

function getFindingLocation(finding: AdvisoryFindingGroup): string {
  if (finding.sourceLocation) {
    return `${finding.sourceLocation.file}:${finding.sourceLocation.startLine}:${finding.sourceLocation.startColumn}`
  }
  return finding.domPath ?? finding.componentRef
}

function sortPotentialFindings(left: AdvisoryFindingGroup, right: AdvisoryFindingGroup): number {
  const issueCountDifference = right.issueCount - left.issueCount
  if (issueCountDifference !== 0) return issueCountDifference
  const pathDifference = getFindingPath(left).localeCompare(getFindingPath(right))
  if (pathDifference !== 0) return pathDifference
  const lineDifference =
    (left.sourceLocation?.startLine ?? 0) - (right.sourceLocation?.startLine ?? 0)
  return lineDifference || left.ruleId.localeCompare(right.ruleId)
}

function getReason(finding: AdvisoryFindingGroup, bucket: FindingBucket): string {
  const matchingAssessment = finding.assessments.find(
    (assessment) => assessment.status === bucket,
  )
  if (matchingAssessment) return matchingAssessment.explanation
  if (bucket === 'insufficient_context') return 'This rule needs a manual check.'
  if (bucket === 'no_issue_detected') return 'No issue was detected in the supplied evidence.'
  return 'The assessment identified a potential issue.'
}

function getModelEvidenceLabel(finding: AdvisoryFindingGroup): string {
  const modelNames = [...new Set(
    finding.assessments.map((assessment) => `${assessment.providerId}/${assessment.modelId}`),
  )]
  const evidenceIds = [...new Set(
    finding.assessments.flatMap((assessment) => assessment.evidence.map((evidence) => evidence.id)),
  )]
  const modelLabel = modelNames.length === 1 ? modelNames[0] : `${modelNames.length} models`
  const evidenceLabel = evidenceIds.length === 0
    ? 'none'
    : evidenceIds.length === 1
      ? evidenceIds[0]
      : `${evidenceIds.length} references`
  return `Model: ${modelLabel || 'unavailable'} · Evidence: ${evidenceLabel}`
}

function getJobLocation(job: AdvisoryJobReport): string {
  if (job.sourceLocation) {
    return `${job.sourceLocation.file}:${job.sourceLocation.startLine}:${job.sourceLocation.startColumn}`
  }
  return job.domPath ?? job.componentRef
}

function getJobReason(job: AdvisoryJobReport): string {
  const details = [
    job.status.replaceAll('_', ' '),
    `validation ${job.validationStatus}`,
    job.errorClass?.replaceAll('_', ' '),
  ].filter(Boolean)
  return `No validated result: ${details.join(' · ')}.`
}

function Excerpt({ code, label }: { code: string; label: string }) {
  const lines = code.split(/\r\n|\n|\r/)
  const preview = lines.slice(0, 8).join('\n')
  const hasMoreLines = lines.length > 8

  return (
    <div className="advisory-source-excerpt">
      <span className="advisory-source-label">{label}</span>
      <pre><code>{preview}</code></pre>
      {hasMoreLines && (
        <details>
          <summary>Show full excerpt</summary>
          <pre><code>{code}</code></pre>
        </details>
      )}
    </div>
  )
}

function FindingCard({
  finding,
  bucket,
}: {
  finding: AdvisoryFindingGroup
  bucket: FindingBucket
}) {
  const disagreement =
    finding.agreement === 'disagreement' ||
    new Set(finding.assessments.map((assessment) => assessment.status)).size > 1
  const statusLabel = bucket === 'potential_issue'
    ? 'Potential Issue'
    : bucket === 'insufficient_context'
      ? 'Needs Manual Check'
      : 'Passed'
  const code = finding.sourceExcerpt ?? finding.htmlSnippet

  return (
    <li className="advisory-priority-item">
      <div className="advisory-card-heading">
        <span className="advisory-tag" data-status={bucket}>{statusLabel}</span>
        <code className="finding-rule">{finding.ruleId}</code>
        <code className="advisory-finding-location">{getFindingLocation(finding)}</code>
      </div>
      <p className="advisory-finding-reason">{getReason(finding, bucket)}</p>
      <p className="advisory-finding-models">{getModelEvidenceLabel(finding)}</p>
      {code && (
        <Excerpt
          code={code}
          label={finding.sourceLanguage?.toUpperCase() ?? (finding.htmlSnippet ? 'HTML' : 'Source')}
        />
      )}
      {disagreement && (
        <details className="advisory-model-details">
          <summary>Model details</summary>
          <ul>
            {finding.assessments.map((assessment) => (
              <li key={assessment.jobId}>
                <strong>{assessment.providerId}/{assessment.modelId}</strong>
                {' · '}{assessment.status.replaceAll('_', ' ')}: {assessment.explanation}
                <span>
                  {' · Evidence: '}
                  {assessment.evidence.length > 0
                    ? assessment.evidence.map((evidence) => evidence.id).join(', ')
                    : 'none'}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

function WithheldJobCard({ job }: { job: AdvisoryJobReport }) {
  return (
    <li className="advisory-priority-item">
      <div className="advisory-card-heading">
        <span className="advisory-tag" data-status="insufficient_context">Needs Manual Check</span>
        <code className="finding-rule">{job.ruleId}</code>
        <code className="advisory-finding-location">{getJobLocation(job)}</code>
      </div>
      <p className="advisory-finding-reason">{getJobReason(job)}</p>
      <p className="advisory-finding-models">
        Model: {job.providerId}/{job.modelId} · Evidence: unavailable
      </p>
    </li>
  )
}

function getReportStateNote(status: AdvisoryReport['status']): string {
  switch (status) {
    case 'partial':
      return 'Partial review. Unvalidated work is excluded from Passed Checks.'
    case 'queued':
    case 'in_progress':
      return 'Only validated results appear in these counts; pending work is not counted as passed.'
    case 'failed':
      return 'Review did not complete. Unvalidated work is not counted as passed.'
    case 'not_run':
      return 'No AI results are available; empty buckets do not mean checks passed.'
    case 'completed':
      return 'Advisory results are separate from IBM findings and do not establish conformance.'
  }
}

function copyToClipboard(text: string): Promise<void> {
  return navigator.clipboard.writeText(text)
}

function getEmptyPromptMessage(report: AdvisoryReport): string {
  if (report.findings.length === 0 && report.assessmentGroups.length > 0) {
    return 'No fixing prompt was generated because no potential issue was reported.'
  }
  if (report.status === 'failed') {
    return 'No fixing prompt is available because the review did not return validated actionable results.'
  }
  if (report.status === 'queued' || report.status === 'in_progress') {
    return 'A fixing prompt will be available when validated actionable results are returned.'
  }
  return 'No validated actionable advisory findings are available for a fixing prompt.'
}

export function AdvisoryReport({
  advisoryReport,
  showFixingPrompt = true,
}: AdvisoryReportProps) {
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null)

  const buckets = advisoryReport.assessmentGroups.reduce(
    (grouped, finding) => {
      const bucket = getFindingBucket(finding)
      if (bucket) grouped[bucket].push(finding)
      return grouped
    },
    {
      potential_issue: [] as AdvisoryFindingGroup[],
      insufficient_context: [] as AdvisoryFindingGroup[],
      no_issue_detected: [] as AdvisoryFindingGroup[],
    },
  )
  buckets.potential_issue.sort(sortPotentialFindings)

  const assessedKeys = new Set(
    advisoryReport.assessmentGroups.map((finding) =>
      getFindingKey(finding.targetId, finding.ruleId),
    ),
  )
  const withheldJobsByKey = new Map<string, AdvisoryJobReport>()
  for (const job of advisoryReport.jobs) {
    if (job.status === 'succeeded' && job.validationStatus === 'valid') continue
    const key = getFindingKey(job.targetId, job.ruleId)
    if (!assessedKeys.has(key) && !withheldJobsByKey.has(key)) {
      withheldJobsByKey.set(key, job)
    }
  }
  const withheldJobs = [...withheldJobsByKey.values()]
  const needsManualCount = buckets.insufficient_context.length + withheldJobs.length
  const completedOrFailedModels = advisoryReport.models.filter(
    (model) => model.status === 'completed' || model.status === 'failed',
  )
  const totalPriorityItems =
    buckets.potential_issue.length +
    buckets.insufficient_context.length +
    buckets.no_issue_detected.length +
    withheldJobs.length

  const handleCopyPrompt = async () => {
    if (!advisoryReport.fixingPrompt) return
    try {
      await copyToClipboard(advisoryReport.fixingPrompt)
      setCopyFeedback('Prompt copied to clipboard')
      window.setTimeout(() => setCopyFeedback(null), 3000)
    } catch {
      setCopyFeedback('Failed to copy prompt')
      window.setTimeout(() => setCopyFeedback(null), 3000)
    }
  }

  return (
    <section className="advisory-report" aria-labelledby="advisory-report-title">
      <h3 id="advisory-report-title" className="advisory-summary-title">
        AI Contextual Review Summary
      </h3>
      <dl className="advisory-summary-grid">
        <div>
          <dt>Potential Issues</dt>
          <dd>{buckets.potential_issue.length}</dd>
        </div>
        <div>
          <dt>Needs Manual Check</dt>
          <dd>{needsManualCount}</dd>
        </div>
        <div>
          <dt>Passed Checks</dt>
          <dd>{buckets.no_issue_detected.length}</dd>
        </div>
      </dl>
      <p className="advisory-report-note">{getReportStateNote(advisoryReport.status)}</p>

      {(advisoryReport.models.length > 0 || advisoryReport.jobs.length > 0) && (
        <details className="advisory-job-details">
          <summary>
            Models and raw diagnostics ({advisoryReport.models.length} models ·{' '}
            {advisoryReport.jobs.length} jobs)
          </summary>
          {completedOrFailedModels.length > 0 && (
            <div className="model-dropdown-wrapper">
              <label htmlFor="model-select" className="visually-hidden">
                Select a completed or failed model
              </label>
              <select
                id="model-select"
                className="model-dropdown"
                aria-label="Completed and failed models"
                defaultValue=""
              >
                <option value="" disabled>
                  Select model ({completedOrFailedModels.length})
                </option>
                {completedOrFailedModels.map((model) => (
                  <option
                    key={`${model.providerId}-${model.modelId}`}
                    value={`${model.providerId}/${model.modelId}`}
                  >
                    {model.modelId} ({model.providerId})
                  </option>
                ))}
              </select>
            </div>
          )}
          {advisoryReport.models.length > 0 && (
            <ul className="advisory-diagnostic-list">
              {advisoryReport.models.map((model) => (
                <li key={`${model.providerId}-${model.modelId}`}>
                  <strong>{model.providerId}/{model.modelId}</strong>
                  {' · '}{model.status.replaceAll('_', ' ')}
                  {model.reason ? ` · ${model.reason}` : ''}
                </li>
              ))}
            </ul>
          )}
          {advisoryReport.jobs.length > 0 && (
            <ul className="advisory-job-list">
              {advisoryReport.jobs.map((job) => (
                <li key={job.jobId}>
                  <code>{job.ruleId}</code> · {job.providerId}/{job.modelId} ·{' '}
                  {job.status.replaceAll('_', ' ')} / {job.validationStatus}
                  {job.errorClass ? ` · ${job.errorClass}` : ''}
                  {job.providerRequestId ? ` · request ${job.providerRequestId}` : ''}
                  {`; tokens in ${job.inputTokens ?? 'unknown'}, out ${job.outputTokens ?? 'unknown'} (${job.tokenUsageSource})`}
                  {job.attemptCount !== undefined ? ` · ${job.attemptCount} attempt(s)` : ''}
                </li>
              ))}
            </ul>
          )}
          {advisoryReport.omittedJobCount > 0 && (
            <p>{advisoryReport.omittedJobCount} additional jobs are omitted from this report.</p>
          )}
        </details>
      )}

      <div className="advisory-priority-groups">
        <details className="advisory-priority-group" open>
          <summary>
            <span>Confirmed &amp; Potential Violations</span>
            <span className="advisory-priority-label">Fix First</span>
            <span className="advisory-priority-count">{buckets.potential_issue.length}</span>
          </summary>
          {buckets.potential_issue.length > 0 ? (
            <ol className="advisory-priority-list">
              {buckets.potential_issue.map((finding) => (
                <FindingCard
                  key={`${finding.targetId}-${finding.ruleId}`}
                  finding={finding}
                  bucket="potential_issue"
                />
              ))}
            </ol>
          ) : (
            <p className="advisory-empty-bucket">No potential issue groups were reported.</p>
          )}
        </details>

        <details className="advisory-priority-group">
          <summary>
            <span>Needs Manual Check</span>
            <span className="advisory-priority-label">Review Required</span>
            <span className="advisory-priority-count">{needsManualCount}</span>
          </summary>
          {needsManualCount > 0 ? (
            <ol className="advisory-priority-list">
              {buckets.insufficient_context.map((finding) => (
                <FindingCard
                  key={`${finding.targetId}-${finding.ruleId}`}
                  finding={finding}
                  bucket="insufficient_context"
                />
              ))}
              {withheldJobs.map((job) => (
                <WithheldJobCard key={job.jobId} job={job} />
              ))}
            </ol>
          ) : (
            <p className="advisory-empty-bucket">No manual-check or withheld results were reported.</p>
          )}
        </details>

        <details className="advisory-priority-group">
          <summary>
            <span>Passed / No Issues Detected</span>
            <span className="advisory-priority-label">Lowest Priority</span>
            <span className="advisory-priority-count">{buckets.no_issue_detected.length}</span>
          </summary>
          {buckets.no_issue_detected.length > 0 ? (
            <ol className="advisory-priority-list">
              {buckets.no_issue_detected.map((finding) => (
                <FindingCard
                  key={`${finding.targetId}-${finding.ruleId}`}
                  finding={finding}
                  bucket="no_issue_detected"
                />
              ))}
            </ol>
          ) : (
            <p className="advisory-empty-bucket">No validated no-issue checks were returned.</p>
          )}
        </details>
      </div>
      {advisoryReport.omittedJobCount > 0 && (
        <p className="advisory-report-note">
          {advisoryReport.omittedJobCount} omitted job(s) are not included in the bucket counts.
        </p>
      )}
      {totalPriorityItems === 0 && advisoryReport.assessmentGroups.length === 0 && (
        <p className="empty-findings">No validated assessment groups or withheld job results were returned.</p>
      )}

      {showFixingPrompt && (
        <section className="fixing-prompt" aria-labelledby="fixing-prompt-title">
          <div className="fixing-prompt-heading">
            <h4 id="fixing-prompt-title">Consolidated fixing prompt</h4>
            {advisoryReport.fixingPrompt && (
              <button className="button button-secondary" type="button" onClick={handleCopyPrompt}>
                Copy prompt
              </button>
            )}
          </div>
          <p>
            This prompt is read-only here. Your external coding assistant decides whether to make
            edits; this application never changes project files.
          </p>
          {advisoryReport.fixingPrompt ? (
            <pre className="fixing-prompt-content">{advisoryReport.fixingPrompt}</pre>
          ) : (
            <p className="empty-findings">{getEmptyPromptMessage(advisoryReport)}</p>
          )}
          {advisoryReport.omittedPromptFindingCount > 0 && (
            <p>
              {advisoryReport.omittedPromptFindingCount} additional findings are omitted from the
              bounded prompt.
            </p>
          )}
          {copyFeedback && (
            <p className="copy-prompt-feedback" role="status">
              {copyFeedback}
            </p>
          )}
        </section>
      )}
    </section>
  )
}
