import type {
  AdvisoryAssessment,
  AdvisoryFindingGroup,
  AdvisoryJobReport,
  AdvisoryModelReport,
  AdvisoryReport,
  ProjectAnalyzeResponse,
  ProjectAnalyzeResponseParts,
  ProjectCandidateGroup,
  ProjectIbmArtifact,
  ProjectIbmIssue,
  ProjectIbmReport,
  ProjectIndex,
  ProjectIntakeResponse,
  ProjectProjectionOmission,
  ProjectRuleCoverage,
  ProjectSchedulingBudget,
  AcceptedDistributedAnalysis,
  DistributedAnalysisStatus,
} from './types'

export interface ProjectResponseParseResult {
  parts: ProjectAnalyzeResponseParts
  errors: string[]
  complete: boolean
}

export function parseAcceptedDistributedAnalysis(
  value: unknown,
): AcceptedDistributedAnalysis | null {
  if (!isRecord(value) || !isString(value.analysisId)) return null
  const analysisPath = `/api/analyses/${encodeURIComponent(value.analysisId)}`
  if (
    value.statusUrl !== `${analysisPath}/status` ||
    value.reportUrl !== `${analysisPath}/report`
  ) {
    return null
  }
  return {
    analysisId: value.analysisId,
    statusUrl: value.statusUrl,
    reportUrl: value.reportUrl,
  }
}

export function parseDistributedAnalysisStatus(
  value: unknown,
): DistributedAnalysisStatus | null {
  if (!isRecord(value) || !isString(value.analysisId)) return null
  const statuses = ['accepted', 'in_progress', 'succeeded', 'partial', 'failed', 'cancelled']
  const phases = ['ibm', 'ai', 'completed', 'failed']
  const counts = value.counts
  const targets = value.targets
  const aiRunRequested = value.aiRunRequested === undefined
    ? false
    : value.aiRunRequested
  if (
    !statuses.includes(String(value.status)) ||
    !phases.includes(String(value.phase)) ||
    typeof aiRunRequested !== 'boolean' ||
    !isRecord(counts) ||
    !isRecord(counts.ibm) ||
    !isRecord(counts.ai) ||
    !isRecord(targets)
  ) {
    return null
  }
  const ibmCounts = counts.ibm
  const aiCounts = counts.ai
  const countFields = ['total', 'queued', 'running', 'completed', 'failed']
  const targetFields = [
    'extracted',
    'eligible',
    'completed',
    'skipped',
    'insufficientContext',
    'technicallyFailed',
    'ceiling',
  ]
  if (
    ![...countFields, 'skipped'].every((field) => isNonNegativeInteger(ibmCounts[field])) ||
    ![...countFields, 'insufficientContext'].every((field) => isNonNegativeInteger(aiCounts[field])) ||
    !targetFields.every((field) => isNonNegativeInteger(targets[field])) ||
    !isFiniteNumber(value.createdAt) ||
    !isFiniteNumber(value.updatedAt) ||
    !(value.completedAt === null || isFiniteNumber(value.completedAt))
  ) {
    return null
  }
  return { ...value, aiRunRequested } as unknown as DistributedAnalysisStatus
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && typeof value === 'number' && value >= 0
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString)
}

function isSourceLocation(value: unknown): value is NonNullable<ProjectIbmIssue['sourceLocation']> {
  return (
    isRecord(value) &&
    isString(value.file) &&
    isFiniteNumber(value.startLine) &&
    isFiniteNumber(value.startColumn) &&
    isFiniteNumber(value.endLine) &&
    isFiniteNumber(value.endColumn)
  )
}

function isSummary(value: unknown): value is ProjectIbmArtifact['summary'] {
  return (
    isRecord(value) &&
    ['total', 'violations', 'potentialViolations', 'recommendations', 'potentialRecommendations', 'manual']
      .every((key) => isNonNegativeInteger(value[key]))
  )
}

function isManifest(value: unknown): value is ProjectIntakeResponse {
  if (!isRecord(value)) return false
  const counts = value.counts
  if (!isRecord(counts)) return false
  return (
    (value.snapshotId === null || isString(value.snapshotId)) &&
    (value.projectLabel === null || isString(value.projectLabel)) &&
    (value.completeness === 'complete' || value.completeness === 'partial') &&
    Array.isArray(value.files) &&
    value.files.every((file: unknown) =>
      isRecord(file) &&
      isString(file.relativePath) &&
      ['accepted', 'ignored', 'rejected'].includes(String(file.status)) &&
      isNonNegativeInteger(file.byteLength) &&
      (file.reason === null || isString(file.reason)),
    ) &&
    ['selected', 'accepted', 'ignored', 'rejected', 'omitted']
      .every((key) => isNonNegativeInteger(counts[key])) &&
    isStringArray(value.omissionReasons)
  )
}

