import { useEffect, useRef } from 'react'
import { DRAWIO_ORIGIN, DRAWIO_URL, handleDrawioMessage } from './protocol'

interface Props {
  initial: string | null
  onSave: (xmlpng: string) => void
  onClose: () => void
}

export function DrawioModal({ initial, onSave, onClose }: Props) {
  const frame = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const target = frame.current?.contentWindow
      if (event.origin !== DRAWIO_ORIGIN || !target || event.source !== target) return
      const outcome = handleDrawioMessage(event.data, initial)
      if (outcome.send) target.postMessage(JSON.stringify(outcome.send), DRAWIO_ORIGIN)
      if (outcome.result) onSave(outcome.result)
      if (outcome.close) onClose()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [initial, onSave, onClose])

  return (
    <div className="drawio-overlay">
      <div className="drawio-bar">
        <span>Skizze bearbeiten – mit „Speichern und beenden“ übernehmen</span>
        <button onClick={onClose}>Abbrechen</button>
      </div>
      <iframe ref={frame} className="drawio-frame" src={DRAWIO_URL} title="Skizze bearbeiten" />
    </div>
  )
}
