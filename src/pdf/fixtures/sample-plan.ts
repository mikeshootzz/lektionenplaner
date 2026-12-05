import type { Plan } from '../../model/plan'

// 200x150 px PNG: frame, diagonal and a filled square
export const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMgAAACWCAIAAAAUvlBOAAACEUlEQVR42u3cMQ6CUBQFUfa/abXHWBjHcMOZlgLy3il+ARyHJEk69ZC+6j0mtpTAOl8zKf0MFluqYLGlChZeCmGxpQoWW6pg4aUQFluqYLGlChZeCmGxpQoWW6pg4aUQFluqYLGlChZeCmGxBVb4OjJbYIUC8AKr2j1bYB1/uJO5g4WXFmCxBRZbWoOFF1hsaRAWW2DhpUFYbIHFltZg4QUWWxqExRZYeGkQFltgsaU1WB94+V00WIktsMBKbIEFVvzcYIF1fVtk3BdWaouMW8NyxgILLLDAAgsssMACCyywBBZYYIEFFlgCCyywwAILLIEFFlhggQWWwAILLLDAAktggQXWpWGxBZZvdcBag4UXWL/HxNatYf1tOqYBFl5gsQWWSRkRWHiBxRZYYgssvMBiCyyxBRZeYLEFltgCCy+w2AJLbIGFF1hsgSW2wMILLLbAEltg4QUWW2CJLbDwAostsMQWWHiBxdbyLsBiCyy8wNLNbYHFFlh47SwILLbAYmtnTWDhBZZ2bIHFFlja4QUWW2BpxxZYeIGlHVtgsQWWdniBxRZY2rEFFl5gaccWWGyBpR1eYLEFlnZsgYVXsnSw2Er2DhZbyerBUsILLCW2wFJiCywlvMBSYgssJbbAUsILLCW2wFJiCywlvMBSYgssJbbAUsILLCW2wFJiCywlvMBSYgssJbbAUsVLkiS9egLbpKdedf/0rwAAAABJRU5ErkJggg=='

export function samplePlan(): Plan {
  return {
    schemaVersion: 1,
    id: 'sample',
    updatedAt: '2026-12-05T10:00:00.000Z',
    thema: 'A7, Ventilator',
    ortDatumZeit: 'KD GR 1\n07.12.26 1700',
    dauer: null,
    zielsetzung: 'Jeder Tn gewinnt Vertrauen in den Schussablauf ohne die Schussbewegung zu kompensieren oder "erzwingen" zu wollen',
    teilnehmer: '11 AdA',
    material: '4 Schiessfahne, 1x Hülsensack, 70x 5.6 mm Sgi Mun',
    blocks: [
      { id: 'b1', minutes: 5, title: 'Einführung', ablauf: 'Thema, Ziel nennen (PZZA)\nÜbung bewirkt:\n- Beibringen, dass sich Visierbild bewegt\n- Konzentration auf Abzugstechnik', hinweise: '', drawing: SAMPLE_PNG },
      { id: 'b2', minutes: 5, title: 'Problem zeigen', ablauf: '- Schuss in die 4 Ecken y Zone\n- Zu schnell / unsauber abziehen\n- Zeigen, dass man so nicht sauber trifft', hinweise: 'Wirkung der Übung demonstrieren → Bezug ziehen', drawing: null },
      { id: 'b3', minutes: 5, title: 'Vormachen', ablauf: '- Kontaktstellung\n- Stehend frei\n- 10 m, 5x1, x Zone\n- Kreisbewegung in der x Zone\n- 1x Schuss, muss treffen', hinweise: '', drawing: SAMPLE_PNG },
      { id: 'b4', minutes: 10, title: 'Durchführen', ablauf: '- Binom bilden\n- Einer schaut dem anderen zu\n- Anderer führt gem. Vormachen durch → 5x1\n- Vor Scheibe treten und analysieren\n- Binom wechsel', hinweise: 'Regl. 53.096.08d Sil\nÜbungsanlage:', drawing: SAMPLE_PNG },
      { id: 'b5', minutes: 5, title: 'Reflektieren', ablauf: '- Tn fragen, ob die Übung was gebracht hat\n- Wo waren Schwierigkeiten', hinweise: 'Selbstreflektion der Tn', drawing: null },
    ],
  }
}
