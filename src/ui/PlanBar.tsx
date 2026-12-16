import { useRef, useState } from 'react'
import type { Plan } from '../model/plan'
import { serializePlan } from '../model/planFile'
import { pdfFileName, renderPlanPdf } from '../pdf/render'
import { getFeedUrl, putBook } from '../sync/api'
import type { SyncHandle } from '../sync/useSync'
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
  sync: SyncHandle
}

const STATUS_LABEL = {
  syncing: 'Synchronisiere …',
  synced: 'Synchronisiert',
  offline: 'Offline',
  error: 'Sync-Fehler',
} as const

async function copyFeedUrl(rotate: boolean) {
  if (rotate && !window.confirm('Der alte E-Reader-Link funktioniert danach nicht mehr. Fortfahren?')) return
  try {
    await navigator.clipboard.writeText(await getFeedUrl(rotate))
    window.alert('E-Reader-Link kopiert.')
  } catch (e) {
    window.alert(`E-Reader-Link nicht verfügbar: ${e instanceof Error ? e.message : String(e)}`)
  }
}

const isSignedIn = (sync: SyncHandle) => sync.status !== 'off' && sync.status !== 'loggedOut' && sync.userName !== null

// Logged in: name + status open a small menu with Abmelden; otherwise just the login button.
function Account({ sync }: { sync: SyncHandle }) {
  if (sync.status === 'off') return null
  if (sync.status === 'loggedOut' || sync.userName === null) return <button onClick={() => sync.login()}>Anmelden</button>
  return (
    <>
      <button className="menu-trigger" popoverTarget="account-menu" aria-label="Konto">
        <span className="account-info">
          <span className="account-name">{sync.userName}</span>
          <span className={`sync-status ${sync.status}`} role="status" title={sync.status === 'error' ? (sync.error ?? undefined) : undefined}>
            {STATUS_LABEL[sync.status]}
          </span>
        </span>
      </button>
      <div id="account-menu" popover="auto" className="menu">
        <button className="menu-item" popoverTarget="account-menu" popoverTargetAction="hide" onClick={() => void copyFeedUrl(false)}>
          E-Reader-Link kopieren
        </button>
        <button className="menu-item" popoverTarget="account-menu" popoverTargetAction="hide" onClick={() => void copyFeedUrl(true)}>
          Neuen E-Reader-Link erstellen
        </button>
        <hr />
        <button className="menu-item" onClick={() => void sync.logout()}>
          Abmelden
        </button>
      </div>
    </>
  )
}

const dateFormat = new Intl.DateTimeFormat('de-CH', { dateStyle: 'short' })

function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date)
}

export function PlanBar({ plans, current, onOpen, onCreate, onDuplicate, onRemove, onImport, onError, sync }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const menu = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const needle = query.trim().toLowerCase()
  const matches = needle ? plans.filter((p) => planLabel(p).toLowerCase().includes(needle)) : plans

  const pick = (id: string) => {
    onOpen(id)
    menu.current?.hidePopover()
  }

  const exportJson = () => {
    const name = pdfFileName(current).replace(/\.pdf$/, '.json')
    download(serializePlan(current), name, 'application/json')
  }

  const buildPdf = async (): Promise<Uint8Array> => {
    const response = await fetch(`${import.meta.env.BASE_URL}vorlage.pdf`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return renderPlanPdf(current, new Uint8Array(await response.arrayBuffer()))
  }

  const exportPdf = async () => {
    setBusy(true)
    try {
      download((await buildPdf()) as BlobPart, pdfFileName(current), 'application/pdf')
    } catch (e) {
      console.error(e)
      onError('Das PDF konnte nicht erstellt werden.')
    } finally {
      setBusy(false)
    }
  }

  const sendToReader = async () => {
    setBusy(true)
    try {
      await putBook(current.id, pdfFileName(current).replace(/\.pdf$/, ''), await buildPdf())
      window.alert('An E-Reader gesendet.')
    } catch (e) {
      console.error(e)
      onError('Senden an den E-Reader fehlgeschlagen.')
    } finally {
      setBusy(false)
    }
  }

  // ponytail: native popover menus, no positioning lib; anchor CSS places them under their trigger
  const item = (label: string, onClick: () => void) => (
    <button className="menu-item" popoverTarget="plan-menu" popoverTargetAction="hide" onClick={onClick}>
      {label}
    </button>
  )

  return (
    <header className="plan-bar">
      <strong className="brand">
        <span className="brand-mark" aria-hidden="true">L</span>
        <span className="brand-name">Lektionenplaner</span>
      </strong>
      <button className="plan-trigger" popoverTarget="plan-menu" aria-label="Plan auswählen">
        <span className="plan-trigger-label">{planLabel(current)}</span>
        <span aria-hidden="true">▾</span>
      </button>
      <div
        id="plan-menu"
        ref={menu}
        popover="auto"
        className="menu"
        onToggle={(e) => {
          if ((e.nativeEvent as ToggleEvent).newState !== 'open') return
          setQuery('')
          search.current?.focus()
        }}
      >
        <input
          ref={search}
          type="search"
          className="menu-search"
          placeholder="Plan suchen …"
          aria-label="Plan suchen"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches[0]) pick(matches[0].id)
          }}
        />
        <div className="menu-list" role="list">
          {matches.length === 0 && <p className="menu-empty">Kein Plan gefunden</p>}
          {matches.map((p) => (
            <button
              key={p.id}
              role="listitem"
              className={`menu-item plan-item${p.id === current.id ? ' current' : ''}`}
              aria-current={p.id === current.id || undefined}
              onClick={() => pick(p.id)}
            >
              <span className="plan-item-label">{planLabel(p)}</span>
              <span className="plan-item-date">{formatDate(p.updatedAt)}</span>
            </button>
          ))}
        </div>
        <hr />
        {item('Neuer Plan', onCreate)}
        {item('Duplizieren', onDuplicate)}
        {item('Löschen', () => onRemove(current.id))}
        <hr />
        {item('Als Datei speichern', exportJson)}
        <button className="menu-item" popoverTarget="plan-menu" popoverTargetAction="hide" onClick={() => fileInput.current?.click()}>
          Datei öffnen …
        </button>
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
      <span className="bar-spacer" />
      <Account sync={sync} />
      <ThemeToggle />
      {isSignedIn(sync) && (
        <button className="pdf" onClick={sendToReader} disabled={busy}>
          An E-Reader senden
        </button>
      )}
      <button className="primary pdf" onClick={exportPdf} disabled={busy}>
        {busy ? 'Erstelle…' : 'PDF erstellen'}
      </button>
    </header>
  )
}
