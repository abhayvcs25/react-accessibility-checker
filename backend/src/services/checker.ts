import { randomUUID } from 'node:crypto'
import * as aChecker from 'accessibility-checker'
import type { AnalyzeIssue, AnalyzeResponse, AnalyzeSummary } from '../types/checker.js'
import type { ProjectContextDocument } from '../types/contextProject.js'
import type { ContextAdapterResult } from '../types/contextV2.js'
import { MODEL_CANDIDATES } from '../ai/config.js'
import { adaptContextSnapshotV2 } from './contextAdapterV2.js'
import { extractHtmlContextResultV2 } from './contextExtractionV2.js'
import { assessAdaptedContext } from './contextualAssessment.js'
import {
  closeContextualAssessmentScheduler,
  runContextualAssessmentJobs,
} from './contextualAssessmentScheduler.js'
import { aggregateAdvisoryReport } from './reportAggregation.js'
import { createHash } from 'node:crypto'

const REQUIRED_POLICY = 'IBM_Accessibility'
const REQUIRED_REPORT_LEVELS = [
  'violation',
  'potentialviolation',
  'recommendation',
  'potentialrecommendation',
  'manual',
] as const

// Simple in-memory LRU cache for analysis results
const ANALYSIS_CACHE_MAX_SIZE = 50
const analysisCache = new Map<string, { value: AnalyzeResponse; timestamp: number }>()

function getCacheKey(html: string, filename: string): string {
  return createHash('sha256').update(`${filename}\0${html}`).digest('hex').slice(0, 32)
}

function getFromCache(key: string): AnalyzeResponse | null {
  const entry = analysisCache.get(key)
  if (!entry) return null
  // Evict entries older than 1 hour
  if (Date.now() - entry.timestamp > 60 * 60 * 1000) {
    analysisCache.delete(key)
    return null
  }
  return entry.value
}

function setCache(key: string, value: AnalyzeResponse): void {
  if (analysisCache.size >= ANALYSIS_CACHE_MAX_SIZE) {
    // Remove oldest entry (first key)
    const firstKey = analysisCache.keys().next().value
    if (firstKey) analysisCache.delete(firstKey)
  }
  analysisCache.set(key, { value, timestamp: Date.now() })
}

function logAnalysis(event: string, details: Record<string, unknown>): void {
  if (process.env.RAC_LOG_ANALYSIS === '1') {
    console.info(`[analysis] ${event} ${JSON.stringify(details)}`)
  }
}

let scanQueue: Promise<void> = Promise.resolve()
let configurationPromise: Promise<void> | undefined
let closePromise: Promise<void> | undefined

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = scanQueue.then(operation)
  scanQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

async function ensureConfiguration(): Promise<void> {
  if (!configurationPromise) {
    configurationPromise = (async () => {
      const config = await aChecker.getConfigUnsupported()
      const policies = config.policies ?? []
      const outputFormats = config.outputFormat ?? []
      const reportLevels = config.reportLevels ?? []
      const configuredReportLevels = reportLevels.map(String)

      if (
        config.ruleArchive !== 'latest' ||
        !policies.includes(REQUIRED_POLICY) ||
        !outputFormats.includes('disable') ||
        config.perfMetrics !== false ||
        !REQUIRED_REPORT_LEVELS.every((level) =>
          configuredReportLevels.includes(level),
        )
      ) {
        throw new Error(
          'IBM checker configuration was not loaded. Start the backend with backend/ as the working directory and verify backend/.achecker.yml.',
        )
      }
    })()
  }

  await configurationPromise
}

async function getContextualAssessments(
  result: ContextAdapterResult | undefined,
): Promise<AnalyzeResponse['contextualAssessments']> {
  try {
    return await assessAdaptedContext(result)
  } catch {
    console.error(
      'Contextual assessment failed; IBM accessibility results are unaffected.',
    )
    return {
      modelId: 'not-configured',
      modelRevision: 'provider-migration-pending',
      inferenceStatus: 'failed',
      modelLoaded: false,
      assessments: [],
      errorCode: 'contextual-assessment-failed',
    }
  }
}

function getIssueLevel(result: {
  level?: string
  value: [string, string]
}): string {
  if (result.level) {
    return result.level
  }

  const [category, outcome] = result.value

  if (outcome === 'MANUAL') {
    return 'manual'
  }
  if (category === 'VIOLATION' && outcome === 'FAIL') {
    return 'violation'
  }
  if (category === 'VIOLATION' && outcome === 'POTENTIAL') {
    return 'potentialviolation'
  }
  if (category === 'RECOMMENDATION' && outcome === 'FAIL') {
    return 'recommendation'
  }
  if (category === 'RECOMMENDATION' && outcome === 'POTENTIAL') {
    return 'potentialrecommendation'
  }

  return ''
}

