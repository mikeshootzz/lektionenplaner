import { isAiSupported } from './ai/engine'
import { BlockList } from './ui/BlockList'
import { ChatBubble } from './ui/ChatBubble'
import { HeaderForm } from './ui/HeaderForm'
import { PlanBar } from './ui/PlanBar'
import { usePlanEditor } from './ui/usePlanEditor'

export default function App() {
  const editor = usePlanEditor()
  const { current } = editor
  if (!current) return <p className="loading">Lade…</p>

  return (
    <div className="app">
      <PlanBar
        plans={editor.plans}
        current={current}
        onOpen={(id) => void editor.open(id)}
        onCreate={() => void editor.create()}
        onDuplicate={() => void editor.duplicate()}
        onRemove={(id) => void editor.remove(id)}
        onImport={(file) => void editor.importFile(file)}
        onError={editor.setError}
        sync={editor.sync}
      />
      {editor.error && (
        <div className="error" role="alert">
          {editor.error}
          <button onClick={() => editor.setError(null)} aria-label="Meldung schliessen">
            ✕
          </button>
        </div>
      )}
      <main>
        <HeaderForm plan={current} dispatch={editor.dispatch} />
        <BlockList plan={current} dispatch={editor.dispatch} />
        <p className="note">
          {editor.sync.status === 'off' || editor.sync.status === 'loggedOut'
            ? 'Pläne werden nur in diesem Browser gespeichert. „Als Datei speichern“ für ein Backup.'
            : 'Pläne werden mit deinem Konto synchronisiert.'}
        </p>
      </main>
      {isAiSupported() && <ChatBubble onAccept={editor.createFrom} />}
    </div>
  )
}
