# KI-Generator für Lektionspläne — Design

Date: 2026-12-16

## Intent

Quickly create a lesson plan from a description. The user describes in a chat what the lesson should look like ("45 min Druckverband, 16 Rekr, ich zeige 4 Schritte …"); a local LLM turns it into a structured plan that drops into the existing editor. The bot structures and formats the user's content; it is not a subject-matter expert.

## Goals

- Chat bubble bottom right; open it, describe the lesson, get a plan preview.
- Follow-up messages refine the plan ("mach den Übungsteil länger").
- "Übernehmen" creates a new plan from the result in the editor.
- Runs fully in the browser (WebLLM + WebGPU); plan contents never leave the device.
- Usable on typical office laptops (8–16 GB RAM, integrated graphics).

## Non-goals

- Several models or a model picker (one fixed model, so the prompt can be tuned for consistent results).
- Generated sketches (`drawing` stays `null`).
- Filling `ortDatumZeit` (the user knows it better than the model).
- Server-side inference, API keys.

## Anti-goals

- Overwriting the plan currently being edited.
- Model-invented subject matter presented as authoritative. The chat says the user is responsible for the content.
- Broken plans in the editor from malformed model output.

## Constraints

- WebGPU required (Chrome/Edge). Without it, the bubble explains why it can't work.
- One-time model download of ~3 GB (cached by the browser via WebLLM's Cache API). The service worker stays unchanged and doesn't touch the cross-origin model files.
- Speed: ~18 tok/s on an M4 Pro, so 30–40 s per plan. Not yet measured on integrated graphics (estimate: 1–3 min). Generation must stream progress.

## Approaches

1. **One fixed small model (~4B or smaller). Chosen.** Runs everywhere, and only one prompt to tune for consistency. Quality capped at small-model level.
2. Small default plus optional 9B "Qualität" model. Better on strong machines, but every prompt change must be validated on two models. Rejected by the user for consistency.
3. Pick the model automatically from the hardware. WebGPU doesn't report graphics memory reliably. Rejected.

### Model choice (spike, 2026-12-16)

Tested in WebLLM 0.2.89, headless Chrome, M4 Pro, with the draft system prompt and JSON-schema `response_format`.

| Model | VRAM | Valid JSON | Minutes correct | tok/s | Notes |
|---|---|---|---|---|---|
| **gemma-4-E2B-it-q4f16_1-MLC** | 3.4 GB | 5/5 | 4/5 | 18 | Clean German, keeps user terms ("Stgw 90"). Sometimes cuts the Üben phase too short |
| Qwen3.5-4B-q4f16_1-MLC | 3.9 GB | 5/5 | 2/5 | 22 | Good phase balance, but word glitches ("Ausbildertn") and 30 → 50 min |
| Qwen3-4B-q4f16_1-MLC | 3.4 GB | 2/3 | 0/2 | 20 | Repetition loop |
| Ministral-3-3B-Instruct-2512 | 2.9 GB | 0/3 | – | 26 | Garbage output |
| Qwen3.5-2B-q4f16_1-MLC | 2.2 GB | 0/1 (prefix) | 0/1 | 36 | Wrong content ("Hand auf Knie") |

Spike findings that shape the design:
- No candidate knows Swiss Army specifics; they invent equipment. Detailed user input gives good results.
- `response_format` JSON schema is **not** a guarantee: Ministral produced non-JSON, and Qwen models prepend `<think></think>`. Output must be parsed defensively and validated.
- Minute totals drift. Fix in code.

## Design

### Model
`gemma-4-E2B-it-q4f16_1-MLC`, pinned with the `@mlc-ai/web-llm` version as a constant. Loaded lazily on first open of the chat (dynamic `import()`, so the main bundle stays small). `temperature: 0.4`, `max_tokens: 2000`, streaming.

### Output contract
The model returns JSON:
```ts
{ thema: string; zielsetzung: string; teilnehmer: string; material: string;
  blocks: { minutes: number; title: string; ablauf: string; hinweise: string }[] }
```
A pure function `parseGenerated(raw, targetMinutes?)`:
- strips a `<think>…</think>` prefix and anything before the first `{` / after the last `}`
- validates shape and types; drops empty blocks; trims empty lines in `ablauf`
- replaces `ß` with `ss`
- if `targetMinutes` is known (parsed from the user's messages, e.g. "45 min", "90 Minuten") and the sum differs, scales the minutes proportionally (rounded, remainder on the longest block)
- returns `Plan` fields or an error

On error: retry once automatically, then show "Konnte keinen gültigen Plan erzeugen. Bitte nochmals versuchen."

### System prompt
In its own file (`src/ai/systemPrompt.ts`), German. Starting point is the spike prompt: role, Swiss German (`ss`), military note style and abbreviations, field rules, lesson structure (Einstieg ~10 %, Erklären/Vormachen ~20–25 %, Üben 40–50 %, Kontrolle 10–15 %, Abschluss ~5 %), plus the Kartenlesen example as one-shot. Additions from the spike:
- Üben is at least 40 % of the time, never under 5 minutes.
- Use the user's terms and steps verbatim; don't invent specific equipment or procedures the user didn't mention. Use generic terms ("Übungsmaterial") instead.
- Follow-up messages: return the complete updated plan.

### UI
- Round button bottom right (fixed), opens a panel (bottom right on desktop, full width on narrow screens).
- First open: if no WebGPU, show a notice. Otherwise show "Das KI-Modell (~3 GB) wird einmalig heruntergeladen und lokal gespeichert." with a start button, then a progress bar (WebLLM `initProgressCallback`).
- Chat: user messages as bubbles. Each bot answer shows a compact preview (Thema, Ziel, blocks with minutes) and an "Übernehmen" button. Streaming shows a "Plan wird erstellt…" state; a Stop button aborts (`engine.interruptGenerate()`).
- Hint line under the input: "Je genauer du Inhalt und Ablauf beschreibst, desto besser. Inhalt immer prüfen."
- Conversation history: the full chat (user messages and previous JSON answers) goes to the model for follow-ups. Kept in memory only, lost on reload.

### Übernehmen
Creates a new plan (`createPlan()` plus the generated fields, fresh block ids, `drawing: null`, `dauer: null` so it auto-sums), saves it and opens it via the existing editor hook. The current plan is never modified.

### Privacy
README gets a line: the AI model runs locally; only the model file is downloaded (from Hugging Face via WebLLM); no plan text is sent anywhere.

## Left to the builder

- Component and file split within `src/ai/` and `src/ui/`.
- How `usePlanEditor` exposes "create from data" (new action or new function).
- Exact styling, consistent with the existing CSS and theme toggle.
- Tests: `parseGenerated` (think prefix, garbage, minute scaling, `ß`), plus an editor test for "Übernehmen" creating a new plan. The model itself is not tested in CI.
- Later: measure speed on a real office laptop and tune `max_tokens` or the prompt length if needed.
