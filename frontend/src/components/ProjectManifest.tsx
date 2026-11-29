import { formatFileSize } from '../utils'
import { type ProjectIntakeResponse, type ProjectFileManifest, type ProjectIndex } from '../types'

interface ProjectManifestProps {
  manifest: ProjectIntakeResponse
  index?: ProjectIndex | null
}

export function ProjectManifest({ manifest, index }: ProjectManifestProps) {
  const parsedCount = index?.files.filter((f) => f.status === 'parsed').length ?? 0
  const unresolvedCount = index?.imports.filter((e) => e.status === 'unresolved' || e.status === 'ambiguous').length ?? 0
  const cycleCount = index?.imports.filter((e) => e.cycle).length ?? 0

  return (
    <div className="project-manifest-summary">
      <div className="manifest-counts">
        <div className="count-item">
          <span className="count-label">Selected</span>
          <span className="count-value">{manifest.counts.selected}</span>
        </div>
        <div className="count-item">
          <span className="count-label">Accepted</span>
          <span className="count-value accepted">{manifest.counts.accepted}</span>
        </div>
        <div className="count-item">
          <span className="count-label">Ignored</span>
          <span className="count-value ignored">{manifest.counts.ignored}</span>
        </div>
        <div className="count-item">
          <span className="count-label">Rejected</span>
          <span className="count-value rejected">{manifest.counts.rejected}</span>
        </div>
        <div className="count-item">
          <span className="count-label">Omitted</span>
          <span className="count-value omitted">{manifest.counts.omitted}</span>
        </div>
      </div>
      {manifest.snapshotId && (
        <p className="partial-notice" style={{ borderColor: 'var(--design-color-border)', background: 'var(--design-color-surface-subtle)', color: 'var(--design-color-ink)', wordBreak: 'break-all' }}>
          Snapshot ID: <code>{manifest.snapshotId}</code>
        </p>
      )}
      {manifest.completeness === 'partial' && manifest.omissionReasons.length > 0 && (
        <p className="partial-notice">
          Incomplete: {manifest.omissionReasons.join(', ')}
        </p>
      )}
      {index && (
        <div className="project-index-summary">
          <h4>Cross-file index ({index.completeness})</h4>
          <p className="picker-copy">
            Parsed: {parsedCount} &middot; Imports: {index.imports.length} ({unresolvedCount} unresolved, {index.externalImportCount} external, {cycleCount} cyclic) &middot; Alias config: {index.aliasConfig} &middot; Component refs: {index.componentReferences.length} &middot; JSX targets: {index.targets.length} &middot; Route candidates: {index.routeCandidates.length}
          </p>
          {index.parseErrors.length > 0 && (
            <p className="partial-notice">
              Parse errors ({index.parseErrors.length}): {index.parseErrors.map((e) => e.file).join(', ')}
            </p>
          )}
        </div>
      )}
      <details className="manifest-file-list">
        <summary>File list ({manifest.files.length})</summary>
        <ul className="file-list">
          {manifest.files.map((file: ProjectFileManifest, index: number) => (
            <li key={index} className={`file-list-item ${file.status}`}>
              <code>{file.relativePath}</code>
              <span className="file-status">{file.status}</span>
              {file.reason && <span className="file-reason">({file.reason})</span>}
              <span className="file-size">{formatFileSize(file.byteLength)}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}