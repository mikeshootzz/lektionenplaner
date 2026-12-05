# Lektionenplaner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Browser-only builder for Swiss Army lesson plans (form 10.095) that exports a PDF printed onto the official `vorlage.pdf`.

**Architecture:** Static Vite + React + TS app, no backend. Plans live in IndexedDB and can be exported/imported as JSON. PDF is generated in-browser with pdf-lib by drawing text and images onto the pages of `vorlage.pdf`; a pure layout function decides pagination. draw.io runs in an embed iframe and returns an `xmlpng` data URL per block.

**Tech Stack:** Vite 8, React 19, TypeScript, Vitest 5, pdf-lib 1.17, @dnd-kit/core + @dnd-kit/sortable, idb-keyval 6, fake-indexeddb (tests), GitHub Actions → GitHub Pages.

**Spec:** `docs/superpowers/specs/2026-12-05-lektionenplaner-design.md`

## Global Constraints

- No network requests except loading the app's own assets and the draw.io iframe (`https://embed.diagrams.net`). No analytics.
- UI text is German.
- PDF must be drawn onto `public/vorlage.pdf` pages; never redraw the form itself.
- Fonts: pdf-lib `StandardFonts.Helvetica` / `HelveticaBold`; all text passes through `toWinAnsi` first.
- Zeit printed as `${minutes}'` (e.g. `5'`). Auto Dauer = sum of non-null block minutes, formatted the same; empty string if no minutes.
- Ablauf lines starting with `-` render as bullets.
- Block title printed bold as first Ablauf line.
- Drawing stored as draw.io `xmlpng` data URL in `block.drawing`.
- A block that does not fit the remaining page space moves whole to the next page; a block taller than a full page table area is reported as oversized and split.
- Vite `base: './'`; template loaded via `import.meta.env.BASE_URL + 'vorlage.pdf'`.
- `templates/` stays gitignored (contains the private example plan).

## Template Geometry (measured from `vorlage.pdf`)

Page size A5: 419.528 × 595.276 pt. Values below are **top-left origin** (y down); pdf-lib uses bottom-left, so `pdfY = 595.276 - y`.

| Field | lines (x, yTop of first line) | xMax | maxLines |
|---|---|---|---|
| thema | x 62, y 104 | 390 | 3 |
| ortDatumZeit | x 136, y 144 | 277 | 4 |
| dauer | x 314, y 144 | 388 | 4 |
| zielsetzung | x 76, y 195 | 390 | 4 |
| teilnehmer | x 77, y 235 | 207 | 4 |
| material | per-line x: [296, 298, 324, 213], y 235 | 390 | 4 |

Header value font size 9, line height 9.6 (matches label rhythm).

Table columns (both pages): zeit x 28.3–79.3, ablauf x 79.3–280.3, hinweise x 280.3–390.7. Table area page 1: y 430.3–560.6. Page 2 (and copies): y 73.9–560.6. Table font size 9, line height 11, cell padding 3. Row separator: 0.5 pt line from x 28.3 to 390.7 at each row bottom.

## Review Focus

1. Text with characters outside WinAnsi (`→`, emoji, `≥`) — PDF still generates; `→` becomes `->`, others become `?`. Test in Task 3.
2. A single word longer than the column (URLs, `Regl.53.096.08d-Anhang…` in the 104 pt Hinweise column) — hard-broken, never overflows the column. Test in Task 3.
3. Header value longer than its box — cut to `maxLines`, last line ends with `…`, no overlap with the next field. Test in Task 5.
4. Importing a corrupt or foreign JSON file — German error shown, stored plans untouched. Test in Task 1.
5. Plan with zero blocks, block with only a drawing, block with `minutes: null` — PDF generates (1 page for zero blocks), no crash. Tests in Tasks 4 and 5.

---

