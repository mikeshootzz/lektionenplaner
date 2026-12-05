import { autoDauer, type Plan } from '../model/plan'
import type { HeaderFieldName, PlanAction } from '../model/planReducer'

interface Props {
  plan: Plan
  dispatch: (action: PlanAction) => void
}

export function HeaderForm({ plan, dispatch }: Props) {
  const set = (field: HeaderFieldName) => (e: { target: { value: string } }) =>
    dispatch({ type: 'setField', field, value: e.target.value })

  return (
    <section className="header-form">
      <label className="span-2">
        Thema
        <input value={plan.thema} onChange={set('thema')} />
      </label>
      <label>
        Ausbildungsort, Datum, Zeit
        <textarea rows={2} value={plan.ortDatumZeit} onChange={set('ortDatumZeit')} />
      </label>
      <label>
        Dauer
        <input
          value={plan.dauer ?? ''}
          placeholder={autoDauer(plan) ? `${autoDauer(plan)} (automatisch)` : 'automatisch'}
          onChange={(e) => dispatch({ type: 'setField', field: 'dauer', value: e.target.value || null })}
        />
      </label>
      <label className="span-2">
        Zielsetzung
        <textarea rows={2} value={plan.zielsetzung} onChange={set('zielsetzung')} />
      </label>
      <label>
        Teilnehmer
        <textarea rows={2} value={plan.teilnehmer} onChange={set('teilnehmer')} />
      </label>
      <label>
        Ausrüstung, Material
        <textarea rows={2} value={plan.material} onChange={set('material')} />
      </label>
    </section>
  )
}
