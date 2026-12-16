import { useRef, useState } from 'react'
import type { Plan } from '../model/plan'
import { serializePlan } from '../model/planFile'
import { pdfFileName, renderPlanPdf } from '../pdf/render'
import { download } from './download'
import { ThemeToggle } from './ThemeToggle'
import { planLabel } from './usePlanEditor'

interface Props {
  plans: Plan[]
  current: Plan
  onOpen: (id: string) => void
  onCreate: () => void
  onDuplicate: () => void
  onRemove: (id: string) => void
  onImport: (file: File) => void
  onError: (message: string) => void
}

const dateFormat = new Intl.DateTimeFormat('de-CH', { dateStyle: 'short' })

function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : ` · ${dateFormat.format(date)}`
}

export function PlanBar({ plans, current, onOpen, onCreate, onDuplicate, onRemove, onImport, onError }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const exportJson = () => {
    const name = pdfFileName(current).replace(/\.pdf$/, '.json')
    download(serializePlan(current), name, 'application/json')
  }

  const exportPdf = async () => {
    setBusy(true)
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}vorlage.pdf`)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const bytes = await renderPlanPdf(current, new Uint8Array(await response.arrayBuffer()))
      download(bytes as BlobPart, pdfFileName(current), 'application/pdf')
    } catch (e) {
      console.error(e)
      onError('Das PDF konnte nicht erstellt werden.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <header className="plan-bar">
      <strong className="brand">
        <span className="brand-mark" aria-hidden="true">L</span>
        Lektionenplaner
      </strong>
      <select className="plan-select" value={current.id} onChange={(e) => onOpen(e.target.value)} aria-label="Plan auswählen">
        {plans.map((p) => (
          <option key={p.id} value={p.id}>
            {planLabel(p)}
            {formatDate(p.updatedAt)}
          </option>
        ))}
      </select>
      <div className="plan-actions">
        <div className="btn-group">
          <button onClick={onCreate}>Neu</button>
          <button onClick={onDuplicate}>Duplizieren</button>
          <button onClick={() => onRemove(current.id)}>Löschen</button>
        </div>
        <div className="btn-group">
          <button onClick={exportJson}>Als Datei speichern</button>
          <button onClick={() => fileInput.current?.click()}>Datei öffnen</button>
        </div>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onImport(file)
          e.target.value = ''
        }}
      />
      <ThemeToggle />
      <button className="primary pdf" onClick={exportPdf} disabled={busy}>
        {busy ? 'Erstelle…' : 'PDF erstellen'}
      </button>
    </header>
  )
}
