# KI-Generator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chat bubble bottom right that turns a German lesson description into a lesson plan with a local LLM (WebLLM, Gemma-4-E2B) and opens it as a new plan.

**Architecture:** `src/ai/` holds the pure output parser (`generated.ts`), the German system prompt (`systemPrompt.ts`) and a thin WebLLM wrapper (`engine.ts`, lazily `import()`ed). `src/ui/ChatBubble.tsx` is the chat UI. `usePlanEditor` gains `createFrom`, which saves the generated plan as a new plan through the existing `addAndShow`.

**Tech Stack:** React 19, TypeScript, Vite, Vitest + Testing Library, `@mlc-ai/web-llm` 0.2.89 (exact pin).

**Spec:** `docs/superpowers/specs/2026-12-16-ki-generator-design.md`

## Global Constraints

- Model id: `gemma-4-E2B-it-q4f16_1-MLC`. `@mlc-ai/web-llm` pinned exactly to `0.2.89` (no `^`).
- Generation: `temperature: 0.4`, `max_tokens: 2000`, `stream: true`, `response_format: { type: 'json_object', schema: JSON.stringify(OUTPUT_SCHEMA) }`.
- `@mlc-ai/web-llm` is only loaded via dynamic `import()` from `src/ai/engine.ts`; nothing in the main bundle imports it statically.
- UI text in German, Swiss spelling (`ss`, never `ß`), like the rest of the app.
- No plan text leaves the browser. `public/sw.js` stays unchanged.
- "Übernehmen" never modifies the current plan; it always creates a new one.
- `drawing: null`, `dauer: null`, `ortDatumZeit: ''` on generated plans.

## Review Focus

1. Model output with text or `<think></think>` around the JSON, or truncated JSON (hit `max_tokens`): expect a clean parse or a retry, then a readable error. Never a crash or a half plan. Tests in Task 1 and Task 2.
2. User gives a duration as "1.5 Stunden", "90'" or not at all: expect the minutes to be scaled only when a target is recognised, otherwise kept as the model wrote them. Tests in Task 1.
3. Browser without WebGPU (Firefox, Safari < 26): expect a notice in the panel, no download attempt. Test in Task 4.
4. User presses Stop or closes the panel mid-generation: expect generation to stop, with no stuck "Plan wird erstellt…" state and no retry. Tests in Task 2 and Task 4.
5. Model returns `minutes` as a string ("10") or a float (7.5): expect it coerced to an integer, not a rejected plan. Test in Task 1.

---

### Task 1: Output parser

**Files:**
- Modify: `package.json` (add `"@mlc-ai/web-llm": "0.2.89"` to `dependencies`, run `npm install`)
- Create: `src/ai/generated.ts`
- Test: `src/ai/generated.test.ts`

**Interfaces:**
- Produces:
  - `interface GeneratedBlock { minutes: number; title: string; ablauf: string; hinweise: string }`
  - `interface GeneratedPlan { thema: string; zielsetzung: string; teilnehmer: string; material: string; blocks: GeneratedBlock[] }`
  - `class GenerateError extends Error`
  - `parseGenerated(raw: string, targetMinutes: number | null): GeneratedPlan`, which throws `GenerateError` on invalid input
  - `targetMinutesFrom(texts: string[]): number | null`, which scans from the last text backwards and returns the first duration found
  - `toPlan(g: GeneratedPlan): Plan`

- [ ] **Step 1: Write the failing tests** in `src/ai/generated.test.ts`:

