import { useRef, useState, Suspense, lazy } from 'react'
import { ModeSelector } from './components/ModeSelector'
import { FilePicker } from './components/FilePicker'
import { FileDetails } from './components/FileDetails'
import { AnalysisActions } from './components/AnalysisActions'

// Lazy-load heavy components to reduce initial bundle size
const AnalysisReport = lazy(() => import('./components/AnalysisReport').then(m => ({ default: m.AnalysisReport })))
const SourceReport = lazy(() => import('./components/SourceReport').then(m => ({ default: m.SourceReport })))
const ProjectManifest = lazy(() => import('./components/ProjectManifest').then(m => ({ default: m.ProjectManifest })))
const ProjectFolderPicker = lazy(() => import('./components/ProjectFolderPicker').then(m => ({ default: m.ProjectFolderPicker })))
const ProjectReport = lazy(() => import('./components/ProjectReport').then(m => ({ default: m.ProjectReport })))

import {
  type AnalyzeResponse,
  type SourceAnalyzeResponse,
  type SelectionState,
  type Mode,
  type ProjectIntakeResponse,
  type ProjectIndex,
  type ProjectAnalyzeResponseParts,
  type ProjectFileManifest,
  type DistributedAnalysisStatus,
  type AcceptedDistributedAnalysis,
  EMPTY_STATE,
} from './types'
import {
  parseAcceptedDistributedAnalysis,
  parseDistributedAnalysisStatus,
  parseProjectAnalyzeResponse,
} from './projectResponse'
import './App.css'

const API_BASE_URL = 'http://localhost:3001'

function isTerminalDistributedStatus(status: DistributedAnalysisStatus['status']): boolean {
  return ['succeeded', 'partial', 'failed', 'cancelled'].includes(status)
}

function waitForPollInterval(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'))
      return
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', handleAbort)
      resolve()
    }, milliseconds)
    function handleAbort() {
      window.clearTimeout(timer)
      reject(new DOMException('The operation was aborted.', 'AbortError'))
    }
    signal.addEventListener('abort', handleAbort, { once: true })
  })
}

async function responseError(response: Response, payload: unknown): Promise<string> {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'error' in payload &&
    typeof (payload as Record<string, unknown>).error === 'string'
  ) {
    return (payload as Record<string, unknown>).error as string
  }
  return `The backend returned HTTP ${response.status}.`
}

function ProgressMeter({
  label,
  total,
  completed,
  failed,
  queued,
  running,
  skipped = 0,
}: {
  label: string
  total: number
  completed: number
  failed: number
  queued: number
  running: number
  skipped?: number
}) {
  const settled = Math.min(total, completed + failed + skipped)
  return (
    <div className="distributed-progress-meter">
      <h4>{label}</h4>
      {total > 0 ? (
        <progress value={settled} max={total} aria-label={label} />
      ) : (
        <p>No jobs were queued.</p>
      )}
      <p>
        {completed} completed; {failed} failed; {queued} queued; {running} running
        {skipped > 0 ? `; ${skipped} not scanned` : ''}.
      </p>
    </div>
  )
}