### Task 0: Scaffold

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.tsx`, `src/App.tsx`, `src/styles.css`, `public/vorlage.pdf` (copy of `templates/vorlage.pdf`)
- Modify: `.gitignore` (keep `templates/`, add `node_modules/`, `dist/`)

**Interfaces:**
- Produces: `npm test` (vitest run, jsdom env), `npm run dev`, `npm run build`, `npm run typecheck`.

- [ ] **Step 1:** `npm create vite@latest . -- --template react-ts` (in place; keep `.git`, `templates/`, `docs/`). Add deps: `pdf-lib @dnd-kit/core @dnd-kit/sortable @dnd-kit/utilities idb-keyval`; dev deps: `vitest jsdom fake-indexeddb @testing-library/react`.
- [ ] **Step 2:** `vite.config.ts`: `base: './'`, vitest `environment: 'jsdom'`, `setupFiles: ['src/test/setup.ts']` where setup imports `fake-indexeddb/auto`. Add scripts `"test": "vitest run"`, `"typecheck": "tsc -b --noEmit"`.
- [ ] **Step 3:** `cp templates/vorlage.pdf public/vorlage.pdf`. `App.tsx` renders `<h1>Lektionenplaner</h1>`. `<html lang="de">`, title `Lektionenplaner`.
- [ ] **Step 4:** Add `src/smoke.test.ts` asserting `1 + 1 === 2`. Run `npm test` → PASS; `npm run build` → succeeds, `dist/vorlage.pdf` exists.
- [ ] **Step 5:** Commit `chore: scaffold vite react app`.

---

### Task 1: Plan model, reducer, file import/export

**Files:**
- Create: `src/model/plan.ts`, `src/model/planReducer.ts`, `src/model/planFile.ts`
- Test: `src/model/plan.test.ts`, `src/model/planReducer.test.ts`, `src/model/planFile.test.ts`

**Interfaces:**
- Produces:
  - `Plan`, `Block` types exactly as in the spec's Data model.
  - `createPlan(): Plan` (one empty block, `dauer: null`, fresh `crypto.randomUUID()` id, `updatedAt` now)
  - `createBlock(): Block` (all strings empty, `minutes: null`, `drawing: null`)
  - `autoDauer(plan: Plan): string`
  - `effectiveDauer(plan: Plan): string` — `plan.dauer ?? autoDauer(plan)`
  - `parseAblauf(text: string): { bullet: boolean; text: string }[]` — one entry per line; `bullet` true when line trimmed starts with `-`, text has the `-` and following whitespace stripped; empty lines kept as `{bullet:false,text:''}`.
  - `type PlanAction = { type: 'setField'; field: 'thema'|'ortDatumZeit'|'dauer'|'zielsetzung'|'teilnehmer'|'material'; value: string | null } | { type: 'addBlock' } | { type: 'updateBlock'; id: string; patch: Partial<Omit<Block,'id'>> } | { type: 'removeBlock'; id: string } | { type: 'moveBlock'; activeId: string; overId: string }`
  - `planReducer(plan: Plan, action: PlanAction): Plan` — every action returns new object with refreshed `updatedAt`; `moveBlock` uses `arrayMove` semantics.
  - `serializePlan(plan: Plan): string` (pretty JSON)
  - `parsePlanFile(text: string): Plan` — throws `PlanFileError` (message German, e.g. `Die Datei ist kein gültiger Lektionsplan.`); assigns a new id so import never overwrites an existing plan; fills missing optional strings with `''`.
  - `class PlanFileError extends Error`

- [ ] **Step 1: Write failing tests**
  - `autoDauer` with minutes `[5, 5, null, 10]` → `"20'"`; with no minutes → `''`.
  - `effectiveDauer` with `dauer: "45'"` → `"45'"`.
  - `parseAblauf("Thema nennen\n- Ziel\n  -Motivation\n")` → `[{bullet:false,text:'Thema nennen'},{bullet:true,text:'Ziel'},{bullet:true,text:'Motivation'},{bullet:false,text:''}]`.
  - reducer: `addBlock` appends; `removeBlock` removes by id; `moveBlock` of ids `[a,b,c]` active `c` over `a` → `[c,a,b]`; `updateBlock` patches only target; `setField dauer null` resets to auto; `updatedAt` changes.
  - `parsePlanFile(serializePlan(p))` deep-equals `p` except `id`.
  - `parsePlanFile('nope')`, `parsePlanFile('{"foo":1}')`, `parsePlanFile('{"schemaVersion":2,...}')` each throw `PlanFileError`.
- [ ] **Step 2:** `npm test -- src/model` → FAIL (modules missing).
- [ ] **Step 3:** Implement the three files. Validation: `schemaVersion === 1`, `blocks` is an array, each block's `minutes` is number or null, `drawing` string starting with `data:image/png` or null.
- [ ] **Step 4:** `npm test -- src/model` → PASS.
- [ ] **Step 5:** Commit `feat: plan model, reducer and file import/export`.

---

### Task 2: Plan storage (IndexedDB)

**Files:**
- Create: `src/storage/planStore.ts`
- Test: `src/storage/planStore.test.ts`

**Interfaces:**
- Consumes: `Plan` (Task 1).
- Produces (idb-keyval with `createStore('lektionenplaner', 'plans')`, key = plan id):
  - `listPlans(): Promise<Plan[]>` sorted by `updatedAt` descending
  - `getPlan(id: string): Promise<Plan | undefined>`
  - `savePlan(plan: Plan): Promise<void>`
  - `deletePlan(id: string): Promise<void>`
  - `getLastOpenId(): string | null` / `setLastOpenId(id: string): void` (localStorage key `lektionenplaner.lastOpen`)

- [ ] **Step 1: Write failing tests:** save two plans with different `updatedAt` → `listPlans` returns newest first; `getPlan` round-trips a plan with a 50 KB `drawing` string; `deletePlan` removes; lastOpen round-trips. Clear the store in `beforeEach`.
- [ ] **Step 2:** `npm test -- src/storage` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test -- src/storage` → PASS.
- [ ] **Step 5:** Commit `feat: indexeddb plan storage`.