```ts
const valid = { thema: 'Druckverband', zielsetzung: 'Jeder Tn kann …', teilnehmer: '16 Rekr', material: 'Flipchart',
  blocks: [ { minutes: 10, title: 'Einstieg', ablauf: 'Ziel nennen', hinweise: '' },
            { minutes: 20, title: 'Üben', ablauf: '- A\n\n- B', hinweise: 'Zweiergruppen' } ] }
const raw = JSON.stringify(valid)

test('parses plain JSON', () => expect(parseGenerated(raw, null).thema).toBe('Druckverband'))
test('strips think tags and surrounding text', () =>
  expect(parseGenerated(`<think>\n</think>\nHier: ${raw} fertig`, null).blocks).toHaveLength(2))
test('rejects garbage and truncated JSON', () => {
  expect(() => parseGenerated('1000000', null)).toThrow(GenerateError)
  expect(() => parseGenerated(raw.slice(0, 80), null)).toThrow(GenerateError)
})
test('rejects a plan without blocks', () =>
  expect(() => parseGenerated(JSON.stringify({ ...valid, blocks: [] }), null)).toThrow(GenerateError))
test('replaces ß with ss everywhere', () =>
  expect(parseGenerated(raw.replace('Druckverband', 'Grösse ß'), null).thema).toBe('Grösse ss'))
test('removes blank lines in ablauf', () => expect(parseGenerated(raw, null).blocks[1].ablauf).toBe('- A\n- B'))
test('drops completely empty blocks', () => {
  const g = parseGenerated(JSON.stringify({ ...valid, blocks: [...valid.blocks, { minutes: 5, title: '', ablauf: '', hinweise: '' }] }), null)
  expect(g.blocks).toHaveLength(2)
})
test('coerces minutes to integers', () => {
  const g = parseGenerated(JSON.stringify({ ...valid, blocks: [{ ...valid.blocks[0], minutes: '10' }, { ...valid.blocks[1], minutes: 7.5 }] }), null)
  expect(g.blocks.map((b) => b.minutes)).toEqual([10, 8])
})
test('missing string fields become empty strings', () => {
  const { material: _, ...rest } = valid
  expect(parseGenerated(JSON.stringify(rest), null).material).toBe('')
})
test('scales minutes to the target, remainder on the longest block', () => {
  const g = parseGenerated(raw, 45) // 10+20=30 → 15+30=45
  expect(g.blocks.map((b) => b.minutes)).toEqual([15, 30])
  const odd = parseGenerated(JSON.stringify({ ...valid, blocks: [valid.blocks[0], valid.blocks[0], valid.blocks[0]] }), 31)
  expect(odd.blocks.reduce((a, b) => a + b.minutes, 0)).toBe(31)
})
test('keeps minutes when no target or already matching', () =>
  expect(parseGenerated(raw, 30).blocks.map((b) => b.minutes)).toEqual([10, 20]))

test('targetMinutesFrom', () => {
  expect(targetMinutesFrom(['45 Minuten Druckverband'])).toBe(45)
  expect(targetMinutesFrom(['30 min Stgw'])).toBe(30)
  expect(targetMinutesFrom(["Lektion 90'"])).toBe(90)
  expect(targetMinutesFrom(['2 Stunden Theorie'])).toBe(120)
  expect(targetMinutesFrom(['1.5 h Theorie'])).toBe(90)
  expect(targetMinutesFrom(['1,5 Std. Theorie'])).toBe(90)
  expect(targetMinutesFrom(['Druckverband für 16 Rekr'])).toBeNull()
  expect(targetMinutesFrom(['45 min Druckverband', 'Übungsteil länger'])).toBe(45)
  expect(targetMinutesFrom(['45 min', 'mach daraus 60 Minuten'])).toBe(60)
})

test('toPlan creates a fresh plan', () => {
  const p = toPlan(parseGenerated(raw, null))
  expect(p).toMatchObject({ schemaVersion: 1, thema: 'Druckverband', ortDatumZeit: '', dauer: null })
  expect(p.blocks[0]).toMatchObject({ minutes: 10, title: 'Einstieg', drawing: null })
  expect(new Set(p.blocks.map((b) => b.id)).size).toBe(2)
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/ai/generated.test.ts`
Expected: FAIL, module `./generated` not found.

- [ ] **Step 3: Implement `src/ai/generated.ts`**

