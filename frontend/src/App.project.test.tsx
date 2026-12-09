import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'

function projectResponse() {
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
      projectLabel: 'demo',
      completeness: 'complete',
      files: [{ relativePath: 'demo/src/App.tsx', status: 'accepted', byteLength: 30, reason: null }],
      counts: { selected: 1, accepted: 1, ignored: 0, rejected: 0, omitted: 0 },
      omissionReasons: [],
    },
    index: {
      snapshotId: 'snapshot-1',
      completeness: 'complete',
      files: [{ relativePath: 'demo/src/App.tsx', status: 'parsed', reason: null }],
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
        id: 'demo/src/App.tsx',
        file: 'demo/src/App.tsx',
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
      scheduledUnitCount: 0,
      notAssessedCount: 0,
      reasons: ['No applicable targets in project'],
    })),
    candidateGroups: [],
    budget: { maxUnits: 20, scheduledCount: 0, notAssessedCount: 0 },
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

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('project analysis flow', () => {
  it('uploads the selected folder to project analysis and renders separate report sections', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => projectResponse(),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'React Project (folder)' }))
    const folderInput = await screen.findByLabelText('React project folder')
    const file = new File(['export const App = () => <main />'], 'App.tsx', {
      type: 'text/plain',
    })
    Object.defineProperty(file, 'webkitRelativePath', {
      value: 'demo/src/App.tsx',
    })
    fireEvent.change(folderInput, { target: { files: [file] } })

    const analyzeButton = await screen.findByRole('button', { name: 'Analyze project' })
    expect(analyzeButton).toBeEnabled()
    fireEvent.click(analyzeButton)

    expect(await screen.findByRole(
      'heading',
      { name: 'Project analysis report' },
      { timeout: 5000 },
    )).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'IBM Equal Access findings' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'IBM Static Analysis Summary' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Model advice' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'AI Contextual Review Summary' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Project fixing prompt' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Rule coverage' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://localhost:3001/api/analyze-project')
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ method: 'POST' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Analyze project' })).toBeEnabled()
    })
  })

  it('polls persisted artifact/target progress and renders a partial distributed report', async () => {
      const accepted = {
        analysisId: 'analysis-2',
        statusUrl: '/api/analyses/analysis-2/status',
        reportUrl: '/api/analyses/analysis-2/report',
      }
      const status = {
        analysisId: 'analysis-2',
        status: 'partial',
        aiRunRequested: false,
        phase: 'completed',
        counts: {
          ibm: { total: 2, queued: 0, running: 0, completed: 1, failed: 1, skipped: 0 },
          ai: { total: 0, queued: 0, running: 0, completed: 0, failed: 0, insufficientContext: 0 },
        },
        targets: {
          extracted: 2,
          eligible: 1,
          completed: 0,
          skipped: 1,
          insufficientContext: 0,
          technicallyFailed: 0,
          ceiling: 100,
        },
        createdAt: 1,
        updatedAt: 2,
        completedAt: 2,
      }
      const fetchMock = vi.fn().mockImplementation((url: string) => {
        if (url.endsWith('/api/analyze-project')) {
          return Promise.resolve({
            ok: true,
            status: 202,
            json: async () => accepted,
          })
        }
        if (url.endsWith('/status')) {
          return Promise.resolve({ ok: true, status: 200, json: async () => status })
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => projectResponse(),
        })
      })
      vi.stubGlobal('fetch', fetchMock)
      render(<App />)

      fireEvent.click(screen.getByRole('button', { name: 'React Project (folder)' }))
      const folderInput = await screen.findByLabelText('React project folder')
      const file = new File(['export const App = () => <main />'], 'App.tsx', {
        type: 'text/plain',
      })
      Object.defineProperty(file, 'webkitRelativePath', { value: 'demo/src/App.tsx' })
      fireEvent.change(folderInput, { target: { files: [file] } })
      fireEvent.click(await screen.findByRole('button', { name: 'Analyze project' }))

      expect(await screen.findByRole('heading', { name: 'Project analysis report' })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Distributed analysis: partial' })).toBeInTheDocument()
      expect(screen.getByText(/1 completed; 1 failed; 0 queued; 0 running/)).toBeInTheDocument()
      expect(screen.getByText(/Targets: 2 extracted; 1 eligible; 0 completed; 1 not queued/)).toBeInTheDocument()
      expect(screen.getByText('No jobs were queued.')).toBeInTheDocument()
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })

  it('does not present an incomplete distributed final response as a completed report', async () => {
      const fetchMock = vi.fn().mockImplementation((url: string) => {
        if (url.endsWith('/api/analyze-project')) {
          return Promise.resolve({
            ok: true,
            status: 202,
            json: async () => ({
              analysisId: 'analysis-bad',
              statusUrl: '/api/analyses/analysis-bad/status',
              reportUrl: '/api/analyses/analysis-bad/report',
            }),
          })
        }
        if (url.endsWith('/status')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              analysisId: 'analysis-bad',
              status: 'succeeded',
              aiRunRequested: false,
              phase: 'completed',
              counts: {
                ibm: { total: 0, queued: 0, running: 0, completed: 0, failed: 0, skipped: 0 },
                ai: { total: 0, queued: 0, running: 0, completed: 0, failed: 0, insufficientContext: 0 },
              },
              targets: {
                extracted: 0,
                eligible: 0,
                completed: 0,
                skipped: 0,
                insufficientContext: 0,
                technicallyFailed: 0,
                ceiling: 100,
              },
              createdAt: 1,
              updatedAt: 2,
              completedAt: 2,
            }),
          })
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ ibm: {} }) })
      })
      vi.stubGlobal('fetch', fetchMock)
      render(<App />)

      fireEvent.click(screen.getByRole('button', { name: 'React Project (folder)' }))
      const folderInput = await screen.findByLabelText('React project folder')
      const file = new File(['export const App = () => <main />'], 'App.tsx', {
        type: 'text/plain',
      })
      Object.defineProperty(file, 'webkitRelativePath', { value: 'demo/src/App.tsx' })
      fireEvent.change(folderInput, { target: { files: [file] } })
      fireEvent.click(await screen.findByRole('button', { name: 'Analyze project' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The final distributed report is incomplete and cannot be treated as complete.',
      )
      expect(screen.queryByRole('heading', { name: 'Project analysis report' })).not.toBeInTheDocument()
  })

  it('shows zero eligible AI targets without implying any advisory work ran', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith('/api/analyze-project')) {
        return Promise.resolve({
          ok: true,
          status: 202,
          json: async () => ({
            analysisId: 'analysis-empty',
            statusUrl: '/api/analyses/analysis-empty/status',
            reportUrl: '/api/analyses/analysis-empty/report',
          }),
        })
      }
      if (url.endsWith('/status')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            analysisId: 'analysis-empty',
            status: 'succeeded',
            aiRunRequested: false,
            phase: 'completed',
            counts: {
              ibm: { total: 1, queued: 0, running: 0, completed: 1, failed: 0, skipped: 0 },
              ai: { total: 0, queued: 0, running: 0, completed: 0, failed: 0, insufficientContext: 0 },
            },
            targets: {
              extracted: 0,
              eligible: 0,
              completed: 0,
              skipped: 0,
              insufficientContext: 0,
              technicallyFailed: 0,
              ceiling: 100,
            },
            createdAt: 1,
            updatedAt: 2,
            completedAt: 2,
          }),
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => projectResponse() })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'React Project (folder)' }))
    const folderInput = await screen.findByLabelText('React project folder')
    const file = new File(['export const App = () => <main />'], 'App.tsx', {
      type: 'text/plain',
    })
    Object.defineProperty(file, 'webkitRelativePath', { value: 'demo/src/App.tsx' })
    fireEvent.change(folderInput, { target: { files: [file] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Analyze project' }))

    expect(await screen.findByRole('heading', { name: 'Project analysis report' })).toBeInTheDocument()
    expect(screen.getByText(/Targets: 0 extracted; 0 eligible; 0 completed; 0 not queued/)).toBeInTheDocument()
    expect(screen.getByText('No jobs were queued.')).toBeInTheDocument()
  })

  it('starts AI review on demand and fetches a fix prompt', async () => {
    const accepted = {
      analysisId: 'analysis-staged',
      statusUrl: '/api/analyses/analysis-staged/status',
      reportUrl: '/api/analyses/analysis-staged/report',
    }
    const status = (aiRunRequested: boolean) => ({
      analysisId: accepted.analysisId,
      status: 'succeeded',
      aiRunRequested,
      phase: 'completed',
      counts: {
        ibm: { total: 1, queued: 0, running: 0, completed: 1, failed: 0, skipped: 0 },
        ai: { total: 0, queued: 0, running: 0, completed: 0, failed: 0, insufficientContext: 0 },
      },
      targets: {
        extracted: 4,
        eligible: 3,
        completed: 0,
        skipped: 0,
        insufficientContext: 0,
        technicallyFailed: 0,
        ceiling: 100,
      },
      createdAt: 1,
      updatedAt: 2,
      completedAt: 2,
    })
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith('/api/analyze-project')) {
        return Promise.resolve({
          ok: true,
          status: 202,
          json: async () => accepted,
        })
      }
      if (url.endsWith('/run-ai')) {
        return Promise.resolve({
          ok: true,
          status: 202,
          json: async () => ({
            analysisId: accepted.analysisId,
            status: status(true),
            message: 'AI contextual assessment has been requested.',
          }),
        })
      }
      if (url.endsWith('/fix-prompt')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            analysisId: accepted.analysisId,
            prompt: 'Fix the labeled control in demo/src/App.tsx:12.',
            source: 'deterministic',
          }),
        })
      }
      if (url.endsWith('/status')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => status(url.includes('/run-ai') || fetchMock.mock.calls.some(
            ([calledUrl, calledOptions]) =>
              String(calledUrl).endsWith('/run-ai') && calledOptions?.method === 'POST',
          )),
        })
      }
      if (String(url).endsWith('/report')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => projectResponse(),
        })
      }
      return Promise.resolve({ ok: false, status: 404, json: async () => ({ error: 'Not found' }) })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'React Project (folder)' }))
    const folderInput = await screen.findByLabelText('React project folder')
    const file = new File(['export const App = () => <main />'], 'App.tsx', {
      type: 'text/plain',
    })
    Object.defineProperty(file, 'webkitRelativePath', { value: 'demo/src/App.tsx' })
    fireEvent.change(folderInput, { target: { files: [file] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Analyze project' }))

    expect(await screen.findByRole('button', { name: 'Generate AI Assessed Report' })).toBeEnabled()
    expect(screen.getByText('3 eligible targets ready for review.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Generate AI Assessed Report' }))
    expect(await screen.findByRole('button', { name: 'AI assessment requested' })).toBeDisabled()

    fireEvent.click(await screen.findByRole('button', { name: 'Get Fix Prompt' }))
    expect(await screen.findByText('Fix the labeled control in demo/src/App.tsx:12.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy Prompt' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Regenerate Fix Prompt' })).toBeInTheDocument()

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/analyses/analysis-staged/run-ai',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/analyses/analysis-staged/fix-prompt',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(fetchMock.mock.calls.some(([, options]) =>
      options?.body instanceof FormData && options.body.get('runAi') === 'false',
    )).toBe(true)
  })
})
