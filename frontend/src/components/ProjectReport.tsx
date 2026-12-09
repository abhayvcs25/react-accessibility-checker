import { useEffect, useState, type Ref } from 'react'
import {
  type AdvisoryReport,
  type ProjectAnalyzeResponseParts,
  type ProjectIbmArtifact,
  type ProjectIbmIssue,
  type ProjectIbmReport,
  type ProjectIntakeResponse,
} from '../types'
import { AdvisoryReport as AdvisoryReportView } from './AdvisoryReport'

interface ProjectReportProps {
  parts: ProjectAnalyzeResponseParts
  fallbackManifest: ProjectIntakeResponse | null
  isBusy: boolean
  hasValidationError: boolean
  headingRef: Ref<HTMLHeadingElement>
  analysisId: string | null
  aiRunRequested: boolean
  eligibleTargetCount: number
  onGenerateAiReport: () => void
  fixPrompt: {
    prompt: string
    source: 'ai' | 'deterministic'
    fallbackReason?: string
  } | null
  fixPromptError: string | null
  isFixPromptLoading: boolean
  onGetFixPrompt: () => void
}

type ProjectFileRow = {
  path: string
  statuses: string[]
  reasons: string[]
}

function formatStatus(status: string): string {
  return status.replaceAll('_', ' ').replaceAll('-', ' ')
}

const IBM_SUMMARY_ITEMS: {
  label: string
  key: keyof ProjectIbmReport['summary']
}[] = [
  { label: 'Confirmed violations', key: 'violations' },
  { label: 'Potential violations', key: 'potentialViolations' },
  { label: 'Recommendations', key: 'recommendations' },
  { label: 'Potential recommendations', key: 'potentialRecommendations' },
  { label: 'Manual review', key: 'manual' },
]

type LocatedIbmIssue = {
  artifact: ProjectIbmArtifact
  issue: ProjectIbmIssue
}

function getIbmImpactPriority(level: string): number {
  const priority: Record<string, number> = {
    violation: 0,
    potentialviolation: 1,
    recommendation: 2,
    potentialrecommendation: 3,
    manual: 4,
  }
  return priority[level.toLowerCase().replaceAll('_', '')] ?? 5
}

function collectIbmIssues(artifacts: ProjectIbmArtifact[]): LocatedIbmIssue[] {
  return artifacts
    .flatMap((artifact) => artifact.issues.map((issue) => ({ artifact, issue })))
    .sort((left, right) => {
      const impactDifference =
        getIbmImpactPriority(left.issue.level) - getIbmImpactPriority(right.issue.level)
      if (impactDifference !== 0) return impactDifference
      const pathDifference =
        (left.issue.sourceLocation?.file ?? left.artifact.file).localeCompare(
          right.issue.sourceLocation?.file ?? right.artifact.file,
        )
      if (pathDifference !== 0) return pathDifference
      return left.issue.ruleId.localeCompare(right.issue.ruleId)
    })
}

function isConfirmedIbmViolation(issue: ProjectIbmIssue): boolean {
  return issue.level.toLowerCase() === 'violation'
}

function getIbmIssueLocation(artifact: ProjectIbmArtifact, issue: ProjectIbmIssue): string {
  if (issue.sourceLocation) {
    return `${issue.sourceLocation.file}:${issue.sourceLocation.startLine}:${issue.sourceLocation.startColumn}`
  }
  return artifact.file
}