- JSON is the slice from the first `{` to the last `}`. `JSON.parse` failures become `GenerateError('Ungültige Antwort des Modells.')`.
- `minutes`: `Math.round(Number(x))`. Non-finite or `< 1` means the block is invalid and throws. String fields: `typeof x === 'string' ? x.trim() : ''`, then `ß`→`ss` (and `ẞ`→`SS`).
- Scaling (only when `targetMinutes !== null` and the sum differs): `m' = max(1, round(m * target / sum))`. Then add `target - Σm'` to the block with the largest `m'` (first on ties).
- `targetMinutesFrom`: regex on each text, last to first. Minutes: `(\d+)\s*(?:min|minuten|')`. Hours: `(\d+(?:[.,]\d+)?)\s*(?:h|std\.?|stunden?)\b`, multiplied by 60, rounded. Case-insensitive. The first match in the latest text wins.
- `toPlan`: `{ ...createPlan(), ...fields, blocks: g.blocks.map(b => ({ ...createBlock(), ...b })) }`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/ai/generated.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json src/ai/generated.ts src/ai/generated.test.ts
git commit -m "feat(ai): parse and normalise generated lesson plans"
```

---

### Task 2: System prompt and engine wrapper

**Files:**
- Create: `src/ai/systemPrompt.ts`
- Create: `src/ai/engine.ts`
- Test: `src/ai/engine.test.ts`

**Interfaces:**
- Consumes: `parseGenerated`, `targetMinutesFrom`, `GeneratedPlan`, `GenerateError` (Task 1)
- Produces:
  - `SYSTEM_PROMPT: string` and `OUTPUT_SCHEMA: object` (from `systemPrompt.ts`)
  - `MODEL_ID = 'gemma-4-E2B-it-q4f16_1-MLC'`
  - `type ChatTurn = { role: 'user'; text: string } | { role: 'assistant'; plan: GeneratedPlan }`
  - `hasWebGPU(): boolean`, which is `'gpu' in navigator`
  - `loadEngine(onProgress: (p: { progress: number; text: string }) => void): Promise<MLCEngineInterface>`, which does `const webllm = await import('@mlc-ai/web-llm')` then `webllm.CreateMLCEngine(MODEL_ID, { initProgressCallback: onProgress })`
  - `generatePlan(engine: Pick<MLCEngineInterface, 'chat' | 'interruptGenerate'>, history: ChatTurn[], signal?: AbortSignal): Promise<GeneratedPlan>`

- [ ] **Step 1: Write `src/ai/systemPrompt.ts`**

`SYSTEM_PROMPT` is the text below (the spike prompt plus the spec's three additions), as a template string. `OUTPUT_SCHEMA` is the JSON schema of `GeneratedPlan` (all five top-level fields required; each block requires `minutes` (integer), `title`, `ablauf`, `hinweise`).

Prompt text, verbatim (the `\\n` are literal backslash-n inside the template string, as the model must emit `\n` in JSON):

```
Du bist ein erfahrener Ausbildner (Zugführer/Fachlehrer) der Schweizer Armee und erstellst Lektionspläne nach Formular 10.095 «Lektionsplan».

AUFGABE
Aus der Beschreibung des Benutzers erstellst du einen vollständigen, praxistauglichen Lektionsplan. Du antwortest AUSSCHLIESSLICH mit einem JSON-Objekt nach dem vorgegebenen Schema. Kein Text davor oder danach.
Wenn der Benutzer einen bestehenden Plan ändern will, antwortest du mit dem vollständigen, geänderten Plan.

INHALT
- Übernimm die Inhalte, Schritte und Fachbegriffe des Benutzers wörtlich (z. B. «Stgw 90», «Fixierbinde»).
- Erfinde KEINE konkreten Geräte, Materialien oder Verfahren, die der Benutzer nicht nennt. Verwende stattdessen allgemeine Begriffe («Übungsmaterial», «Ausbildungsunterlagen»).