function getCount(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function normalizeIssue(
  result: aChecker.IBaselineReport['results'][number],
): AnalyzeIssue {
  const issue: AnalyzeIssue = {
    ruleId: result.ruleId,
    level: getIssueLevel(result),
    message: result.message,
    path: result.path?.['dom'] ?? '',
    snippet: result.snippet ?? '',
  }

  if (typeof result.help === 'string') {
    issue.help = result.help
  }

  return issue
}

export function analyzeHtml(
  html: string,
  filename: string,
): Promise<AnalyzeResponse> {
  if (closePromise) {
    return Promise.reject(
      new Error('The IBM accessibility checker is shutting down.'),
    )
  }

  // Check cache first (disabled in test environment)
  const isTestEnv = process.env.NODE_ENV === 'test' || process.env.RAC_DISABLE_CACHE === '1'
  const cacheKey = getCacheKey(html, filename)
  
  if (!isTestEnv) {
    const cached = getFromCache(cacheKey)
    if (cached) {
      logAnalysis('cache hit', { filename, cacheKey })
      return Promise.resolve(cached)
    }
  }

  return enqueue(async () => {
    const analysisStartedAt = performance.now()
    await ensureConfiguration()

    let contextAdapter: ContextAdapterResult | undefined
    let projectContext: ProjectContextDocument | undefined
    const extractionStartedAt = performance.now()
    try {
      const contextExtraction = extractHtmlContextResultV2(
        html,
        'single-document',
        filename,
      )
      if (contextExtraction.status === 'available') {
        projectContext = contextExtraction.projectContext
      }
      contextAdapter = adaptContextSnapshotV2(contextExtraction)
      if (
        contextExtraction.status === 'unavailable' ||
        contextAdapter.status === 'unavailable' ||
        contextAdapter.status === 'error'
      ) {
        console.error(
          'Context extraction was unavailable; continuing IBM accessibility analysis.',
        )
      }
    } catch {
      console.error(
        'Context extraction failed; continuing IBM accessibility analysis.',
      )
    }
    logAnalysis('context processing finished', {
      filename,
      htmlCharacters: html.length,
      elapsedMilliseconds: Math.round(
        performance.now() - extractionStartedAt,
      ),
      contextStatus: contextAdapter?.status ?? 'unavailable',
    })

    const ibmStartedAt = performance.now()
    const label = `accessibility-analyzer-${randomUUID()}`
    const result = await aChecker.getCompliance(html, label)
    const report = result.report

    if (!('results' in report) || !Array.isArray(report.results)) {
      throw new Error('IBM accessibility checker returned an invalid report.')
    }

    const counts = report.summary?.counts
    const violations = getCount(counts?.violation)
    const potentialViolations = getCount(counts?.potentialviolation)
    const recommendations = getCount(counts?.recommendation)
    const potentialRecommendations = getCount(counts?.potentialrecommendation)
    const manual = getCount(counts?.manual)
    logAnalysis('IBM scan completed', {
      filename,
      elapsedMilliseconds: Math.round(performance.now() - ibmStartedAt),
      findingCount: report.results.length,
    })

    const issues = report.results
      .filter((issue) => issue.value[1] !== 'PASS')
      .map(normalizeIssue)
    let aiOutcomes: Parameters<typeof aggregateAdvisoryReport>[1] = []
    let aiSchedulerFailed = false
    try {
      const execution = await runContextualAssessmentJobs(
        contextAdapter,
        html,
        filename,
        { projectContext },
      )
      aiOutcomes = execution.outcomes
    } catch {
      aiSchedulerFailed = true
      console.error(
        'Contextual AI scheduling failed; IBM accessibility results are unaffected.',
      )
    }
    const contextualAssessments =
      await getContextualAssessments(contextAdapter)
    const advisoryReport = aggregateAdvisoryReport(
      Object.values(MODEL_CANDIDATES),
      aiOutcomes,
      issues,
    )
    if (aiSchedulerFailed) {
      advisoryReport.status = 'failed'
    }
    const totalElapsedMilliseconds = Math.round(
      performance.now() - analysisStartedAt,
    )
    logAnalysis('analysis completed', {
      filename,
      totalElapsedMilliseconds,
      contextualStatus: contextualAssessments.inferenceStatus,
      contextualAssessmentCount: contextualAssessments.assessments.length,
      advisoryModelCount: advisoryReport.models.length,
      advisoryFindingCount: advisoryReport.findings.length,
      aiSchedulerFailed,
    })

    const response = {
      filename,
      analyzedAt: new Date().toISOString(),
      summary: {
        total:
          violations +
          potentialViolations +
          recommendations +
          potentialRecommendations +
          manual,
        violations,
        potentialViolations,
        recommendations,
        potentialRecommendations,
        manual,
      },
      issues,
      contextualAssessments,
      advisoryReport,
    }
    setCache(cacheKey, response)
    return response
  })
}

/**
 * Runs only the IBM Equal Access compliance scan on an HTML string using the
 * shared configuration and single-flight queue. Does not extract V2 context
 * or schedule contextual AI models.
 */
export function runBareIbmScan(
  html: string,
  labelPrefix = 'project-scan',
): Promise<{ summary: AnalyzeSummary; issues: AnalyzeIssue[] }> {
  if (closePromise) {
    return Promise.reject(
      new Error('The IBM accessibility checker is shutting down.'),
    )
  }

  return enqueue(async () => {
    await ensureConfiguration()
    const label = `${labelPrefix}-${randomUUID()}`
    const result = await aChecker.getCompliance(html, label)
    const report = result.report

    if (!('results' in report) || !Array.isArray(report.results)) {
      throw new Error('IBM accessibility checker returned an invalid report.')
    }

    const counts = report.summary?.counts
    const violations = getCount(counts?.violation)
    const potentialViolations = getCount(counts?.potentialviolation)
    const recommendations = getCount(counts?.recommendation)
    const potentialRecommendations = getCount(counts?.potentialrecommendation)
    const manual = getCount(counts?.manual)

    const issues = report.results
      .filter((issue) => issue.value[1] !== 'PASS')
      .map(normalizeIssue)

    return {
      summary: {
        total:
          violations +
          potentialViolations +
          recommendations +
          potentialRecommendations +
          manual,
        violations,
        potentialViolations,
        recommendations,
        potentialRecommendations,
        manual,
      },
      issues,
    }
  })
}

export function closeChecker(): Promise<void> {
  if (!closePromise) {
    closePromise = scanQueue.then(async () => {
      closeContextualAssessmentScheduler()
      await aChecker.close()
    })
    scanQueue = closePromise.then(
      () => undefined,
      () => undefined,
    )
  }

  return closePromise
}