function App() {
  const [mode, setMode] = useState<Mode>('html')
  const [selection, setSelection] = useState<SelectionState>(EMPTY_STATE)
  const [report, setReport] = useState<AnalyzeResponse | null>(null)
  const [sourceReport, setSourceReport] = useState<SourceAnalyzeResponse | null>(null)
  const [projectManifest, setProjectManifest] = useState<ProjectIntakeResponse | null>(null)
  const [projectIndex, setProjectIndex] = useState<ProjectIndex | null>(null)
  const [projectReportParts, setProjectReportParts] = useState<ProjectAnalyzeResponseParts | null>(null)
  const [projectReportError, setProjectReportError] = useState<string | null>(null)
  const [distributedStatus, setDistributedStatus] = useState<DistributedAnalysisStatus | null>(null)
  const [selectedProjectFiles, setSelectedProjectFiles] = useState<File[]>([])
  const [projectLabel, setProjectLabel] = useState<string | null>(null)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [analysisCancelled, setAnalysisCancelled] = useState(false)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const readId = useRef(0)
  const analysisInFlight = useRef(false)
  const analysisController = useRef<AbortController | null>(null)
  const projectReportHeadingRef = useRef<HTMLHeadingElement>(null)

  function clearSelection() {
    analysisController.current?.abort()
    readId.current += 1
    setSelection(EMPTY_STATE)
    setReport(null)
    setSourceReport(null)
    setProjectManifest(null)
    setProjectIndex(null)
    setProjectReportParts(null)
    setProjectReportError(null)
    setDistributedStatus(null)
    setSelectedProjectFiles([])
    setProjectLabel(null)
    setAnalysisCancelled(false)
    setAnalysisError(null)
  }

  function handleSelectionChange(next: SelectionState | ((prev: SelectionState) => SelectionState)) {
    setSelection(next)
    const resolved = typeof next === 'function' ? next(selection) : next
    if (resolved.status === 'selected') {
      setReport(null)
      setSourceReport(null)
      setProjectReportParts(null)
      setProjectReportError(null)
      setDistributedStatus(null)
      setAnalysisError(null)
      setAnalysisCancelled(false)
    }
  }

  function handleModeSwitch(newMode: Mode) {
    if (newMode === mode) return
    analysisController.current?.abort()
    readId.current += 1
    setMode(newMode)
    setSelection(EMPTY_STATE)
    setReport(null)
    setSourceReport(null)
    setProjectManifest(null)
    setProjectIndex(null)
    setProjectReportParts(null)
    setProjectReportError(null)
    setDistributedStatus(null)
    setSelectedProjectFiles([])
    setProjectLabel(null)
    setAnalysisCancelled(false)
    setAnalysisError(null)
  }

  async function handleAnalyze() {
    if (selection.status !== 'selected' || analysisInFlight.current) {
      return
    }

    const currentReadId = readId.current
    const controller = new AbortController()
    analysisController.current = controller
    analysisInFlight.current = true
    setIsAnalyzing(true)
    setAnalysisCancelled(false)
    setAnalysisError(null)
    setReport(null)
    setSourceReport(null)

    try {
      const endpoint =
        mode === 'html'
          ? 'http://localhost:3001/api/analyze'
          : 'http://localhost:3001/api/analyze-source'
      const requestBody =
        mode === 'html'
          ? JSON.stringify({
              html: selection.content,
              filename: selection.info.name,
            })
          : JSON.stringify({
              source: selection.content,
              filename: selection.info.name,
            })

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
        signal: controller.signal,
      })

      let payload: unknown
      try {
        payload = await response.json()
      } catch {
        payload = undefined
      }

      if (currentReadId !== readId.current) {
        return
      }

      if (!response.ok) {
        const message =
          typeof payload === 'object' && payload !== null && 'error' in payload && typeof (payload as Record<string, unknown>).error === 'string'
            ? (payload as Record<string, unknown>).error as string
            : `The analysis backend returned HTTP ${response.status}.`
        setAnalysisError(message)
        return
      }

      if (mode === 'html') {
        if (!isAnalyzeResponse(payload)) {
          setAnalysisError(
            'The analysis backend returned an invalid response. Please try again.',
          )
          return
        }
        setReport(payload)
      } else {
        if (!isSourceAnalyzeResponse(payload)) {
          setAnalysisError(
            'The analysis backend returned an invalid response. Please try again.',
          )
          return
        }
        setSourceReport(payload)
      }
    } catch {
      if (controller.signal.aborted) {
        if (currentReadId === readId.current) {
          setAnalysisCancelled(true)
        }
      } else if (currentReadId === readId.current) {
        setAnalysisError(
          'Could not reach the analysis backend at localhost:3001. Make sure it is running, then try again.',
        )
      }
    } finally {
      if (analysisController.current === controller) {
        analysisController.current = null
      }
      analysisInFlight.current = false
      setIsAnalyzing(false)
    }
  }

  function handleCancelAnalysis() {
    analysisController.current?.abort()
  }

  async function pollDistributedAnalysis(
    accepted: AcceptedDistributedAnalysis,
    signal: AbortSignal,
  ): Promise<unknown> {
    let intervalMs = 500
    while (true) {
      const statusResponse = await fetch(
        `${API_BASE_URL}${accepted.statusUrl}`,
        { signal },
      )
      let statusPayload: unknown
      try {
        statusPayload = await statusResponse.json()
      } catch {
        throw new Error('The analysis status response was not valid JSON.')
      }
      if (!statusResponse.ok) {
        throw new Error(await responseError(statusResponse, statusPayload))
      }
      const status = parseDistributedAnalysisStatus(statusPayload)
      if (!status || status.analysisId !== accepted.analysisId) {
        throw new Error('The backend returned an invalid analysis status.')
      }
      setDistributedStatus(status)

      if (isTerminalDistributedStatus(status.status)) {
        const reportResponse = await fetch(
          `${API_BASE_URL}${accepted.reportUrl}`,
          { signal },
        )
        let reportPayload: unknown
        try {
          reportPayload = await reportResponse.json()
        } catch {
          throw new Error('The final analysis report was not valid JSON.')
        }
        if (reportResponse.status === 202) {
          await waitForPollInterval(intervalMs, signal)
          intervalMs = Math.min(5_000, Math.ceil(intervalMs * 1.5))
          continue
        }
        if (!reportResponse.ok) {
          throw new Error(await responseError(reportResponse, reportPayload))
        }
        return reportPayload
      }

      await waitForPollInterval(intervalMs, signal)
      intervalMs = Math.min(5_000, Math.ceil(intervalMs * 1.5))
    }
  }

  async function handleProjectAnalysis() {
    if (!projectManifest || projectManifest.files.length === 0 || selectedProjectFiles.length === 0) return

    const currentReadId = ++readId.current
    analysisController.current?.abort()
    const controller = new AbortController()
    analysisController.current = controller
    analysisInFlight.current = true
    setIsAnalyzing(true)
    setAnalysisCancelled(false)
    setAnalysisError(null)
    setProjectReportError(null)
    setProjectReportParts(null)
    setDistributedStatus(null)

    try {
      const formData = new FormData()
      if (projectLabel) {
        formData.append('projectLabel', projectLabel)
      }

      const filesToSend = selectedProjectFiles.filter((_file, index) => {
        const manifestEntry = projectManifest?.files[index]
        return manifestEntry?.status === 'accepted'
      })

      if (filesToSend.length === 0) {
        setAnalysisError('No accepted React or HTML files found in the selected folder.')
        return
      }

      for (const file of filesToSend) {
        const relativePath = file.webkitRelativePath?.trim() || file.name
        formData.append('files', file, relativePath)
      }

      console.log(`[analyze-project] Uploading ${filesToSend.length} files to /api/analyze-project...`)

      const response = await fetch(`${API_BASE_URL}/api/analyze-project`, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      })

      let payload: unknown
      try {
        payload = await response.json()
      } catch {
        payload = undefined
      }

      if (currentReadId !== readId.current) return
      if (payload === undefined) {
        setAnalysisError(
          `The backend returned an empty response (HTTP ${response.status}).`,
        )
        return
      }

      let finalPayload: unknown = payload
      let distributed = false
      if (response.status === 202) {
        const accepted = parseAcceptedDistributedAnalysis(payload)
        if (!accepted) {
          setAnalysisError('The backend returned an invalid accepted-analysis response.')
          return
        }
        distributed = true
        finalPayload = await pollDistributedAnalysis(accepted, controller.signal)
      } else if (!response.ok) {
        setAnalysisError(await responseError(response, payload))
        return
      }

      if (currentReadId !== readId.current) return
      const parsed = parseProjectAnalyzeResponse(finalPayload)
      if (!parsed.complete && distributed) {
        setProjectReportError(
          `The final distributed report is incomplete and cannot be treated as complete. ${parsed.errors.join(' ')}`,
        )
        return
      }
      setProjectReportParts(parsed.parts)
      if (!parsed.complete) {
        setProjectReportError(
          `The project response is incomplete and cannot be treated as a finished report. ${parsed.errors.join(' ')}`,
        )
      }
      if (parsed.parts.manifest) {
        setProjectManifest(mergeProjectManifests(projectManifest, parsed.parts.manifest))
      }
      if (parsed.parts.index) setProjectIndex(parsed.parts.index)
      console.log('[analyze-project] Project analysis response received.')
    } catch (error) {
      if (controller.signal.aborted) {
        if (currentReadId === readId.current) {
          setAnalysisCancelled(true)
        }
      } else if (currentReadId === readId.current) {
        setAnalysisError(
          error instanceof TypeError
            ? 'Could not reach the analysis backend at localhost:3001. Make sure it is running, then try again.'
            : error instanceof Error
              ? error.message
              : 'The distributed analysis could not be completed.',
        )
      }
    } finally {
      if (analysisController.current === controller) {
        analysisController.current = null
      }
      analysisInFlight.current = false
      setIsAnalyzing(false)
    }
  }

  const activeFilename = report ? report.filename : sourceReport ? sourceReport.filename : null
  const activeFindingsCount = report ? report.summary.total : sourceReport ? sourceReport.advisoryReport.findings.length : 0

  const announcement =
    mode === 'project' && isAnalyzing && distributedStatus
      ? `Distributed analysis ${distributedStatus.status}. IBM: ${distributedStatus.counts.ibm.completed} of ${distributedStatus.counts.ibm.total} artifacts complete; ${distributedStatus.counts.ibm.running} running. AI: ${distributedStatus.counts.ai.completed} of ${distributedStatus.counts.ai.total} targets complete; ${distributedStatus.counts.ai.running} running.`
      : mode === 'project' && isAnalyzing
        ? 'Project upload accepted. Preparing the analysis and queueing artifact work.'
      : mode === 'project' && projectReportParts
      ? projectReportError
        ? `Project analysis returned an incomplete report. ${projectReportError}`
        : 'Project analysis completed. IBM findings, model advice, and coverage are shown separately.'
      : selection.status === 'reading'
      ? `Reading ${selection.name} locally.`
      : selection.status === 'selected'
        ? isAnalyzing
          ? analysisCancelled
            ? 'Stopped waiting for the analysis response. Server processing may continue.'
            : 'An accessibility analysis request is in progress.'
          : activeFilename
            ? `Analysis complete for ${activeFilename}. ${activeFindingsCount} findings reported.`
            : `${selection.info.name} is ready for analysis.`
        : selection.status === 'error'
          ? selection.message
          : analysisError ?? ''

  return (
    <main className="page-shell">
      <header className="site-header">
        <div className="brand" aria-label="React Accessibility Checker">
          <span className="brand-mark" aria-hidden="true">
            A
          </span>
          <span>AccessCheck</span>
        </div>
        <span className="stage-label">
          {mode === 'html'
            ? 'HTML checker'
            : mode === 'react'
              ? 'React source checker'
              : 'React project checker'}
        </span>
      </header>

      <section className="workspace" aria-labelledby="page-title">
        <ModeSelector mode={mode} onModeChange={handleModeSwitch} />

        <div className="intro">
          <p className="eyebrow">
            {mode === 'html'
              ? 'A clearer place to begin'
              : mode === 'react'
                ? 'Static source accessibility'
                : 'Project folder accessibility'}
          </p>
          <h1 id="page-title">
            {mode === 'html'
              ? 'Check an HTML file'
              : mode === 'react'
                ? 'Check a React source file'
                : 'Check a React project folder'}
          </h1>
          <p className="intro-copy">
            {mode === 'html'
              ? 'File selection and preview stay in your browser. When you choose to analyze, the HTML contents are sent to the local analysis backend at localhost:3001.'
              : mode === 'react'
                ? 'Static AST-based accessibility analysis for one React source file. Source is read in your browser; when you click Analyze, bounded excerpts are assessed by the local backend and configured AI models. IBM Equal Access is not run for source input.'
                : 'Select a React project folder. The folder structure is indexed locally. File contents are sent to the backend only when you start analysis. Eligible HTML projections go to the local IBM checker; bounded evidence excerpts go to configured AI models. Secrets and dependencies are filtered out.'}
          </p>
        </div>

        {mode !== 'project' && (
          <>
            <section className="file-panel" aria-labelledby="file-panel-title">
              <div className="panel-heading">
                <span className="step-number" aria-hidden="true">01</span>
                <div>
                  <h2 id="file-panel-title">Select your file</h2>
                  <p>
                    {mode === 'html'
                      ? 'HTML documents only'
                      : mode === 'react'
                        ? 'React JSX / TSX only'
                        : 'React project folder'}
                  </p>
                </div>
              </div>
              <FilePicker mode={mode} selection={selection} setSelection={handleSelectionChange} />
              <p className="privacy-note">
                <span className="privacy-dot" aria-hidden="true" />
                {mode === 'html'
                  ? 'Read locally; HTML is sent to localhost:3001 only when you analyze.'
                  : 'Read locally; source is analyzed only when you start analysis. Bounded source excerpts may be sent to configured external AI model providers. No credentials or private model configurations are exposed.'}
              </p>
            </section>
          </>
        )}

        {mode === 'project' && (
          <>
          <section className="file-panel" aria-labelledby="project-panel-title" aria-busy={isAnalyzing}>
            <div className="panel-heading">
              <span className="step-number" aria-hidden="true">01</span>
              <div>
                <h2 id="project-panel-title">Select project folder</h2>
                <p>React project folder</p>
              </div>
            </div>

            <Suspense fallback={<div className="loading-placeholder">Loading project picker…</div>}>
              <ProjectFolderPicker
                projectManifest={projectManifest}
                setProjectManifest={setProjectManifest}
                setProjectIndex={setProjectIndex}
                onProjectSelectionChange={() => {
                  setProjectReportParts(null)
                  setProjectReportError(null)
                  setDistributedStatus(null)
                }}
                selectedProjectFiles={selectedProjectFiles}
                setSelectedProjectFiles={setSelectedProjectFiles}
                projectLabel={projectLabel}
                setProjectLabel={setProjectLabel}
                setAnalysisCancelled={setAnalysisCancelled}
                setAnalysisError={setAnalysisError}
              />
            </Suspense>

            {projectManifest && projectManifest.files.length > 0 && !projectReportParts && (
              <Suspense fallback={<div className="loading-placeholder">Loading manifest…</div>}>
                <ProjectManifest manifest={projectManifest} index={projectIndex} />
              </Suspense>
            )}

            <p className="analysis-note">
              Folder selection stays in your browser until you choose Analyze project. Local mode keeps its synchronous report flow; distributed mode queues artifact-level IBM work and reports progress from persisted job states. Short, rule-specific evidence excerpts may be sent to configured external model providers. This application does not modify your project.
            </p>
            {distributedStatus && (
              <section
                className="distributed-progress"
                aria-labelledby="distributed-progress-title"
                aria-busy={isAnalyzing}
              >
                <h3 id="distributed-progress-title">
                  Distributed analysis: {distributedStatus.status.replaceAll('_', ' ')}
                </h3>
                <p>
                  {distributedStatus.phase === 'ibm'
                    ? 'Scanning HTML artifacts with IBM Equal Access.'
                    : distributedStatus.phase === 'ai'
                      ? 'Assessing eligible targets with separate AI advisory jobs.'
                      : distributedStatus.phase === 'failed'
                        ? 'The analysis failed before a final report was available.'
                        : 'All queued work is terminal. The final report is being validated.'}
                </p>
                <div className="distributed-progress-grid">
                  <ProgressMeter
                    label="IBM artifact progress"
                    total={distributedStatus.counts.ibm.total}
                    completed={distributedStatus.counts.ibm.completed}
                    failed={distributedStatus.counts.ibm.failed}
                    queued={distributedStatus.counts.ibm.queued}
                    running={distributedStatus.counts.ibm.running}
                    skipped={distributedStatus.counts.ibm.skipped}
                  />
                  <ProgressMeter
                    label="AI target progress"
                    total={distributedStatus.counts.ai.total}
                    completed={distributedStatus.counts.ai.completed}
                    failed={distributedStatus.counts.ai.failed}
                    queued={distributedStatus.counts.ai.queued}
                    running={distributedStatus.counts.ai.running}
                  />
                </div>
                <p className="distributed-target-counts">
                  Targets: {distributedStatus.targets.extracted} extracted;{' '}
                  {distributedStatus.targets.eligible} eligible;{' '}
                  {distributedStatus.targets.completed} completed;{' '}
                  {distributedStatus.targets.skipped} not queued;{' '}
                  {distributedStatus.targets.insufficientContext} insufficient context;{' '}
                  {distributedStatus.targets.technicallyFailed} technically failed.
                  {' '}Ceiling: {distributedStatus.targets.ceiling}.
                </p>
              </section>
            )}
            <AnalysisActions
              isAnalyzing={isAnalyzing}
              onAnalyze={handleProjectAnalysis}
              onCancel={handleCancelAnalysis}
              mode="project"
              disabled={!projectManifest || projectManifest.files.length === 0}
            />
            {isAnalyzing && (
              <p className="analysis-note">
                Stopping closes the browser request; the backend may continue processing.
              </p>
            )}
          </section>
          {(projectReportParts || projectReportError) && (
            <Suspense fallback={<div className="loading-placeholder">Loading project report…</div>}>
              <ProjectReport
                parts={projectReportParts ?? {}}
                fallbackManifest={projectManifest}
                isBusy={isAnalyzing}
                hasValidationError={projectReportError !== null}
                headingRef={projectReportHeadingRef}
              />
            </Suspense>
          )}
          </>
        )}

        {selection.status === 'selected' && (
          <>
            <FileDetails info={selection.info} mode={mode} onClear={clearSelection} />
            <p className="analysis-note">
              {mode === 'html'
                ? 'File details are read locally. Choose Analyze HTML to send its contents to the local backend and run the accessibility check.'
                : 'File details are read locally. Choose Analyze React source to extract static JSX accessibility evidence and run contextual advisory checks.'}
            </p>
            <AnalysisActions
              isAnalyzing={isAnalyzing}
              onAnalyze={handleAnalyze}
              onCancel={handleCancelAnalysis}
              mode={mode}
            />
            {isAnalyzing && (
              <p className="analysis-note">
                Stopping closes the browser request; the backend may continue
                processing.
              </p>
            )}
          </>
        )}

        {selection.status === 'error' && (
          <p className="error-message" role="alert">
            <span aria-hidden="true">!</span>
            {selection.message}
          </p>
        )}

        {isAnalyzing && (
          <p className="loading-message" role="status" aria-live="polite">
            <span className="loading-indicator" aria-hidden="true" />
            {analysisCancelled
              ? 'Stopped waiting in this browser. The server may continue processing; no report will be shown for this request.'
              : mode === 'project'
                ? 'Analyzing project folder…'
                : 'Analyzing HTML with the accessibility checker…'}
          </p>
        )}

        {analysisCancelled && !isAnalyzing && (
          <p className="empty-findings" role="status">
            The browser stopped waiting for the analysis response. The backend
            may have continued processing this request. No result was received;
            analyze again when ready.
          </p>
        )}

        {analysisError && (
          <p className="error-message" role="alert">
            <span aria-hidden="true">!</span>
            {analysisError}
          </p>
        )}

        {projectReportError && (
          <p className="error-message" role="alert">
            <span aria-hidden="true">!</span>
            {projectReportError}
          </p>
        )}

        {report && (
          <Suspense fallback={<div className="loading-placeholder">Loading analysis report…</div>}>
            <AnalysisReport
              report={report}
              advisoryReport={report.advisoryReport}
            />
          </Suspense>
        )}

        {sourceReport && (
          <Suspense fallback={<div className="loading-placeholder">Loading source report…</div>}>
            <SourceReport sourceReport={sourceReport} />
          </Suspense>
        )}

        <p className="visually-hidden" role="status" aria-live="polite">
          {announcement}
        </p>
      </section>

      <footer className="site-footer">
        <span>React Accessibility Checker</span>
        <span>Local file selection</span>
      </footer>
    </main>
  )
}

