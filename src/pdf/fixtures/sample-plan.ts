import type { Plan } from '../../model/plan'

// 200x150 px PNG: frame, diagonal and a filled square
export const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMgAAACWCAIAAAAUvlBOAAACEUlEQVR42u3cMQ6CUBQFUfa/abXHWBjHcMOZlgLy3il+ARyHJEk69ZC+6j0mtpTAOl8zKf0MFluqYLGlChZeCmGxpQoWW6pg4aUQFluqYLGlChZeCmGxpQoWW6pg4aUQFluqYLGlChZeCmGxBVb4OjJbYIUC8AKr2j1bYB1/uJO5g4WXFmCxBRZbWoOFF1hsaRAWW2DhpUFYbIHFltZg4QUWWxqExRZYeGkQFltgsaU1WB94+V00WIktsMBKbIEFVvzcYIF1fVtk3BdWaouMW8NyxgILLLDAAgsssMACCyywBBZYYIEFFlgCCyywwAILLIEFFlhggQWWwAILLLDAAktggQXWpWGxBZZvdcBag4UXWL/HxNatYf1tOqYBFl5gsQWWSRkRWHiBxRZYYgssvMBiCyyxBRZeYLEFltgCCy+w2AJLbIGFF1hsgSW2wMILLLbAEltg4QUWW2CJLbDwAostsMQWWHiBxdbyLsBiCyy8wNLNbYHFFlh47SwILLbAYmtnTWDhBZZ2bIHFFlja4QUWW2BpxxZYeIGlHVtgsQWWdniBxRZY2rEFFl5gaccWWGyBpR1eYLEFlnZsgYVXsnSw2Er2DhZbyerBUsILLCW2wFJiCywlvMBSYgssJbbAUsILLCW2wFJiCywlvMBSYgssJbbAUsILLCW2wFJiCywlvMBSYgssJbbAUsVLkiS9egLbpKdedf/0rwAAAABJRU5ErkJggg=='

/** Generic demo plan (invented content) used for render tests and scripts/render-sample.ts. */
export function samplePlan(): Plan {
  return {
    schemaVersion: 1,
    id: 'sample',
    updatedAt: '2026-12-05T10:00:00.000Z',
    thema: 'Kartenlesen',
    ortDatumZeit: 'Theoriesaal\n01.01.27 0800',
    dauer: null,
    zielsetzung: 'Jeder Tn kann seinen Standort auf der Karte bestimmen und eine Marschrichtung mit dem Kompass festlegen',
    teilnehmer: '12 Tn',
    material: '12 Karten 1:25 000, 12 Kompasse, Flipchart',
    blocks: [
      { id: 'b1', minutes: 5, title: 'Einführung', ablauf: 'Thema und Ziel nennen\nWozu brauchen wir das?\n- Orientierung im Gelände\n- Verschiebungen planen', hinweise: '', drawing: SAMPLE_PNG },
      { id: 'b2', minutes: 5, title: 'Grundlagen', ablauf: '- Massstab und Legende\n- Koordinaten lesen\n- Nordrichtung bestimmen', hinweise: 'Karte am Flipchart zeigen → Bezug zum Gelände', drawing: null },
      { id: 'b3', minutes: 5, title: 'Vormachen', ablauf: '- Karte einnorden\n- Standort bestimmen\n- Azimut ablesen\n- Marschrichtung festlegen', hinweise: '', drawing: SAMPLE_PNG },
      { id: 'b4', minutes: 10, title: 'Üben', ablauf: '- Zweiergruppen bilden\n- Einer bestimmt, der andere kontrolliert\n- Drei Punkte anpeilen → Resultate vergleichen\n- Rollen wechseln', hinweise: 'Gruppen im Halbkreis\nAufstellung:', drawing: SAMPLE_PNG },
      { id: 'b5', minutes: 5, title: 'Reflektieren', ablauf: '- Tn fragen, was schwierig war\n- Zusammenfassung', hinweise: 'Selbstreflexion der Tn', drawing: null },
    ],
  }
}
