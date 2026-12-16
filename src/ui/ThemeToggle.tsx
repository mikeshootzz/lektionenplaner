import { useState } from 'react'

// Keep in sync with the inline script in index.html, which applies the stored theme before first paint.
const KEY = 'theme'
const MODES = ['system', 'light', 'dark'] as const
type Mode = (typeof MODES)[number]

const LABELS: Record<Mode, { icon: string; text: string }> = {
  system: { icon: '◐', text: 'Automatisch' },
  light: { icon: '☀', text: 'Hell' },
  dark: { icon: '☾', text: 'Dunkel' },
}

function stored(): Mode {
  const value = localStorage.getItem(KEY)
  return MODES.includes(value as Mode) ? (value as Mode) : 'system'
}

export function ThemeToggle() {
  const [mode, setMode] = useState(stored)

  const cycle = () => {
    const next = MODES[(MODES.indexOf(mode) + 1) % MODES.length]
    if (next === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, next)
    // empty string falls back to `color-scheme: light dark` from the stylesheet, i.e. the OS setting
    document.documentElement.style.colorScheme = next === 'system' ? '' : next
    setMode(next)
  }

  const label = `Farbschema: ${LABELS[mode].text}`
  return (
    <button className="theme-toggle" onClick={cycle} aria-label={label} title={label}>
      {LABELS[mode].icon}
    </button>
  )
}