function buildProjectFileRows(
  manifest: ProjectIntakeResponse | undefined,
  fallbackManifest: ProjectIntakeResponse | null,
  index: ProjectAnalyzeResponseParts['index'],
): ProjectFileRow[] {
  const rows = new Map<string, ProjectFileRow>()
  const intakeFiles = [...(fallbackManifest?.files ?? []), ...(manifest?.files ?? [])]
  const reportedPaths = new Set([
    ...(manifest?.files.map((file) => file.relativePath) ?? []),
    ...(index?.files.map((file) => file.relativePath) ?? []),
  ])

  for (const file of intakeFiles) {
    const wasOmittedFromBackend =
      manifest !== undefined &&
      fallbackManifest?.files.some(
        (candidate) =>
          candidate.relativePath === file.relativePath &&
          candidate.status === 'accepted',
      ) === true &&
      !reportedPaths.has(file.relativePath)
    rows.set(file.relativePath, {
      path: file.relativePath,
      statuses: [wasOmittedFromBackend ? 'omitted' : file.status],
      reasons: wasOmittedFromBackend
        ? ['Not present in the backend intake or index response']
        : file.reason ? [file.reason] : [],
    })
  }

  for (const file of index?.files ?? []) {
    const row = rows.get(file.relativePath) ?? {
      path: file.relativePath,
      statuses: [],
      reasons: [],
    }
    const status = file.status === 'ignored-non-script' ? 'ignored' : file.status
    if (!row.statuses.includes(status)) row.statuses.push(status)
    if (file.reason && !row.reasons.includes(file.reason)) row.reasons.push(file.reason)
    rows.set(file.relativePath, row)
  }

  return [...rows.values()].sort((left, right) => left.path.localeCompare(right.path))
}

function copyText(text: string): Promise<void> {
  return navigator.clipboard.writeText(text)
}

function ProjectFixingPrompt({
  fixPrompt,
  error,
  isBusy,
  isLoading,
  onGetFixPrompt,
}: {
  fixPrompt: ProjectReportProps['fixPrompt']
  error: string | null
  isBusy: boolean
  isLoading: boolean
  onGetFixPrompt: () => void
}) {
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null)

  async function handleCopy() {
    if (!fixPrompt) return
    try {
      await copyText(fixPrompt.prompt)
      setCopyFeedback('Prompt copied to clipboard')
    } catch {
      setCopyFeedback('Failed to copy prompt')
    }
    window.setTimeout(() => setCopyFeedback(null), 3000)
  }

  return (
    <section className="fixing-prompt" aria-labelledby="project-fixing-prompt-title">
      <div className="fixing-prompt-heading">
        <h3 id="project-fixing-prompt-title">Accessibility fix prompt</h3>
        <div className="fixing-prompt-actions">
          {fixPrompt && (
            <button className="button button-secondary" type="button" onClick={handleCopy}>
              Copy Prompt
            </button>
          )}
          <button
            className="button button-primary"
            type="button"
            onClick={onGetFixPrompt}
            disabled={isBusy || isLoading}
          >
            {isLoading ? 'Generating prompt…' : fixPrompt ? 'Regenerate Fix Prompt' : 'Get Fix Prompt'}
          </button>
        </div>
      </div>
      <p>This prompt is generated on request and is read-only. This application does not modify project files.</p>
      {fixPrompt && (
        <>
          <p>Generated with {fixPrompt.source === 'ai' ? 'an eligible AI model' : 'the deterministic fallback'}.</p>
          {fixPrompt.fallbackReason && <p>{fixPrompt.fallbackReason}</p>}
          <pre className="fixing-prompt-content">{fixPrompt.prompt}</pre>
        </>
      )}
      {error && <p className="error-message" role="alert">{error}</p>}
      {copyFeedback && <p className="copy-prompt-feedback" role="status">{copyFeedback}</p>}
    </section>
  )
}

function ExistingProjectFixingPrompt({ report }: { report: AdvisoryReport }) {
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null)

  async function handleCopy() {
    if (!report.fixingPrompt) return
    try {
      await copyText(report.fixingPrompt)
      setCopyFeedback('Prompt copied to clipboard')
    } catch {
      setCopyFeedback('Failed to copy prompt')
    }
    window.setTimeout(() => setCopyFeedback(null), 3000)
  }

  return (
    <section className="fixing-prompt" aria-labelledby="project-fixing-prompt-title">
      <div className="fixing-prompt-heading">
        <h3 id="project-fixing-prompt-title">Project fixing prompt</h3>
        {report.fixingPrompt && (
          <button className="button button-secondary" type="button" onClick={handleCopy}>
            Copy prompt
          </button>
        )}
      </div>
      <p>This prompt is advisory and read-only. This application does not modify project files.</p>
      {report.fixingPrompt ? (
        <pre className="fixing-prompt-content">{report.fixingPrompt}</pre>
      ) : (
        <p className="empty-findings">The backend did not provide a fixing prompt.</p>
      )}
      {report.omittedPromptFindingCount > 0 && (
        <p>{report.omittedPromptFindingCount} additional findings were omitted from the bounded prompt.</p>
      )}
      {copyFeedback && <p className="copy-prompt-feedback" role="status">{copyFeedback}</p>}
    </section>
  )
}

