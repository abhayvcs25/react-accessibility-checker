import { type Mode } from '../types'

interface ModeSelectorProps {
  mode: Mode
  onModeChange: (mode: Mode) => void
}

export function ModeSelector({
  mode,
  onModeChange,
}: ModeSelectorProps) {
  const modes: Array<{ value: Mode; label: string }> = [
    { value: 'html', label: 'HTML Document (.html)' },
    { value: 'react', label: 'React Source (.jsx, .tsx)' },
    { value: 'project', label: 'React Project (folder)' },
  ]

  return (
    <div className="mode-selector" role="group" aria-label="Analysis mode">
      {modes.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          role="button"
          aria-pressed={mode === value}
          className={`mode-btn ${mode === value ? 'mode-btn-active' : ''}`}
          onClick={() => onModeChange(value)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}