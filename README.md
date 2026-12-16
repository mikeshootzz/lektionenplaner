# Lektionenplaner

Einfacher Editor für Lektionspläne (Formular 10.095 der Schweizer Armee). Das PDF wird direkt auf die offizielle Vorlage (`public/vorlage.pdf`) gedruckt.

- Kopf ausfüllen, Blöcke (Zeit · Ablauf · Methodische Hinweise) hinzufügen und per Drag & Drop sortieren
- Skizzen pro Block mit dem eingebetteten draw.io-Editor
- „PDF erstellen“ erzeugt den fertigen Lektionsplan

## Datenschutz

Alles läuft im Browser. Pläne werden nur lokal im Browser (IndexedDB) gespeichert und nie an einen Server geschickt. Skizzen werden mit draw.io (embed.diagrams.net) bearbeitet; die Daten gehen dabei nur zwischen App und Editor-Fenster hin und her.

Der KI-Assistent läuft ebenfalls lokal im Browser (WebLLM) und erscheint nur auf Laptops/PCs mit WebGPU (aktuelles Chrome oder Edge), nicht auf Handys und Tablets. Einmalig wird nur das Modell (~3 GB, von Hugging Face) heruntergeladen; Eingaben und Pläne werden nicht übertragen. Speicher freigeben: im KI-Assistenten „Modell löschen“ (die Pläne bleiben erhalten).

Backup oder Umzug auf ein anderes Gerät: „Als Datei speichern“ und dort „Datei öffnen“.

## Entwicklung

```bash
npm install
npm run dev        # Entwicklungsserver
npm test           # Tests
npm run typecheck
npm run build      # statische Seite in dist/
```

`npx vite-node scripts/render-sample.ts` schreibt ein Beispiel-PDF nach `out/sample.pdf` (zum Prüfen der Positionen in `src/pdf/template.ts`).

## Veröffentlichen (GitHub Pages)

Der Workflow `.github/workflows/deploy.yml` baut und veröffentlicht bei jedem Push auf `main`.
Einmalig im Repo einstellen: **Settings → Pages → Source: GitHub Actions**.