function isProjectIndex(value: unknown): value is ProjectIndex {
  if (!isRecord(value)) return false
  const fileStatuses = ['parsed', 'ignored-non-script', 'parse-error', 'omitted']
  const importStatuses = ['resolved', 'unresolved', 'ambiguous', 'external', 'dynamic', 'rejected-path']
  const componentStatuses = ['resolved', 'unresolved', 'ambiguous', 'external', 'dynamic', 'local']
  return (
    (value.snapshotId === null || isString(value.snapshotId)) &&
    (value.completeness === 'complete' || value.completeness === 'partial') &&
    Array.isArray(value.files) &&
    value.files.every((file: unknown) =>
      isRecord(file) &&
      isString(file.relativePath) &&
      fileStatuses.includes(String(file.status)) &&
      (file.reason === null || isString(file.reason)),
    ) &&
    Array.isArray(value.parseErrors) &&
    value.parseErrors.every((error: unknown) =>
      isRecord(error) &&
      isString(error.file) &&
      isString(error.message) &&
      (error.line === undefined || isFiniteNumber(error.line)) &&
      (error.column === undefined || isFiniteNumber(error.column)),
    ) &&
    Array.isArray(value.imports) &&
    value.imports.every((edge: unknown) =>
      isRecord(edge) &&
      isString(edge.from) &&
      isString(edge.specifier) &&
      (edge.resolvedPath === null || isString(edge.resolvedPath)) &&
      importStatuses.includes(String(edge.status)) &&
      typeof edge.cycle === 'boolean' &&
      typeof edge.isDynamic === 'boolean',
    ) &&
    Array.isArray(value.exports) &&
    Array.isArray(value.componentReferences) &&
    value.componentReferences.every((reference: unknown) =>
      isRecord(reference) &&
      isString(reference.file) &&
      isString(reference.tag) &&
      componentStatuses.includes(String(reference.status)),
    ) &&
    Array.isArray(value.targets) &&
    value.targets.every((target: unknown) =>
      isRecord(target) && isString(target.projectId) && isString(target.kind),
    ) &&
    isStringArray(value.limitsHit) &&
    (value.aliasConfig === 'available' || value.aliasConfig === 'unavailable') &&
    isNonNegativeInteger(value.externalImportCount) &&
    Array.isArray(value.routeCandidates) &&
    value.routeCandidates.every((route: unknown) =>
      isRecord(route) &&
      isString(route.path) &&
      isString(route.file) &&
      isString(route.element),
    )
  )
}

function isOmission(value: unknown): value is ProjectProjectionOmission {
  return (
    isRecord(value) &&
    isString(value.reason) &&
    isString(value.file) &&
    (value.line === undefined || isFiniteNumber(value.line)) &&
    (value.column === undefined || isFiniteNumber(value.column)) &&
    (value.detail === undefined || isString(value.detail))
  )
}

function isIbmIssue(value: unknown): value is ProjectIbmIssue {
  return (
    isRecord(value) &&
    isString(value.ruleId) &&
    isString(value.level) &&
    isString(value.message) &&
    isString(value.path) &&
    isString(value.snippet) &&
    (value.help === undefined || isString(value.help)) &&
    ['native-html', 'static-projection'].includes(String(value.inputKind)) &&
    ['available', 'unavailable'].includes(String(value.sourceMapping)) &&
    (value.sourceLocation === undefined || isSourceLocation(value.sourceLocation))
  )
}

function isArtifact(value: unknown): value is ProjectIbmArtifact {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.file) &&
    ['native-html', 'static-projection'].includes(String(value.inputKind)) &&
    ['user-html', 'generated'].includes(String(value.shell)) &&
    ['native-html', 'route-candidate', 'unreferenced-module'].includes(String(value.rootKind)) &&
    (value.routePath === undefined || isString(value.routePath)) &&
    ['scanned', 'not_scanned', 'error'].includes(String(value.ibmStatus)) &&
    (value.error === undefined || isString(value.error)) &&
    isSummary(value.summary) &&
    Array.isArray(value.issues) &&
    value.issues.every(isIbmIssue) &&
    Array.isArray(value.omissions) &&
    value.omissions.every(isOmission)
  )
}

function isIbmReport(value: unknown): value is ProjectIbmReport {
  return (
    isRecord(value) &&
    ['complete', 'partial'].includes(String(value.status)) &&
    isNonNegativeInteger(value.scanCount) &&
    ['resolved', 'none', 'ambiguous'].includes(String(value.pageRoots)) &&
    Array.isArray(value.skippedRoots) &&
    value.skippedRoots.every(isOmission) &&
    isSummary(value.summary) &&
    Array.isArray(value.artifacts) &&
    value.artifacts.every(isArtifact)
  )
}

