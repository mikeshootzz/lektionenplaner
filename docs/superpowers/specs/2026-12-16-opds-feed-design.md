# OPDS feed for the e-reader

## Intent

Send a plan's PDF from the web app to an OPDS catalog served by the sync backend, so the e-reader can download it.

## Goals / non-goals

- Goal: one button sends the current plan's PDF to the feed; pressing it again replaces that plan's entry.
- Goal: the e-reader reads the feed without OIDC.
- Non-goal: auto-updating the PDF when the plan changes (it is a snapshot).
- Non-goal: removing entries from the feed (add later if the feed gets cluttered).
- Non-goal: Basic auth, OPDS search, pagination, covers.

## Approaches

1. **Secret URL token (chosen).** `GET /opds/{token}` and every OPDS client support it. Leak risk: proxy logs and the user's own sharing. Mitigated with 128-bit `crypto/rand` token, HTTPS, and a rotate button.
2. HTTP Basic auth. Keeps the secret out of the URL, but not every client supports it and it must be typed on the device.
3. Reuse the session cookie. Not possible: e-reader cannot do the OIDC login.

## Design

Backend (Go, same SQLite DB, same AES-GCM key):

- Table `opds_tokens(sub PK, token UNIQUE)`: token created lazily on first use.
- Table `opds_books(sub, id, title, updated_at, blob)`, PK `(sub, id)`: PDF encrypted with AAD `"opds\0" + sub + "\0" + id`.
- `GET /api/opds/token` (session cookie): returns `{"feedUrl": LP_PUBLIC_URL + "/opds/" + token}`, creating the token if missing.
- `PUT /api/opds/{id}?title=...` (session cookie, Content-Type `application/pdf`): upsert PDF. Body must start with `%PDF-`, max 25 MiB.
- `POST /api/opds/token` (session cookie): rotate token, returns new `feedUrl`. Old URL stops working.
- `GET /opds/{token}`: Atom acquisition feed, one entry per book, newest first, link to the PDF.
- `GET /opds/{token}/{id}.pdf`: the PDF. Unknown token or id: 404.

Frontend:

- "An E-Reader senden" button next to "PDF erstellen", visible only when signed in to sync. Renders the PDF exactly like the download and uploads it.
- Account menu: "E-Reader-Link kopieren" (fetches and copies the feed URL) and "Neuen E-Reader-Link erstellen" (rotate after confirm, then copy).

## Left to the builder

Exact UI placement and wording; Atom feed details beyond what clients need (id, title, updated, acquisition link).