---

### Task 3: PDF text utilities

**Files:**
- Create: `src/pdf/text.ts`
- Test: `src/pdf/text.test.ts`

**Interfaces:**
- Produces:
  - `type Measure = (text: string, bold: boolean) => number` — width in pt at the table/header font size.
  - `toWinAnsi(text: string): string` — replacements `→`/`⇒`→`->`, `←`→`<-`, `≥`→`>=`, `≤`→`<=`, `✓`→`v`; tabs → space; any other char not in WinAnsi (check with `pdf-lib`'s `StandardFonts.Helvetica` `encodeText` throwing, or a precomputed WinAnsi set) → `?`. Umlauts, `é`, `ç`, `’`, `«»`, `•`, `–` pass through.
  - `wrapText(text: string, maxWidth: number, measure: Measure, bold?: boolean): string[]` — greedy word wrap; a word wider than `maxWidth` is broken at character boundaries; empty input → `['']`.

- [ ] **Step 1: Write failing tests** with a fake measure `(t) => t.length * 5`:
  - `toWinAnsi('Zug → Ziel ✓ 😀')` → `'Zug -> Ziel v ?'`; `toWinAnsi('Übung «Durchführen» – Schütze’s')` unchanged.
  - `wrapText('aaa bbb ccc', 40, m)` → `['aaa bbb', 'ccc']`.
  - `wrapText('x'.repeat(25), 50, m)` → `['xxxxxxxxxx','xxxxxxxxxx','xxxxx']` (Review Focus 2).
  - `wrapText('', 50, m)` → `['']`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** Commit `feat: pdf text sanitizing and wrapping`.

---

### Task 4: Table layout (pure pagination)

**Files:**
- Create: `src/pdf/template.ts`, `src/pdf/layout.ts`
- Test: `src/pdf/layout.test.ts`

**Interfaces:**
- Consumes: `Block`, `parseAblauf` (Task 1); `Measure`, `wrapText`, `toWinAnsi` (Task 3).
- Produces:
  - `template.ts`: `PAGE_HEIGHT = 595.276`, `interface HeaderField { xs: number[]; yTop: number; xMax: number; maxLines: number }`, `HEADER_FIELDS: Record<'thema'|'ortDatumZeit'|'dauer'|'zielsetzung'|'teilnehmer'|'material', HeaderField>` (single-x fields repeat x for every line), `HEADER_FONT_SIZE = 9`, `HEADER_LINE_HEIGHT = 9.6`, `TABLE = { cols: { zeit: {x0:28.3,x1:79.3}, ablauf: {x0:79.3,x1:280.3}, hinweise: {x0:280.3,x1:390.7} }, firstArea: {top:430.3,bottom:560.6}, nextArea: {top:73.9,bottom:560.6}, fontSize: 9, lineHeight: 11, padding: 3, drawingGap: 4 }` — all values from the Template Geometry table.
  - `interface TextLine { text: string; bold: boolean; indent: number }` (bullet lines: text prefixed `• `, continuation lines of the same bullet get `indent: 8`)
  - `interface PreparedBlock { id: string; zeit: string; ablauf: TextLine[]; hinweise: TextLine[]; drawing: { width: number; height: number } | null }`
  - `prepareBlock(block: Block, measure: Measure, drawingSize: { width: number; height: number } | null): PreparedBlock` — title (if non-empty) as first bold ablauf line; drawing scaled to `min(1, colInnerWidth / w, maxDrawingHeight / h)` where natural size pt = px × 0.75 and `maxDrawingHeight = nextArea height − 2·padding`.
  - `interface PlacedRow { blockId: string; top: number; height: number; zeit: string; ablauf: TextLine[]; hinweise: TextLine[]; drawing: { width: number; height: number } | null }` (`zeit` empty on continuation chunks)
  - `layoutTable(blocks: PreparedBlock[]): { pages: PlacedRow[][]; oversized: string[] }` — `pages[0]` uses `firstArea`, others `nextArea`; always at least one page.

Algorithm (not determined by tests alone):
```
rowHeight(b) = 2·padding + max(lineHeight, ablauf.length·lineHeight,
                                hinweise.length·lineHeight + (drawing ? (hinweise.length ? drawingGap : 0) + drawing.height : 0))
for each block:
  if rowHeight fits remaining space → place, cursor += height
  else if rowHeight ≤ nextArea height → new page, place
  else → oversized.push(id); split:
     if remaining < 2·padding + lineHeight → new page
     take as many ablauf and hinweise lines as fit in remaining (independently per column);
     place drawing in the first chunk where all hinweise lines are already placed and it fits, else defer;
     emit chunk (zeit only on first), new page, repeat until block consumed
```

- [ ] **Step 1: Write failing tests** (construct `PreparedBlock`s directly; lineHeight 11, padding 3 → 1-line row = 17):
  - zero blocks → `pages.length === 1`, `pages[0]` empty (Review Focus 5).
  - first-page capacity: area 130.3 → seven 17-pt rows fit (119), eighth goes to page 2 at `top === 73.9`.
  - a 10-line block (116) after five 1-line rows (85 used, 45.3 left) moves whole to page 2.
  - a 60-line ablauf block → listed in `oversized`, split into ≥ 2 rows across pages, total ablauf lines placed === 60, `zeit` only on first chunk.
  - drawing-only block (no text, drawing 100×80) → height `2·3 + 80 = 86` (Review Focus 5).
  - `prepareBlock` with `minutes: null` → `zeit === ''`; with title `Einführung` and ablauf `- Ziel` → ablauf `[{text:'Einführung',bold:true,indent:0},{text:'• Ziel',bold:false,indent:0}]`.
  - `prepareBlock` drawing 400×300 px → width `104.4` (110.4 − 2·3), aspect kept.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** Commit `feat: pure table pagination for pdf`.

---

### Task 5: PDF rendering onto the template

**Files:**
- Create: `src/pdf/render.ts`
- Test: `src/pdf/render.test.ts`, fixture `src/pdf/fixtures/sample-plan.ts` (plan modeled on the Ventilator example: 5 blocks, one with a small generated PNG data URL as drawing)

**Interfaces:**
- Consumes: Tasks 1, 3, 4.
- Produces:
  - `renderPlanPdf(plan: Plan, templateBytes: Uint8Array): Promise<Uint8Array>`
  - `analyzePlan(plan: Plan): Promise<{ oversized: string[] }>` — same prepare + layout pipeline using a throwaway `PDFDocument.create()` for font metrics; no template needed.
  - `fitHeaderLines(text: string, field: HeaderField, measure: Measure): string[]` — wraps per-line width `xMax − xs[i]`; if more than `maxLines`, cut and end last line with `…` (shortened until it fits).
  - `pdfFileName(plan: Plan): string` → `Lektionsplan <thema>.pdf`, thema stripped of `/\\:*?"<>|`, fallback `Lektionsplan.pdf`.

Render steps: load template; keep page 0, for each extra layout page `copyPages(template, [1])`; remove the original page 1 if only one page is needed. Header fields on page 0 (Dauer uses `effectiveDauer`). For each `PlacedRow`: text baseline at `top + padding + fontSize` (then + lineHeight per line), x = `col.x0 + padding + indent`; drawing under hinweise lines via `embedPng` of the data-URL bytes; separator line at `top + height`. Text drawn with sanitized strings only.

- [ ] **Step 1: Write failing tests** (read `public/vorlage.pdf` with `fs`):
  - sample plan → output loads with `PDFDocument.load`, page count === `layoutTable(...).pages.length`, ≥ 2.
  - empty plan (`createPlan()` with blocks removed) → 1 page (Review Focus 5).
  - plan text containing `→ 😀` renders without throwing (Review Focus 1).
  - `fitHeaderLines` with 500 chars into `thema` → 3 lines, last ends with `…`, every line width ≤ its allowed width (Review Focus 3).
  - `pdfFileName({thema:'A7/Ventilator'})` → `Lektionsplan A7Ventilator.pdf`; empty thema → `Lektionsplan.pdf`.
  - `analyzePlan` with a 60-line block → `oversized` contains its id.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5: Visual check.** Add `scripts/render-sample.ts` (run via `npx vite-node scripts/render-sample.ts`) writing `out/sample.pdf` (`out/` gitignored); `pdftoppm -png -r 80 out/sample.pdf out/sample`; open the PNGs and confirm values sit right of their labels, inside boxes, rows align with the column lines, drawing inside Hinweise column. Adjust `template.ts` numbers if off.
- [ ] **Step 6:** Commit `feat: render plan pdf onto official template`.

---

### Task 6: draw.io embed

**Files:**
- Create: `src/drawio/protocol.ts`, `src/drawio/DrawioModal.tsx`
- Test: `src/drawio/protocol.test.ts`

**Interfaces:**
- Produces:
  - `DRAWIO_URL = 'https://embed.diagrams.net/?embed=1&proto=json&spin=1&saveAndExit=1&noSaveBtn=1&lang=de'`
  - `type DrawioOutcome = { send?: object; result?: string; close?: boolean }`
  - `handleDrawioMessage(msg: unknown, current: string | null): DrawioOutcome` — `init` → `send {action:'load', xmlpng: current}` or `{action:'load', xml:''}` when null; `save` → `send {action:'export', format:'xmlpng', spinKey:'saving'}`; `export` → `{ result: msg.data, close: true }`; `exit` → `{ close: true }`; anything else / non-JSON → `{}`.
  - `<DrawioModal initial={string|null} onSave={(xmlpng: string) => void} onClose={() => void} />` — full-viewport overlay with iframe; listens to `message` events, only accepts `event.origin === 'https://embed.diagrams.net'` and `event.source === iframe.contentWindow`; parses `event.data` JSON; posts replies with `JSON.stringify` to that origin.

- [ ] **Step 1: Write failing tests** for each `handleDrawioMessage` branch, including string input `'garbage'` → `{}`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement both files. **Step 4:** run → PASS.
- [ ] **Step 5:** Commit `feat: draw.io embed editor`.

---

### Task 7: Editor UI

**Files:**
- Create: `src/ui/usePlanEditor.ts`, `src/ui/PlanBar.tsx`, `src/ui/HeaderForm.tsx`, `src/ui/BlockList.tsx`, `src/ui/BlockRow.tsx`
- Modify: `src/App.tsx`, `src/styles.css`
- Test: `src/ui/usePlanEditor.test.tsx`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `usePlanEditor(): { plans: Plan[]; current: Plan | null; dispatch(a: PlanAction): void; open(id: string): void; create(): void; duplicate(): void; remove(id: string): void; importFile(file: File): Promise<void>; error: string | null }` — on mount loads plans, opens `getLastOpenId()` or newest or creates one; autosaves `current` 500 ms after last change via `savePlan`; `remove` asks `confirm('Plan „<thema>“ löschen?')`.

UI (German labels, layout per spec sketch):
- `PlanBar`: select of plans (label = thema or `Ohne Thema`, plus date), buttons `Neu`, `Duplizieren`, `Löschen`, `Als Datei speichern` (downloads `serializePlan` as `<pdfFileName without .pdf>.json`), `Datei öffnen` (hidden file input, `.json`), `PDF erstellen` (fetch template, `renderPlanPdf`, download with `pdfFileName`). Show `error` in a dismissible banner.
- `HeaderForm`: inputs/textarea per header field; Dauer input shows `autoDauer` as placeholder, empty input → `setField dauer null`.
- `BlockList`: dnd-kit `DndContext` + `SortableContext` (vertical), drag handle `⠿` only; `onDragEnd` → `moveBlock`; `+ Block hinzufügen`.
- `BlockRow`: minutes number input, title input, ablauf textarea (placeholder `- Punkt`), hinweise textarea, drawing preview `<img>` + `Skizze bearbeiten` / `Skizze entfernen`, `Block löschen`. Shows warning `Block zu lang für eine Seite – wird im PDF aufgeteilt.` when its id is in `analyzePlan(current).oversized` (debounced 500 ms in `BlockList`).

- [ ] **Step 1: Write failing tests** for `usePlanEditor` with `renderHook`: first mount creates and persists one plan; `dispatch(setField thema)` then advance timers 500 ms → `getPlan` shows new thema; `importFile` with invalid JSON sets `error` to the `PlanFileError` message and leaves `plans` unchanged (Review Focus 4).
- [ ] **Step 2:** run → FAIL. **Step 3:** implement hook and components. **Step 4:** run → PASS; `npm run typecheck` clean.
- [ ] **Step 5: Manual check** (`npm run dev`, browser): recreate the Ventilator plan — fill header, 5 blocks, reorder by drag, draw a sketch in two blocks, reload page (data persists), export JSON, delete plan, import JSON, `PDF erstellen`, open PDF and compare to `templates/Lektionenplan VENTILATOR.pdf`.
- [ ] **Step 6:** Commit `feat: lesson plan editor ui`.

---

### Task 8: GitHub Pages deployment

**Files:**
- Create: `.github/workflows/deploy.yml`, `README.md`

- [ ] **Step 1:** Workflow on push to `main` + `workflow_dispatch`: checkout, setup-node 22 with npm cache, `npm ci`, `npm test`, `npm run build`, `actions/configure-pages`, `actions/upload-pages-artifact` (path `dist`), `actions/deploy-pages`; permissions `pages: write`, `id-token: write`; concurrency group `pages`.
- [ ] **Step 2:** README (German, short): what it is, that plans stay in the browser (export as file for backup), `npm run dev`, deployment note (repo Settings → Pages → Source: GitHub Actions).
- [ ] **Step 3:** `npm run build && npx vite preview` → app loads from relative base, PDF export works.
- [ ] **Step 4:** Commit `ci: deploy to github pages`.