function isRuleCoverage(value: unknown): value is ProjectRuleCoverage[] {
  const expectedRuleIds = [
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
  return (
    Array.isArray(value) &&
    value.length === expectedRuleIds.length &&
    value.every((rule: unknown) =>
      isRecord(rule) && expectedRuleIds.includes(String(rule.ruleId)),
    ) &&
    new Set(value.map((rule: unknown) => isRecord(rule) ? rule.ruleId : null)).size === expectedRuleIds.length &&
    value.every((rule: unknown) =>
      isRecord(rule) &&
      isString(rule.ruleId) &&
      ['static-extractable', 'partial-static', 'not-available'].includes(String(rule.evidenceAvailability)) &&
      isNonNegativeInteger(rule.scheduledUnitCount) &&
      isNonNegativeInteger(rule.notAssessedCount) &&
      isStringArray(rule.reasons),
    )
  )
}

function isCandidateGroups(value: unknown): value is ProjectCandidateGroup[] {
  return (
    Array.isArray(value) &&
    value.every((group: unknown) =>
      isRecord(group) &&
      ['BUTTON-ACTION-CONSISTENCY', 'ARIA-NAMING-CONSISTENCY', 'CONTENT-TERM-CONSISTENCY']
        .includes(String(group.ruleId)) &&
      isString(group.normalizedText) &&
      group.equivalence === 'not_proven' &&
      isString(group.notProvenReason) &&
      Array.isArray(group.members) &&
      group.members.every((member: unknown) =>
        isRecord(member) &&
        isString(member.targetId) &&
        isString(member.file) &&
        isFiniteNumber(member.line) &&
        isFiniteNumber(member.column) &&
        isString(member.authoredText) &&
        (member.staticType === undefined || isString(member.staticType)),
      ),
    )
  )
}

function isBudget(value: unknown): value is ProjectSchedulingBudget {
  return (
    isRecord(value) &&
    isNonNegativeInteger(value.maxUnits) &&
    isNonNegativeInteger(value.scheduledCount) &&
    isNonNegativeInteger(value.notAssessedCount)
  )
}

function isModelReport(value: unknown): value is AdvisoryModelReport {
  return (
    isRecord(value) &&
    isString(value.providerId) &&
    isString(value.modelId) &&
    isString(value.eligibility) &&
    ['blocked', 'not_run', 'queued', 'in_progress', 'completed', 'partial', 'failed', 'quota_limited']
      .includes(String(value.status)) &&
    (value.reason === undefined || isString(value.reason)) &&
    isNonNegativeInteger(value.jobCount) &&
    isNonNegativeInteger(value.validatedCount) &&
    isNonNegativeInteger(value.invalidCount) &&
    isNonNegativeInteger(value.notValidatedCount) &&
    isNonNegativeInteger(value.failedCount) &&
    typeof value.quotaLimited === 'boolean'
  )
}

function isAssessment(value: unknown): value is AdvisoryAssessment {
  return (
    isRecord(value) &&
    isString(value.jobId) &&
    isString(value.providerId) &&
    isString(value.modelId) &&
    isString(value.targetId) &&
    isString(value.componentRef) &&
    isString(value.ruleId) &&
    ['potential_issue', 'no_issue_detected', 'insufficient_context'].includes(String(value.status)) &&
    isString(value.explanation) &&
    Array.isArray(value.evidence) &&
    value.evidence.every((item: unknown) =>
      isRecord(item) &&
      isString(item.id) &&
      (item.text === undefined || isString(item.text)),
    ) &&
    isNonNegativeInteger(value.omittedEvidenceCount) &&
    (value.confidence === undefined || isFiniteNumber(value.confidence)) &&
    (value.domPath === undefined || isString(value.domPath)) &&
    (value.htmlSnippet === undefined || isString(value.htmlSnippet)) &&
    (value.sourceExcerpt === undefined || isString(value.sourceExcerpt)) &&
    (value.sourceLocation === undefined || isSourceLocation(value.sourceLocation))
  )
}

function isEquivalentFinding(value: unknown): boolean {
  return (
    isRecord(value) &&
    ['potential_issue', 'no_issue_detected', 'insufficient_context'].includes(String(value.status)) &&
    isStringArray(value.evidenceRefIds) &&
    isNonNegativeInteger(value.omittedEvidenceCount) &&
    isNonNegativeInteger(value.modelCount) &&
    isStringArray(value.jobIds)
  )
}

function isFindingGroup(value: unknown): value is AdvisoryFindingGroup {
  return (
    isRecord(value) &&
    isString(value.targetId) &&
    isString(value.componentRef) &&
    isString(value.ruleId) &&
    ['unanimous_issue', 'unanimous_no_issue', 'issue_detected', 'no_issue_detected', 'insufficient_context', 'disagreement']
      .includes(String(value.agreement)) &&
    ['issueCount', 'validatedCount', 'decisiveCount', 'abstentionCount', 'omittedIbmIssueCount']
      .every((key) => isNonNegativeInteger(value[key])) &&
    Array.isArray(value.assessments) &&
    value.assessments.every(isAssessment) &&
    Array.isArray(value.equivalentFindings) &&
    value.equivalentFindings.every(isEquivalentFinding) &&
    Array.isArray(value.relatedIbmIssueIds) &&
    value.relatedIbmIssueIds.every(isString) &&
    (value.domPath === undefined || isString(value.domPath)) &&
    (value.htmlSnippet === undefined || isString(value.htmlSnippet)) &&
    (value.sourceExcerpt === undefined || isString(value.sourceExcerpt)) &&
    (value.sourceLocation === undefined || isSourceLocation(value.sourceLocation))
  )
}

function isJobReport(value: unknown): value is AdvisoryJobReport {
  return (
    isRecord(value) &&
    isString(value.jobId) &&
    isString(value.providerId) &&
    isString(value.modelId) &&
    isString(value.targetId) &&
    isString(value.componentRef) &&
    isString(value.ruleId) &&
    ['queued', 'in_progress', 'succeeded', 'invalid_response', 'retryable_failed', 'permanent_failed', 'blocked', 'unknown_outcome']
      .includes(String(value.status)) &&
    ['valid', 'invalid', 'not_run'].includes(String(value.validationStatus)) &&
    (value.errorClass === null || isString(value.errorClass)) &&
    (value.providerRequestId === null || isString(value.providerRequestId)) &&
    (value.inputTokens === null || isNonNegativeInteger(value.inputTokens)) &&
    (value.outputTokens === null || isNonNegativeInteger(value.outputTokens)) &&
    ['provider', 'estimated', 'unknown'].includes(String(value.tokenUsageSource)) &&
    (value.attemptCount === undefined || isNonNegativeInteger(value.attemptCount)) &&
    (value.attemptedModelIds === undefined || isStringArray(value.attemptedModelIds)) &&
    (value.domPath === undefined || isString(value.domPath)) &&
    (value.htmlSnippet === undefined || isString(value.htmlSnippet)) &&
    (value.sourceExcerpt === undefined || isString(value.sourceExcerpt)) &&
    (value.sourceLocation === undefined || isSourceLocation(value.sourceLocation))
  )
}

function isAdvisoryReport(value: unknown): value is AdvisoryReport {
  return (
    isRecord(value) &&
    ['not_run', 'queued', 'in_progress', 'completed', 'partial', 'failed'].includes(String(value.status)) &&
    Array.isArray(value.models) &&
    value.models.every(isModelReport) &&
    Array.isArray(value.jobs) &&
    value.jobs.every(isJobReport) &&
    Array.isArray(value.assessmentGroups) &&
    value.assessmentGroups.every(isFindingGroup) &&
    Array.isArray(value.findings) &&
    value.findings.every(isFindingGroup) &&
    (value.fixingPrompt === null || isString(value.fixingPrompt)) &&
    isNonNegativeInteger(value.omittedJobCount) &&
    isNonNegativeInteger(value.omittedPromptFindingCount)
  )
}

export function parseProjectAnalyzeResponse(value: unknown): ProjectResponseParseResult {
  if (!isRecord(value)) {
    return {
      parts: {},
      errors: ['The backend response was not a JSON object.'],
      complete: false,
    }
  }

  const parts: ProjectAnalyzeResponseParts = {}
  const errors: string[] = []
  if (isManifest(value.manifest)) parts.manifest = value.manifest
  else errors.push('Project intake manifest is missing or invalid.')

  if (isProjectIndex(value.index)) parts.index = value.index
  else errors.push('Project index is missing or invalid.')

  if (isIbmReport(value.ibm)) parts.ibm = value.ibm
  else errors.push('IBM report is missing or invalid.')

  if (isRuleCoverage(value.ruleCoverage)) parts.ruleCoverage = value.ruleCoverage
  else errors.push('Rule coverage is missing or invalid.')

  if (isCandidateGroups(value.candidateGroups)) parts.candidateGroups = value.candidateGroups
  else errors.push('Candidate groups are missing or invalid.')

  if (isBudget(value.budget)) parts.budget = value.budget
  else errors.push('Scheduling budget is missing or invalid.')

  if (isAdvisoryReport(value.advisoryReport)) parts.advisoryReport = value.advisoryReport
  else errors.push('Advisory report is missing or invalid.')

  return {
    parts,
    errors,
    complete: errors.length === 0,
  }
}

export function isProjectAnalyzeResponse(value: unknown): value is ProjectAnalyzeResponse {
  return parseProjectAnalyzeResponse(value).complete
}
