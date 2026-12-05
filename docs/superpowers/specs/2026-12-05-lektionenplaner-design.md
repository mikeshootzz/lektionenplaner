# Lektionenplaner — Design

Date: 2026-12-05

## Intent

A quick way to create Swiss Army lesson plans (Lektionsplan, form 10.095) digitally instead of by hand. Primary user is the author; others may use the same hosted tool. Output is a PDF that looks like the official form, filled in.

Reference material in `templates/`:
- `vorlage.pdf` — the blank official form (2 pages: page 1 header + start of table, page 2 table continuation). May be public; will be committed.
- the handwritten example plan (file in `templates/`) — handwritten example of a finished plan. Private; stays out of git.

## Goals

- Fill in the header fields of the form.
- Build the plan as a list of blocks (rows of the Zeit | Ablauf | Methodische Hinweise table) and reorder them by drag & drop.
- Attach a draw.io sketch to a block's Methodische Hinweise, edited inside the app.
- Export a PDF printed onto the real `vorlage.pdf`.
- Keep several plans and come back to them later.

## Non-goals

- Accounts, sharing, collaboration, sync between devices.
- Any server-side component.
- Offline support (internet is guaranteed; draw.io embed needs it).
- French/Italian UI (form labels are already trilingual; UI is German).

## Anti-goals

- Plan contents leaving the user's browser (no backend, no analytics, no storage on third-party servers).
- A PDF that drifts from the official form layout.

## Approaches considered

- **A. Browser-only static app (chosen).** All logic client-side; plans stored in the browser plus file export/import; PDF built in browser with pdf-lib onto `vorlage.pdf`; draw.io via embed iframe; hosted on GitHub Pages. Privacy by construction, zero ops. Trade-off: plans live in one browser; moving devices means exporting a file.
- B. Server + database. Plans available everywhere, but requires running and securing a server that holds plans — contradicts "simple" and "private".
- C. Desktop app (Electron/Tauri). Local files, but installers/updates are overkill and draw.io needs internet anyway.

User picked A.

## Design

### Stack (builder's call, proposed)
Vite + React + TypeScript. dnd-kit for drag & drop. pdf-lib for PDF generation. IndexedDB (e.g. via `idb-keyval`) for storage — localStorage's ~5 MB limit is too small once plans contain sketch images.

### Data model
```ts
interface Plan {
  schemaVersion: 1;
  id: string;
  updatedAt: string;           // ISO
  thema: string;
  ortDatumZeit: string;        // free text, multi-line
  dauer: string | null;        // null = auto (sum of block minutes, e.g. "30'")
  zielsetzung: string;
  teilnehmer: string;
  material: string;            // Ausrüstung, Material
  blocks: Block[];
}

interface Block {
  id: string;
  minutes: number | null;      // printed as "5'"
  title: string;               // e.g. "Einführung" — printed bold/underlined as first line of Ablauf
  ablauf: string;              // lines starting with "-" render as bullets
  hinweise: string;            // Methodische Hinweise text
  drawing: string | null;      // draw.io "xmlpng" data URL: PNG that also embeds the editable diagram XML
}
```

### Editor UI (German)
- Top bar: plan switcher (list of saved plans, new, duplicate, delete), "Als Datei speichern" (download `.json`), "Datei öffnen" (import `.json`), "PDF erstellen".
- Header form: Thema, Ausbildungsort/Datum/Zeit, Dauer (shows auto sum, can be overridden), Zielsetzung, Teilnehmer, Ausrüstung/Material.
- Block list: each block is a row mirroring the PDF columns — Zeit | Titel + Ablauf | Hinweise text + sketch preview. Drag handle to reorder. Buttons: add block, delete block, "Skizze bearbeiten" / remove sketch.
- Autosave to IndexedDB on change.

Sketch of the editor:
```
┌ Lektionenplaner ─────────────── [Meine Pläne ▾] [Als Datei speichern] [PDF] ┐
│ Thema: [Kartenlesen          ]   Ort/Datum/Zeit: [Theoriesaal, 01.01.27 0800]   │
│ Dauer: 30' (auto)   Zielsetzung: [....................................]      │
│ Teilnehmer: [12 Tn ]   Ausrüstung/Material: [...........................]    │
├──────────────────────────────────────────────────────────────────────────────┤
│ ⠿ [ 5'] Einführung          │ Ablauf:                │ Hinweise:  [✎ Skizze] │
│                             │ - Thema, Ziel nennen   │ ┌──────────┐          │
│                             │ - Übung bewirkt: ...   │ │ drawing  │          │
│                             │                        │ └──────────┘    [🗑]  │
│                         [+ Block hinzufügen]                                 │
└──────────────────────────────────────────────────────────────────────────────┘
```

### draw.io integration
- Open `https://embed.diagrams.net/?embed=1&proto=json&spin=1&ui=min` (exact params builder's call) in a full-screen modal iframe.
- On `init`, send `load` with the block's existing `xmlpng` (or empty). On `save`, request `export` with `format: 'xmlpng'` and store the result in `block.drawing`; close on `exit`.
- Diagram data is exchanged via postMessage only; nothing is stored on diagrams.net.

### PDF generation
- Load `vorlage.pdf` (served as a static asset) with pdf-lib.
- Page 1: write header field values to the right of their labels (coordinates measured once from the template and kept in one config object). Dauer goes in the Dauer box.
- Table: lay out blocks as rows in the table area of page 1 (below the column header row), then continue on copies of template page 2. Row height = max(height of Zeit, height of title + wrapped Ablauf text, height of Hinweise text + scaled drawing) + padding. Draw a horizontal separator line between rows (as in the handwritten example).
- Drawing: embedded PNG, scaled to the Hinweise column width (never upscaled beyond natural size), placed under the Hinweise text.
- Page breaks: a block that doesn't fit the remaining space moves whole to the next page. A block taller than a full table area is flagged in the editor ("Block zu lang für eine Seite") and, if exported anyway, its text is split across pages (drawing kept whole on one page).
- Font: Helvetica (standard font, WinAnsi covers German umlauts). Title bold.
- File name: `Lektionsplan <Thema>.pdf`.

### Hosting
- Public GitHub repo, GitHub Pages deployed by a GitHub Actions workflow on push to `main`.
- Vite `base` set for the Pages sub-path.
- `templates/vorlage.pdf` moves to `public/` (committed). Example plan stays gitignored.

## Decisions by the user
- Browser-only app (A), hosted on GitHub Pages.
- No sharing functionality; plans private; tool may be used by others.
- draw.io embed is fine (internet guaranteed).
- `vorlage.pdf` may be public.

## Calls made by Claude (correctable)
- Dauer auto-summed from blocks, overridable.
- Ablauf bullets via lines starting with "-".
- Block title as separate field, printed bold.
- Drawing stored as draw.io `xmlpng` (one value = printable image + editable source).
- IndexedDB storage + JSON export/import.
- Whole-block page breaks; oversize blocks warned and split.
- Stack: Vite + React + TS, dnd-kit, pdf-lib.

## Left to the builder
- Exact field coordinates in `vorlage.pdf`, font sizes, paddings.
- Component structure, styling, testing approach (pdf layout logic should be unit-tested as a pure function: blocks + measurements → page/position list).