SPRACHE
- Schweizer Hochdeutsch: immer «ss», NIE «ß» (z. B. «Massstab», «Schluss», «gross»).
- Militärischer Stichwortstil: kurz, präzise, Verben im Infinitiv oder Imperativ («Druckverband vormachen», «Tn bilden Zweiergruppen»). Keine ganzen Absätze.
- Übliche Abkürzungen: Tn (Teilnehmer), Kdt, Zfhr, Gr (Gruppe), Mat (Material), Ausb (Ausbildung), Uem, Bsp.

FELDER
- thema: kurzer Titel der Lektion (max. 6 Wörter).
- zielsetzung: EIN überprüfbares Lernziel aus Sicht der Tn, Form: «Jeder Tn kann … (Bedingung) … (Massstab)». Beobachtbares Verb (anlegen, bestimmen, aufzählen, durchführen), nicht «verstehen» oder «wissen».
- teilnehmer: Anzahl und Art, z. B. «16 Rekr» oder «12 Tn». Wenn unbekannt: «… Tn».
- material: kommagetrennte Liste mit Mengen, alles was im Plan gebraucht wird (Ausbildungshilfen, Flipchart, Beamer, Übungsmaterial).
- blocks: die Zeilen der Tabelle Zeit | Ablauf | Methodische Hinweise.
  - minutes: ganze Minuten. Die Summe aller minutes MUSS genau der verlangten Lektionsdauer entsprechen. Wenn keine Dauer genannt: 45.
  - title: Phase in 1–3 Wörtern (z. B. «Einstieg», «Vormachen», «Üben», «Kontrolle», «Abschluss»).
  - ablauf: WAS gemacht wird. Eine Zeile pro Schritt, Zeilen mit «\\n» trennen. Aufzählungspunkte beginnen mit «- ». 2–6 Zeilen. Konkret und fachlich korrekt.
  - hinweise: WIE es gemacht wird: Methode/Sozialform (Lehrgespräch, Einzelarbeit, Zweiergruppen, Posten), Aufstellung, Ausbildungshilfe, Sicherheit, Zeitpunkt für Kontrolle. Darf leer sein, wenn nichts Methodisches anzumerken ist.

AUFBAU DER LEKTION (Ausbildungsmethodik)
1. Einstieg (ca. 10 %): Begrüssung, Thema und Ziel nennen, Motivation / Bezug zum Einsatz («Wozu brauche ich das?»).
2. Erklären und Vormachen (ca. 20–25 %): Ausbildner erklärt und zeigt vor, zuerst im Normaltempo, dann langsam in Teilschritten.
3. Üben (ca. 40–50 %, MINDESTENS 40 % und nie unter 5 Minuten): Tn machen nach, zuerst geführt, dann selbständig; Zweiergruppen mit Rollenwechsel bevorzugen. Bei längeren Lektionen mehrere Übungsblöcke mit steigender Schwierigkeit.
4. Kontrolle (ca. 10–15 %): Lernziel überprüfen (praktisch vorzeigen lassen, Fragen).
5. Abschluss (ca. 5 %): Zusammenfassung, offene Fragen, Ausblick.
Theorielastige Themen: Erklären durch Lehrgespräch mit Fragen an die Tn ersetzen statt Monolog. Bei gefährlichen Tätigkeiten immer Sicherheitsbestimmungen im Einstieg und in den Hinweisen nennen.

