import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useEffect, useState } from 'react'
import type { Plan } from '../model/plan'
import type { PlanAction } from '../model/planReducer'
import { analyzePlan } from '../pdf/render'
import { BlockRow } from './BlockRow'

interface Props {
  plan: Plan
  dispatch: (action: PlanAction) => void
}

export function BlockList({ plan, dispatch }: Props) {
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const [oversized, setOversized] = useState<string[]>([])

  useEffect(() => {
    let cancelled = false
    const t = window.setTimeout(() => {
      analyzePlan(plan).then((r) => !cancelled && setOversized(r.oversized), console.error)
    }, 500)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [plan])

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) dispatch({ type: 'moveBlock', activeId: String(active.id), overId: String(over.id) })
  }

  return (
    <section className="block-list">
      <div className="block-head">
        <span />
        <span>Zeit</span>
        <span>Ablauf</span>
        <span>Methodische Hinweise</span>
        <span />
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={plan.blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
          {plan.blocks.map((block) => (
            <BlockRow key={block.id} block={block} oversized={oversized.includes(block.id)} dispatch={dispatch} />
          ))}
        </SortableContext>
      </DndContext>
      <button className="add-block" onClick={() => dispatch({ type: 'addBlock' })}>
        + Block hinzufügen
      </button>
    </section>
  )
}
