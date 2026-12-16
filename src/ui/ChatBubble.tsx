import { useEffect, useRef, useState } from 'react'
import { deleteModel, generatePlan, hasWebGPU, isModelCached, loadEngine, type ChatTurn } from '../ai/engine'
import type { GeneratedPlan } from '../ai/generated'

type Message = ChatTurn | { role: 'error'; text: string }
type Engine = Awaited<ReturnType<typeof loadEngine>>

function Preview({ plan, onAccept }: { plan: GeneratedPlan; onAccept: () => void }) {
  return (
    <div className="chat-msg chat-bot">
      <strong>{plan.thema || 'Ohne Thema'}</strong>
      {plan.zielsetzung && <p>{plan.zielsetzung}</p>}
      <ul>
        {plan.blocks.map((b, i) => (
          <li key={i}>{`${b.minutes}' ${b.title}`}</li>
        ))}
      </ul>
      <button className="primary" onClick={onAccept}>
        Übernehmen
      </button>
    </div>
  )
}

export function ChatBubble({ onAccept }: { onAccept: (g: GeneratedPlan) => Promise<void> | void }) {
  const [open, setOpen] = useState(false)
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'ready'>('idle')
  const [progress, setProgress] = useState({ progress: 0, text: '' })
  const [loadError, setLoadError] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [cached, setCached] = useState(false)
  const engine = useRef<Engine | null>(null)
  const controller = useRef<AbortController | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const fab = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  const accepting = useRef(false)

  useEffect(() => {
    if (open) {
      const target = ['textarea', '.chat-info button', '.chat-close']
        .map((sel) => panel.current?.querySelector<HTMLElement>(sel))
        .find(Boolean)
      target?.focus()
    }
    else if (wasOpen.current) fab.current?.focus()
    wasOpen.current = open
  }, [open, loadState])

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [messages, busy])

  useEffect(() => {
    if (open && hasWebGPU()) void isModelCached().then(setCached, () => setCached(false))
  }, [open])

  async function removeModel() {
    if (!window.confirm('KI-Modell (~3 GB) von diesem Gerät löschen? Deine Pläne bleiben erhalten.')) return
    controller.current?.abort()
    try {
      await engine.current?.unload()
      engine.current = null
      setLoadState('idle')
      await deleteModel()
      setCached(false)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
    }
  }

  async function load() {
    setLoadState('loading')
    setLoadError(null)
    try {
      engine.current = await loadEngine((p) => setProgress({ progress: p.progress, text: p.text }))
      setLoadState('ready')
      setCached(true)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
      setLoadState('idle')
    }
  }

  async function send() {
    const text = input.trim()
    if (!text || busy || !engine.current) return
    const history = [...messages.filter((m): m is ChatTurn => m.role !== 'error'), { role: 'user' as const, text }]
    setMessages((ms) => [...ms, { role: 'user', text }])
    setInput('')
    setBusy(true)
    const ctrl = new AbortController()
    controller.current = ctrl
    try {
      const plan = await generatePlan(engine.current, history, ctrl.signal)
      setMessages((ms) => [...ms, { role: 'assistant', plan }])
    } catch (e) {
      setMessages((ms) => [...ms, { role: 'error', text: e instanceof Error ? e.message : String(e) }])
    } finally {
      if (controller.current === ctrl) controller.current = null
      setBusy(false)
    }
  }

  function close() {
    controller.current?.abort()
    setOpen(false)
  }

  async function accept(plan: GeneratedPlan) {
    if (accepting.current) return
    accepting.current = true
    try {
      await onAccept(plan)
      close()
    } catch (e) {
      const text = `Plan konnte nicht gespeichert werden: ${e instanceof Error ? e.message : String(e)}`
      setMessages((ms) => [...ms, { role: 'error', text }])
    } finally {
      accepting.current = false
    }
  }

  if (!open) {
    return (
      <button ref={fab} className="chat-fab" aria-label="KI-Assistent öffnen" onClick={() => setOpen(true)}>
        <span aria-hidden="true">✦</span>
      </button>
    )
  }

  return (
    <section
      ref={panel}
      className="chat-panel"
      role="dialog"
      aria-label="KI-Assistent"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <header className="chat-head">
        <strong>KI-Assistent</strong>
        {cached && loadState !== 'loading' && (
          <button className="chat-delete" onClick={() => void removeModel()}>
            Modell löschen
          </button>
        )}
        <button className="chat-close" aria-label="KI-Assistent schliessen" onClick={close}>
          ✕
        </button>
      </header>

      {!hasWebGPU() ? (
        <p className="chat-info">
          Dein Browser unterstützt WebGPU nicht. Der KI-Assistent läuft in aktuellen Versionen von Chrome oder Edge.
        </p>
      ) : loadState !== 'ready' ? (
        <div className="chat-info">
          <p>
            Das KI-Modell (~3 GB) wird einmalig heruntergeladen und lokal gespeichert. Deine Eingaben verlassen das
            Gerät nicht.
          </p>
          {loadError && (
            <p className="chat-error" role="alert">
              Das Modell konnte nicht geladen werden: {loadError}
            </p>
          )}
          {loadState === 'loading' ? (
            <>
              <progress value={progress.progress} max={1} />
              <p className="chat-progress">{progress.text}</p>
            </>
          ) : (
            <button className="primary" onClick={() => void load()}>
              Modell laden
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="chat-list" ref={list}>
            {messages.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="chat-msg chat-user">
                  {m.text}
                </div>
              ) : m.role === 'assistant' ? (
                <Preview key={i} plan={m.plan} onAccept={() => void accept(m.plan)} />
              ) : (
                <div key={i} className="chat-msg chat-error" role="alert">
                  {m.text}
                </div>
              ),
            )}
            {busy && (
              <div className="chat-msg chat-bot chat-busy" role="status">
                Plan wird erstellt…
                <button onClick={() => controller.current?.abort()}>Stopp</button>
              </div>
            )}
          </div>
          <div className="chat-input">
            <textarea
              rows={3}
              value={input}
              disabled={busy}
              placeholder="z. B. 45 min Druckverband, 16 Rekr, Einstieg mit Fallbeispiel, 4 Schritte …"
              aria-label="Beschreibung der Lektion"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <button className="primary" disabled={busy || !input.trim()} onClick={() => void send()}>
              Senden
            </button>
          </div>
          <p className="chat-hint">Je genauer du Inhalt und Ablauf beschreibst, desto besser. Inhalt immer prüfen.</p>
        </>
      )}
    </section>
  )
}