BEISPIEL (anderes Thema, nur zur Orientierung an Stil und Länge)
{"thema":"Kartenlesen","zielsetzung":"Jeder Tn kann mit Karte 1:25 000 und Kompass seinen Standort bestimmen und eine Marschrichtung festlegen","teilnehmer":"12 Tn","material":"12 Karten 1:25 000, 12 Kompasse, Flipchart","blocks":[{"minutes":5,"title":"Einstieg","ablauf":"Thema und Ziel nennen\\nWozu brauchen wir das?\\n- Orientierung im Gelände\\n- Verschiebungen planen","hinweise":"Lehrgespräch, Tn im Halbkreis"},{"minutes":5,"title":"Grundlagen","ablauf":"- Massstab und Legende\\n- Koordinaten lesen\\n- Nordrichtung bestimmen","hinweise":"Karte am Flipchart zeigen → Bezug zum Gelände"},{"minutes":5,"title":"Vormachen","ablauf":"- Karte einnorden\\n- Standort bestimmen\\n- Azimut ablesen\\n- Marschrichtung festlegen","hinweise":"Zuerst ganz, dann in Teilschritten"},{"minutes":10,"title":"Üben","ablauf":"- Zweiergruppen bilden\\n- Einer bestimmt, der andere kontrolliert\\n- Drei Punkte anpeilen → Resultate vergleichen\\n- Rollen wechseln","hinweise":"Zweiergruppen, Ausbildner geht von Gr zu Gr"},{"minutes":5,"title":"Abschluss","ablauf":"- Tn fragen, was schwierig war\\n- Zusammenfassung","hinweise":"Selbstreflexion der Tn"}]}
```

- [ ] **Step 2: Write the failing tests** in `src/ai/engine.test.ts`, using a fake engine whose `chat.completions.create` returns an async iterable of chunks `{ choices: [{ delta: { content } }] }` built from a queue of answer strings, and records the `messages` it was called with.

```ts
test('sends system prompt and history as messages, assistant turns as JSON', async () => {
  const fake = fakeEngine([JSON.stringify(valid)])
  await generatePlan(fake, [{ role: 'user', text: '45 min A' }, { role: 'assistant', plan: valid }, { role: 'user', text: 'länger üben' }])
  expect(fake.calls[0].messages).toEqual([
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: '45 min A' },
    { role: 'assistant', content: JSON.stringify(valid) },
    { role: 'user', content: 'länger üben' },
  ])
  expect(fake.calls[0]).toMatchObject({ temperature: 0.4, max_tokens: 2000, stream: true })
})
test('applies the target minutes from the user turns', async () => {
  const g = await generatePlan(fakeEngine([JSON.stringify(valid)]), [{ role: 'user', text: '45 min A' }])
  expect(g.blocks.reduce((a, b) => a + b.minutes, 0)).toBe(45)
})
test('retries once on invalid output', async () => {
  const fake = fakeEngine(['kaputt', JSON.stringify(valid)])
  await expect(generatePlan(fake, [{ role: 'user', text: 'A' }])).resolves.toMatchObject({ thema: valid.thema })
  expect(fake.calls).toHaveLength(2)
})
test('gives up after the retry', async () => {
  await expect(generatePlan(fakeEngine(['kaputt', 'kaputt']), [{ role: 'user', text: 'A' }])).rejects.toThrow(
    'Konnte keinen gültigen Plan erzeugen. Bitte nochmals versuchen.')
})
test('abort interrupts and does not retry', async () => {
  const ctrl = new AbortController()
  const fake = fakeEngine(['kaputt', JSON.stringify(valid)], () => ctrl.abort()) // aborts during first stream
  await expect(generatePlan(fake, [{ role: 'user', text: 'A' }], ctrl.signal)).rejects.toThrow('Abgebrochen.')
  expect(fake.interruptGenerate).toHaveBeenCalled()
  expect(fake.calls).toHaveLength(1)
})
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run src/ai/engine.test.ts`
Expected: FAIL, module `./engine` not found.

- [ ] **Step 4: Implement `src/ai/engine.ts`**

- `generatePlan` builds the messages as tested. It calls `chat.completions.create` with the Global Constraints settings and concatenates the stream.
- On `signal` abort, it calls `engine.interruptGenerate()` (one listener with `{ once: true }`). After the stream, if `signal?.aborted`, it throws `GenerateError('Abgebrochen.')`.
- It parses with `parseGenerated(text, targetMinutesFrom(userTexts))`. On `GenerateError`, it retries once (unless aborted), then throws `GenerateError('Konnte keinen gültigen Plan erzeugen. Bitte nochmals versuchen.')`.
- Import web-llm types with `import type` only.

- [ ] **Step 5: Run the tests to verify they pass, and check the bundle split**

Run: `npx vitest run src/ai && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 6: Commit**