function mergeProjectManifests(
  localManifest: ProjectIntakeResponse | null,
  serverManifest: ProjectIntakeResponse,
): ProjectIntakeResponse {
  if (!localManifest) return serverManifest

  const filesByPath = new Map<string, ProjectFileManifest>()
  for (const file of localManifest.files) filesByPath.set(file.relativePath, file)
  for (const file of serverManifest.files) filesByPath.set(file.relativePath, file)

  return {
    ...serverManifest,
    completeness:
      localManifest.completeness === 'partial' || serverManifest.completeness === 'partial'
        ? 'partial'
        : 'complete',
    files: [...filesByPath.values()],
    counts: {
      selected: localManifest.counts.selected,
      accepted: serverManifest.counts.accepted,
      ignored: localManifest.counts.ignored + serverManifest.counts.ignored,
      rejected: localManifest.counts.rejected + serverManifest.counts.rejected,
      omitted: localManifest.counts.omitted + serverManifest.counts.omitted,
    },
    omissionReasons: [...new Set([...localManifest.omissionReasons, ...serverManifest.omissionReasons])],
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isAnalyzeIssue(value: unknown): value is { ruleId: string; level: string; message: string; path: string; snippet: string; help?: string } {
  return (
    isRecord(value) &&
    typeof value.ruleId === 'string' &&
    typeof value.level === 'string' &&
    typeof value.message === 'string' &&
    typeof value.path === 'string' &&
    typeof value.snippet === 'string' &&
    (value.help === undefined || typeof value.help === 'string')
  )
}

function isAnalyzeResponse(value: unknown): value is AnalyzeResponse {
  if (!isRecord(value) || !isRecord(value.summary)) {
    return false
  }

  const summary = value.summary
  const summaryKeys: (keyof AnalyzeResponse['summary'])[] = [
    'total',
    'violations',
    'potentialViolations',
    'recommendations',
    'potentialRecommendations',
    'manual',
  ]

  return (
    typeof value.filename === 'string' &&
    typeof value.analyzedAt === 'string' &&
    !Number.isNaN(Date.parse(value.analyzedAt)) &&
    summaryKeys.every(
      (key) =>
        typeof summary[key] === 'number' &&
        Number.isFinite(summary[key]),
    ) &&
    Array.isArray(value.issues) &&
    value.issues.every(isAnalyzeIssue) &&
    isAdvisoryReport(value.advisoryReport)
  )
}

function isSourceAnalyzeResponse(value: unknown): value is SourceAnalyzeResponse {
  if (!isRecord(value)) return false
  if (typeof value.filename !== 'string') return false
  if (typeof value.analyzedAt !== 'string') return false
  if (value.ibmStatus !== 'not_run_source_input') return false
  if (typeof value.ibmStatusNote !== 'string') return false
  if (!isRecord(value.sourceExtraction)) return false
  if (typeof value.sourceExtraction.totalTargets !== 'number') return false
  if (!isRecord(value.sourceExtraction.targetsByKind)) return false
  if (!Array.isArray(value.ruleCoverage)) return false
  if (!isAdvisoryReport(value.advisoryReport)) return false
  return true
}

function isAdvisoryReport(value: unknown): value is import('./types').AdvisoryReport {
  return (
    isRecord(value) &&
    ['not_run', 'queued', 'in_progress', 'completed', 'partial', 'failed'].includes(
      String(value.status),
    ) &&
    Array.isArray(value.models) &&
    value.models.every((m: unknown) => isRecord(m) && typeof m.providerId === 'string' && typeof m.modelId === 'string') &&
    Array.isArray(value.jobs) &&
    Array.isArray(value.assessmentGroups) &&
    Array.isArray(value.findings) &&
    (value.fixingPrompt === null || typeof value.fixingPrompt === 'string') &&
    typeof value.omittedJobCount === 'number' &&
    typeof value.omittedPromptFindingCount === 'number'
  )
}

export default App