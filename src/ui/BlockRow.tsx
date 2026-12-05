import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useState } from 'react'
import { DrawioModal } from '../drawio/DrawioModal'
import type { Block } from '../model/plan'
import type { PlanAction } from '../model/planReducer'

interface Props {
  block: Block
  oversized: boolean
  dispatch: (action: PlanAction) => void
}

export function BlockRow({ block, oversized, dispatch }: Props) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
  })
  const [drawing, setDrawing] = useState(false)
  const update = (patch: Partial<Omit<Block, 'id'>>) => dispatch({ type: 'updateBlock', id: block.id, patch })

  return (
    <div
      ref={setNodeRef}
      className={`block-row${isDragging ? ' dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button ref={setActivatorNodeRef} className="handle" aria-label="Block verschieben" {...attributes} {...listeners}>
        ⠿
      </button>
      <div className="col-zeit">
        <input
          type="number"
          min={0}
          aria-label="Minuten"
          value={block.minutes ?? ''}
          onChange={(e) => update({ minutes: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })}
        />
        <span>Min.</span>
      </div>
      <div className="col-ablauf">
        <input
          className="title"
          placeholder="Titel (z. B. Einführung)"
          value={block.title}
          onChange={(e) => update({ title: e.target.value })}
        />
        <textarea
          rows={4}
          placeholder={'- Punkt\n- Punkt'}
          value={block.ablauf}
          onChange={(e) => update({ ablauf: e.target.value })}
        />
        {oversized && <p className="warning">Block zu lang für eine Seite – wird im PDF aufgeteilt.</p>}
      </div>
      <div className="col-hinweise">
        <textarea
          rows={2}
          placeholder="Methodische Hinweise"
          value={block.hinweise}
          onChange={(e) => update({ hinweise: e.target.value })}
        />
        {block.drawing && <img className="drawing" src={block.drawing} alt="Skizze" onClick={() => setDrawing(true)} />}
        <div className="row-actions">
          <button onClick={() => setDrawing(true)}>{block.drawing ? 'Skizze bearbeiten' : 'Skizze hinzufügen'}</button>
          {block.drawing && <button onClick={() => update({ drawing: null })}>Skizze entfernen</button>}
        </div>
      </div>
      <button className="remove" aria-label="Block löschen" title="Block löschen" onClick={() => dispatch({ type: 'removeBlock', id: block.id })}>
        ✕
      </button>
      {drawing && (
        <DrawioModal initial={block.drawing} onSave={(xmlpng) => update({ drawing: xmlpng })} onClose={() => setDrawing(false)} />
      )}
    </div>
  )
}