```bash
git add src/ai/systemPrompt.ts src/ai/engine.ts src/ai/engine.test.ts
git commit -m "feat(ai): system prompt and WebLLM wrapper with retry and abort"
```

---

### Task 3: `createFrom` in the editor hook

**Files:**
- Modify: `src/ui/usePlanEditor.ts`
- Test: `src/ui/usePlanEditor.test.tsx`

**Interfaces:**
- Consumes: `toPlan`, `GeneratedPlan` (Task 1)
- Produces: `usePlanEditor()` additionally returns `createFrom(g: GeneratedPlan): Promise<void>`, which is `addAndShow(toPlan(g))`

- [ ] **Step 1: Write the failing test**

```ts
test('createFrom adds and opens a new plan, leaving the current one untouched', async () => {
  const { result } = await mounted()
  const before = result.current.current!
  await act(() => result.current.createFrom({ thema: 'KI', zielsetzung: '', teilnehmer: '', material: '',
    blocks: [{ minutes: 10, title: 'Einstieg', ablauf: 'A', hinweise: '' }] }))
  expect(result.current.current!.thema).toBe('KI')
  expect(result.current.current!.id).not.toBe(before.id)
  expect(result.current.plans).toHaveLength(2)
  expect(await getPlan(before.id)).toEqual(before)
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/ui/usePlanEditor.test.tsx`
Expected: FAIL, `createFrom is not a function`.

- [ ] **Step 3: Add `createFrom` to `usePlanEditor`** (a `useCallback` next to `create`, added to the returned object).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/ui/usePlanEditor.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ui/usePlanEditor.ts src/ui/usePlanEditor.test.tsx
git commit -m "feat: create a plan from generated data"
```

---

### Task 4: Chat bubble UI

**Files:**
- Create: `src/ui/ChatBubble.tsx`
- Modify: `src/App.tsx` (render `<ChatBubble onAccept={editor.createFrom} />` inside `.app`, after `<main>`)
- Modify: `src/styles.css` (append a `/* KI-Chat */` section that uses the existing CSS variables)
- Modify: `README.md` (one line under "Datenschutz")
- Test: `src/ui/ChatBubble.test.tsx`

**Interfaces:**
- Consumes: `hasWebGPU`, `loadEngine`, `generatePlan`, `ChatTurn`, `GenerateError` (Task 2); `GeneratedPlan` (Task 1); `createFrom` (Task 3)
- Produces: `ChatBubble({ onAccept }: { onAccept: (g: GeneratedPlan) => Promise<void> | void })`

Behaviour (copy exact):
- Closed state: a round button fixed bottom right, `aria-label="KI-Assistent öffnen"`. Open state: a panel (`role="dialog"`, `aria-label="KI-Assistent"`) with a close button `aria-label="KI-Assistent schliessen"`. Closing aborts a running generation.
- No WebGPU: the panel shows "Dein Browser unterstützt WebGPU nicht. Der KI-Assistent läuft in aktuellen Versionen von Chrome oder Edge." and no input.
- Not loaded: "Das KI-Modell (~3 GB) wird einmalig heruntergeladen und lokal gespeichert. Deine Eingaben verlassen das Gerät nicht." plus the button "Modell laden". While loading: `<progress value={p.progress}>` and `p.text`. A load error shows "Das Modell konnte nicht geladen werden: {message}" and the button again.
- Loaded: message list, `<textarea>` (Enter sends, Shift+Enter makes a newline), the button "Senden", and the hint "Je genauer du Inhalt und Ablauf beschreibst, desto besser. Inhalt immer prüfen."
- Generating: "Plan wird erstellt…" and the button "Stopp" (aborts via `AbortController`). Input disabled.
- Assistant turn: preview showing the Thema in bold, the Zielsetzung, and a list of `{minutes}' {title}` per block, plus the button "Übernehmen", which calls `onAccept(plan)`. Error: the message text in an error bubble. The history passed to `generatePlan` excludes error bubbles.
- The engine is kept in a `useRef`, so it's loaded once per page load. The mobile layout (`max-width: 720px`) uses a full-width panel.

