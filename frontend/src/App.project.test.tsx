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

    expect(await screen.findByRole('heading', { name: 'Project analysis report' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'IBM Equal Access findings' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Model advice' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Rule coverage' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://localhost:3001/api/analyze-project')
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ method: 'POST' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Analyze project' })).toBeEnabled()
    })
  })
})