export function ProjectReport({
  parts,
  fallbackManifest,
  isBusy,
  hasValidationError,
  headingRef,
  analysisId,
  aiRunRequested,
  eligibleTargetCount,
  onGenerateAiReport,
  fixPrompt,
  fixPromptError,
  isFixPromptLoading,
  onGetFixPrompt,
}: ProjectReportProps) {
  const { manifest, index, ibm, ruleCoverage, candidateGroups, budget, advisoryReport } = parts
  const effectiveManifest = fallbackManifest ?? manifest
  const isPartial =
    hasValidationError ||
    !manifest ||
    !index ||
    !ibm ||
    !advisoryReport ||
    effectiveManifest?.completeness === 'partial' ||
    index?.completeness === 'partial' ||
    ibm?.status === 'partial'
  const fileRows = buildProjectFileRows(manifest, fallbackManifest, index)
  const omissions = [
    ...(effectiveManifest?.omissionReasons ?? []),
    ...(index?.limitsHit ?? []),
    ...(index?.parseErrors.map((error) =>
      `${error.file}${error.line ? `:${error.line}` : ''}: ${error.message}`,
    ) ?? []),
    ...(ibm?.skippedRoots.map((omission) =>
      `${omission.file}${omission.line ? `:${omission.line}` : ''}: ${omission.reason}`,
    ) ?? []),
    ...(ibm?.artifacts.flatMap((artifact) =>
      artifact.omissions.map((omission) =>
        `${omission.file}${omission.line ? `:${omission.line}` : ''}: ${omission.reason}`,
      ),
    ) ?? []),
  ]
  const uniqueOmissions = [...new Set(omissions)]
  const ibmIssues = ibm ? collectIbmIssues(ibm.artifacts) : []
  const confirmedIbmIssues = ibmIssues.filter(({ issue }) => isConfirmedIbmViolation(issue))
  const otherIbmIssueCount = ibmIssues.length - confirmedIbmIssues.length

  useEffect(() => {
    document.getElementById('project-report-title')?.focus()
  }, [])

  return (
    <section
      className="analysis-report project-analysis-report"
      aria-busy={isBusy}
      aria-labelledby="project-report-title"
    >
      <header className="report-heading">
        <div>
          <h2 id="project-report-title" ref={headingRef} tabIndex={-1}>
            {isPartial ? 'Partial project scan' : 'Project analysis report'}
          </h2>
          <p className="project-report-disclaimer">
            Static results do not prove complete route, state, or WCAG coverage.
          </p>
        </div>
        <dl className="report-meta">
          <div>
            <dt>Snapshot</dt>
            <dd>{effectiveManifest?.snapshotId ?? 'Unavailable'}</dd>
          </div>
          <div>
            <dt>Intake completeness</dt>
            <dd>{effectiveManifest?.completeness ?? 'Unavailable'}</dd>
          </div>
          {index && (
            <div>
              <dt>Index completeness</dt>
              <dd>{index.completeness}</dd>
            </div>
          )}
        </dl>
      </header>

      {effectiveManifest && (
        <section className="project-report-section" aria-labelledby="project-scope-title">
          <h3 className="results-section-title" id="project-scope-title">Scope</h3>
          <dl className="project-scope-counts">
            <div><dt>Selected</dt><dd>{effectiveManifest.counts.selected}</dd></div>
            <div><dt>Accepted</dt><dd>{effectiveManifest.counts.accepted}</dd></div>
            <div><dt>Ignored</dt><dd>{effectiveManifest.counts.ignored}</dd></div>
            <div><dt>Rejected</dt><dd>{effectiveManifest.counts.rejected}</dd></div>
            <div><dt>Omitted</dt><dd>{effectiveManifest.counts.omitted}</dd></div>
          </dl>
          {uniqueOmissions.length > 0 && (
            <div className="project-omissions">
              <h4>Omissions and incomplete coverage</h4>
              <ul>
                {uniqueOmissions.map((omission) => <li key={omission}>{omission}</li>)}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="project-report-section" aria-labelledby="project-files-title">
        <h3 className="results-section-title" id="project-files-title">Files</h3>
        {fileRows.length > 0 ? (
          <details className="manifest-file-list">
            <summary>Project file list ({fileRows.length})</summary>
            <ul className="file-list">
              {fileRows.map((file) => (
                <li className="file-list-item" key={file.path}>
                  <code>{file.path}</code>
                  <span className="file-status">{file.statuses.join(' · ') || 'unknown'}</span>
                  {file.reasons.length > 0 && (
                    <span className="file-reason">({file.reasons.join(', ')})</span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <p className="empty-findings">The project file list could not be validated.</p>
        )}
      </section>

      <section className="project-report-section" aria-labelledby="project-ibm-title">
        <h3 className="results-section-title" id="project-ibm-title">IBM Equal Access findings</h3>
        {ibm ? (
          <>
            <section className="project-ibm-summary" aria-label="IBM static analysis summary">
              <h4>IBM Static Analysis Summary</h4>
              <dl className="project-ibm-summary-grid">
                <div>
                  <dt>Artifacts scanned</dt>
                  <dd>{ibm.scanCount}</dd>
                </div>
                {IBM_SUMMARY_ITEMS.map(({ key, label }) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{ibm.summary[key]}</dd>
                  </div>
                ))}
              </dl>
              <p>
                Static rules report deterministic findings only; they do not represent AI advice or a passed-check count.
              </p>
            </section>

            <h4 className="project-subsection-title">
              Confirmed IBM violations ({ibm.summary.violations})
            </h4>
            {confirmedIbmIssues.length > 0 ? (
              <ol className="project-issue-list project-confirmed-issues">
                {confirmedIbmIssues.map(({ artifact, issue }, issueIndex) => (
                  <li key={`${artifact.id}-${issue.ruleId}-${issueIndex}`}>
                    <div className="project-ibm-issue-heading">
                      <strong>{issue.ruleId}</strong>
                      <span className="finding-category" data-level="violation">
                        Confirmed violation
                      </span>
                      <code>{getIbmIssueLocation(artifact, issue)}</code>
                    </div>
                    <p>{issue.message}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty-findings">No confirmed IBM violations were reported.</p>
            )}

            <details className="project-artifact-details">
              <summary>
                Artifact details and other IBM results ({ibm.artifacts.length} artifacts ·{' '}
                {otherIbmIssueCount} other findings)
              </summary>
              {ibm.artifacts.map((artifact) => {
                const otherIssues = artifact.issues.filter(
                  (issue) => !isConfirmedIbmViolation(issue),
                )
                return (
                  <article
                    className="project-artifact-card"
                    key={`${artifact.id}-${artifact.inputKind}`}
                  >
                    <h4>{artifact.id}</h4>
                    <p>
                      {artifact.inputKind} · {artifact.file} · {artifact.shell} shell ·{' '}
                      {formatStatus(artifact.ibmStatus)}
                      {artifact.routePath ? ` · route ${artifact.routePath}` : ''}
                    </p>
                    {artifact.inputKind === 'static-projection' && (
                      <p className="project-static-projection-note">
                        Static projection. This is not a browser-rendered page.
                      </p>
                    )}
                    {artifact.ibmStatus === 'error' && artifact.error && (
                      <p className="error-message">{artifact.error}</p>
                    )}
                    {otherIssues.length > 0 ? (
                      <ul className="project-issue-list">
                        {otherIssues.map((issue, issueIndex) => (
                          <li key={`${issue.ruleId}-${issue.path}-${issueIndex}`}>
                            <div className="project-ibm-issue-heading">
                              <strong>{issue.ruleId}</strong>
                              <span
                                className="finding-category"
                                data-level={issue.level.toLowerCase()}
                              >
                                {formatStatus(issue.level)}
                              </span>
                              <code>{getIbmIssueLocation(artifact, issue)}</code>
                            </div>
                            <p>{issue.message}</p>
                          </li>
                        ))}
                      </ul>
                    ) : artifact.ibmStatus === 'scanned' ? (
                      <p>No additional IBM findings for this artifact.</p>
                    ) : null}
                    {artifact.omissions.length > 0 && (
                      <ul className="project-omission-list">
                        {artifact.omissions.map((omission, omissionIndex) => (
                          <li key={`${omission.file}-${omission.reason}-${omissionIndex}`}>
                            {omission.file}{omission.line ? `:${omission.line}` : ''}: {omission.reason}
                          </li>
                        ))}
                      </ul>
                    )}
                  </article>
                )
              })}
              {ibm.skippedRoots.length > 0 && (
                <ul className="project-omission-list">
                  {ibm.skippedRoots.map((omission, omissionIndex) => (
                    <li key={`${omission.file}-${omission.reason}-${omissionIndex}`}>
                      {omission.file}{omission.line ? `:${omission.line}` : ''}: {omission.reason}
                    </li>
                  ))}
                </ul>
              )}
            </details>
          </>
        ) : (
          <p className="empty-findings">The IBM section could not be validated.</p>
        )}
      </section>

      {analysisId && (
        <section className="project-ai-action" aria-labelledby="project-ai-action-title">
          <div>
            <h3 id="project-ai-action-title">AI contextual review</h3>
            <p>
              {eligibleTargetCount} eligible target{eligibleTargetCount === 1 ? '' : 's'} ready for review.
            </p>
          </div>
          <button
            className="button button-primary"
            type="button"
            onClick={onGenerateAiReport}
            disabled={isBusy || aiRunRequested}
          >
            {aiRunRequested ? 'AI assessment requested' : 'Generate AI Assessed Report'}
          </button>
        </section>
      )}

      <section className="project-report-section" aria-labelledby="project-models-title">
        <h3 className="results-section-title" id="project-models-title">Model advice</h3>
        {advisoryReport ? (
          <AdvisoryReportView advisoryReport={advisoryReport} showFixingPrompt={false} />
        ) : (
          <p className="empty-findings">The advisory model section could not be validated.</p>
        )}
      </section>

      {analysisId ? (
        <ProjectFixingPrompt
          fixPrompt={fixPrompt}
          error={fixPromptError}
          isBusy={isBusy}
          isLoading={isFixPromptLoading}
          onGetFixPrompt={onGetFixPrompt}
        />
      ) : advisoryReport ? (
        <ExistingProjectFixingPrompt report={advisoryReport} />
      ) : null}

      <section className="project-report-section" aria-labelledby="project-coverage-title">
        <h3 className="results-section-title" id="project-coverage-title">Rule coverage</h3>
        {budget && (
          <p>
            Scheduled {budget.scheduledCount} of {budget.maxUnits} units; {budget.notAssessedCount} unit(s) not assessed under the current analysis limits or configuration.
          </p>
        )}
        {ruleCoverage ? (
          <div className="project-coverage-scroll">
            <table className="rule-coverage-table">
              <thead>
                <tr>
                  <th scope="col">Rule</th>
                  <th scope="col">Scheduled</th>
                  <th scope="col">Not assessed</th>
                  <th scope="col">Reasons</th>
                </tr>
              </thead>
              <tbody>
                {ruleCoverage.map((rule) => (
                  <tr key={rule.ruleId}>
                    <th scope="row">{rule.ruleId}</th>
                    <td>{rule.scheduledUnitCount}</td>
                    <td>{rule.notAssessedCount}</td>
                    <td>{rule.reasons.length > 0 ? rule.reasons.join('; ') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty-findings">Rule coverage could not be validated.</p>
        )}
        {candidateGroups && (
          <div className="project-candidate-groups">
            <h4>Cross-file candidate groups</h4>
            {candidateGroups.length > 0 ? (
              <ul>
                {candidateGroups.map((group, groupIndex) => (
                  <li key={`${group.ruleId}-${group.normalizedText}-${groupIndex}`}>
                    <strong>{group.ruleId}</strong> · <q>{group.normalizedText}</q> · Equivalence not proven.
                    <p>{group.notProvenReason}</p>
                    <ul>
                      {group.members.map((member) => (
                        <li key={`${member.targetId}-${member.file}-${member.line}`}>
                          <code>{member.file}:{member.line}</code> — {member.authoredText}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No candidate groups were found in the included static evidence.</p>
            )}
          </div>
        )}
      </section>

    </section>
  )
}