- [ ] **Step 1: Write the failing tests**, using `vi.mock('../ai/engine', …)` with `hasWebGPU`, `loadEngine` (resolves to `{}`) and `generatePlan` (resolves to a fixed `GeneratedPlan`) as `vi.fn`:

```ts
test('without WebGPU shows the notice and no input', async () => {
  vi.mocked(hasWebGPU).mockReturnValue(false)
  render(<ChatBubble onAccept={vi.fn()} />)
  fireEvent.click(screen.getByLabelText('KI-Assistent öffnen'))
  screen.getByText(/unterstützt WebGPU nicht/) // throws if missing (no jest-dom)
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(loadEngine).not.toHaveBeenCalled()
})
test('load, ask, preview, Übernehmen', async () => {
  const onAccept = vi.fn()
  render(<ChatBubble onAccept={onAccept} />)
  fireEvent.click(screen.getByLabelText('KI-Assistent öffnen'))
  fireEvent.click(screen.getByRole('button', { name: 'Modell laden' }))
  const box = await screen.findByRole('textbox')
  fireEvent.change(box, { target: { value: '45 min Druckverband' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(generatePlan).toHaveBeenCalledWith(expect.anything(), [{ role: 'user', text: '45 min Druckverband' }], expect.any(AbortSignal))
  fireEvent.click(await screen.findByRole('button', { name: 'Übernehmen' }))
  expect(onAccept).toHaveBeenCalledWith(plan)
})
test('follow-up sends the earlier plan as history', async () => { /* second message → history has user, assistant(plan), user */ })
test('error is shown and excluded from history', async () => { /* generatePlan rejects once with GenerateError('Konnte keinen …') → text visible; next call's history has no error turn */ })
test('Stopp aborts the running generation', async () => { /* generatePlan never resolves until signal aborts; click Stopp → signal.aborted true, input enabled again */ })
```

`@testing-library/user-event` is not installed. Use `fireEvent` and don't add the dependency.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/ui/ChatBubble.test.tsx`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `ChatBubble.tsx`, wire it into `App.tsx`, add the CSS and the README line**

README line under "Datenschutz": "Der KI-Assistent läuft ebenfalls lokal im Browser (WebLLM). Einmalig wird nur das Modell (~3 GB, von Hugging Face) heruntergeladen; Eingaben und Pläne werden nicht übertragen."

- [ ] **Step 4: Run the full checks**

Run: `npm test && npm run typecheck && npm run lint && npm run build`
Expected: all pass. In `dist/assets/`, the web-llm code is in a separate chunk (`grep -l CreateMLCEngine dist/assets/*.js` doesn't match the entry `index-*.js` referenced by `dist/index.html`).

- [ ] **Step 5: Manual check with the real model in a throwaway Chrome profile**

Run `npm run preview` and open it in Chrome with a temporary `--user-data-dir` in the scratchpad. Load the model, send "45 min Druckverband, 16 Rekr, 4 Schritte: hochlagern, Wundauflage, Druckpolster, Fixierbinde", then press "Übernehmen".
Expected: a new plan "Druckverband…" opens with blocks summing to 45', and the previous plan is unchanged in the plan list. Then **delete the temporary profile directory** (it holds the ~3 GB model).

- [ ] **Step 6: Commit**

```bash
git add src/ui/ChatBubble.tsx src/ui/ChatBubble.test.tsx src/App.tsx src/styles.css README.md
git commit -m "feat: KI-Assistent chat bubble"
```
