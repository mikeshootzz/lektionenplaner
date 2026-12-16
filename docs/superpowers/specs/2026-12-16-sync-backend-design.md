# Sync-Backend — Design

Date: 2026-12-16

## Intent

Use the same lesson plans on several devices. A user logs in with their Pocket ID account; their plans sync through a small Go backend on their own server. The frontend stays a static app on GitHub Pages and keeps working fully without the backend, offline and for people without an account.

Next feature after this one (not part of this design): an OPDS feed on the backend, so an e-reader can pull plans. Decisions here must not block it.

## Goals

- "Anmelden" in the app logs in through Pocket ID; afterwards plans sync automatically between all devices of that account.
- Edits made offline sync once the device is back online.
- Deleting a plan on one device deletes it on the others.
- Plans are encrypted at rest on the server.
- Backend runs as one Docker container behind the user's existing reverse proxy.

## Non-goals

- OPDS / e-reader feed (next feature).
- End-to-end encryption. The user chose encryption at rest: the server can read plans, which the OPDS feature needs anyway.
- Sharing plans between accounts.
- Merging concurrent edits of the same plan. Newest version wins.
- Key rotation for the data key.
- Account management, admin UI, quotas, allowlists. Several people use the backend, each with their own Pocket ID account; who may log in is controlled entirely in Pocket ID (group restriction on the client). The backend accepts any user Pocket ID lets through.

## Anti-goals

- The app gets slower, shows errors or stops working when the backend is down or not configured.
- Sync loses data the user didn't knowingly delete or overwrite (for example an old tombstone wiping newer local edits, or a stale device overwriting newer server data).
- Any secret in the frontend bundle.
- Every device's empty starter plan ("Ohne Thema") piling up on all other devices.

## Constraints

- Frontend: `https://lektionenplaner.mikeditton.ch` (GitHub Pages, custom domain). API: `https://lp-api.mikeditton.ch`. Same site (`mikeditton.ch`), so a `SameSite=Lax` cookie set by the API is sent on `fetch(..., { credentials: 'include' })` from the frontend.
- Identity provider: Pocket ID (OIDC). The backend is a confidential client.
- GitHub Pages has no runtime config. The API URL is baked in at build time.
- Plans embed drawings as PNG data URLs; one plan can be several MB.
- Existing storage: IndexedDB via `src/storage/planStore.ts`, one record per plan with `id` and `updatedAt`. `planReducer` bumps `updatedAt` on every edit. Autosave is debounced in `usePlanEditor` (`flush`).
- `parsePlanFile` assigns a **new** `id` (correct for importing files, wrong for sync).

## Approaches

Auth:
1. **Backend-for-frontend (BFF) with session cookie (chosen).** No tokens in JavaScript; the client secret stays on the server. Works because frontend and API share a site via the custom domain.
2. PKCE in the SPA, bearer token to the API. Would work on `github.io` too, but tokens live in JavaScript. Dropped once the custom domain existed.

Encryption:
1. **At rest with a server-side key (chosen by the user).** Protects disk, backups and the host; no passphrase; the OPDS feature can serve plans.
2. End-to-end with a passphrase or passkey PRF. Server can't read plans, so OPDS would need a separate plaintext upload; passphrase on every device. Rejected as more than needed: the server belongs to the user.
3. Key derived from the OIDC `sub`. Rejected: `sub` isn't secret (the server and Pocket ID know it).

Sync:
1. **Per plan, newest `updatedAt` wins, IndexedDB stays primary (chosen).** Fits the existing per-plan records; offline keeps working. Loses the older edit only when one plan is edited on two devices at once.
2. One snapshot of all plans. Uploads every drawing on every save; devices overwrite each other's whole collection.
3. Server as primary store when logged in. No offline use; breaks "works without backend".

## Design

### Repository layout

Same repository. Backend in `backend/` (its own Go module, `Dockerfile` there). Frontend changes in `src/`.

### Backend (Go)

Standard library `net/http` (method + path routing). Dependencies, each because the standard library can't do it: `github.com/coreos/go-oidc/v3` + `golang.org/x/oauth2` (OIDC discovery, code exchange, ID token verification), `modernc.org/sqlite` (pure-Go SQLite, so the image can be `distroless/static`).

**Configuration (env):**

| Variable | Example | Purpose |
|---|---|---|
| `LP_ISSUER` | `https://id.mikeditton.ch` | Pocket ID issuer URL |
| `LP_CLIENT_ID`, `LP_CLIENT_SECRET` | | OIDC client |
| `LP_PUBLIC_URL` | `https://lp-api.mikeditton.ch` | builds the callback URL |
| `LP_FRONTEND_ORIGIN` | `https://lektionenplaner.mikeditton.ch` | CORS, Origin check, allowed return URLs |
| `LP_DATA_KEY` | 32 random bytes, base64 | AES-256-GCM key for plans |
| `LP_SESSION_KEY` | 32 random bytes, base64 | HMAC key for session cookies |
| `LP_DB_PATH` | `/data/lp.db` | SQLite file (volume) |
| `LP_ADDR` | `:8080` | listen address |

Missing or malformed values: exit at startup with a clear message.

**Auth flow:**
- `GET /auth/login?return=<url>`: `return` must start with `LP_FRONTEND_ORIGIN` + `/`, otherwise use the origin. Stores `state`, `nonce`, PKCE verifier and `return` in a short-lived (10 min) signed `HttpOnly` cookie, redirects to Pocket ID. Scopes: `openid profile email`.
- `GET /auth/callback`: checks `state`, exchanges the code (with PKCE verifier), verifies the ID token (issuer, audience, expiry, `nonce`). Sets the session cookie and redirects to `return`.
- Session cookie `lp_session`: host-only (no `Domain`), `HttpOnly; Secure; SameSite=Lax; Path=/`, 30 days. Value: `sub`, display name (`name`, falling back to `email`), expiry, HMAC-SHA256 signed with `LP_SESSION_KEY`. Stateless: no session table, no refresh token (the backend never calls Pocket ID after login).
- `POST /auth/logout`: clears the cookie. Existing cookies can't be revoked before expiry; acceptable for one personal server (rotating `LP_SESSION_KEY` logs everyone out).

**Request protection:**
- CORS on `/api/*` and `/auth/logout`: `Access-Control-Allow-Origin: <LP_FRONTEND_ORIGIN>` (exact), `Access-Control-Allow-Credentials: true`, methods `GET, PUT, DELETE, POST`, header `Content-Type`. Preflight answered with 204.
- CSRF: every `PUT`, `DELETE` and `POST` must carry `Origin: <LP_FRONTEND_ORIGIN>`, otherwise 403. Together with `SameSite=Lax` this is enough.
- `/api/*` without a valid session: 401.
- Request body limit: 25 MB (`http.MaxBytesReader`). The reverse proxy must allow at least that.

**API** (all JSON):
- `GET /api/me` → `{ "sub": "...", "name": "..." }`.
- `GET /api/plans` → `[{ "id", "updatedAt", "deleted" }]` for the session's `sub`, tombstones included.
- `GET /api/plans/{id}` → the plan JSON. 404 if missing or deleted.
- `PUT /api/plans/{id}` → body is the plan. Validation: valid JSON object, `schemaVersion == 1`, `id` equals path, `updatedAt` parses as RFC 3339 and is at most 5 minutes in the future (else 400, so a device whose clock runs far ahead can't win every conflict). *(Builder's call.)* Stored only if `updatedAt` is newer than the stored one (plan or tombstone); otherwise 409 with the stored `{ id, updatedAt, deleted }`. 204 on success.
- `DELETE /api/plans/{id}?at=<RFC 3339>` → tombstone with `updatedAt = at`, blob cleared. Same future-time check and newer-wins rule as `PUT`. 204, or 409.
- `GET /healthz` → 200 (no auth, no CORS).

**Storage:** one SQLite table:

```sql
CREATE TABLE plans (
  sub        TEXT NOT NULL,
  id         TEXT NOT NULL,
  updated_at TEXT NOT NULL,   -- RFC 3339 as sent by the client
  deleted    INTEGER NOT NULL DEFAULT 0,
  blob       BLOB,            -- nonce || AES-256-GCM(plan JSON); NULL when deleted
  PRIMARY KEY (sub, id)
);
```

`id`, `updated_at` and `deleted` stay plaintext so listing doesn't decrypt anything. The plan JSON is encrypted with `LP_DATA_KEY`, a random 12-byte nonce per write, and additional data `sub + "\x00" + id`, so a blob can't be moved to another user or plan. Comparisons of `updated_at` parse both times instead of comparing strings. Tombstones are kept forever (tiny).

If `LP_DATA_KEY` is lost, the server data is unreadable; devices still have their local copies and re-upload them after a new key and an empty database. The README says to back up the key separately from the volume.

**Container:** multi-stage `Dockerfile` (`golang` build, `CGO_ENABLED=0`; runtime `gcr.io/distroless/static:nonroot`), `VOLUME /data`, `EXPOSE 8080`. A `docker-compose.example.yml` in `backend/` shows env and volume. TLS is done by the reverse proxy.

**Image delivery:** GitHub Actions workflow `.github/workflows/backend.yml` builds and pushes `ghcr.io/<owner>/lektionenplaner-backend:latest` (and `:<sha>`) on pushes to `main` that touch `backend/`, after `go test ./...`. *(Builder's call — the user pulls it on their server.)*

### Frontend

**Config:** `VITE_API_URL` at build time. Empty or missing: no login button, no sync code runs, the app behaves exactly as today. `deploy.yml` sets it from the repository variable `vars.API_URL` (`https://lp-api.mikeditton.ch`).

**API client** `src/sync/api.ts`: thin `fetch` wrappers with `credentials: 'include'` for the endpoints above. Network errors and 5xx count as "offline"; 401 counts as "logged out".

**Local tombstones:** whenever `VITE_API_URL` is set, every deletion (logged in or not) is kept in a second `idb-keyval` store `deleted` (`id → deletedAt`), so it can be pushed later and a plan deleted while logged out doesn't come back at the next login. Removed once the server accepted it (or answered 409 with something newer). Without `VITE_API_URL` no tombstones are written. *(Builder's call.)*

**Sync rule** (pure function `planSync(local, localTombstones, remote)` in `src/sync/merge.ts`, unit-tested), per `id` across all three sets, the newest timestamp wins:
- Local plan newer than remote (or remote missing) → push.
- Remote plan newer than local (or local missing, and no newer local tombstone) → pull.
- Remote tombstone newer than the local plan → delete locally.
- Local tombstone newer than remote → push the delete.
- Equal → nothing.

**Account switching on one device:** after the first successful sync, the device remembers the account's `sub` (`/api/me` also returns `sub`) in `localStorage` (`lektionenplaner.syncSub`).
- First login on a device (nothing remembered): local plans are merged into the account without asking. They are this person's plans.
- Login with a different account than remembered: before any sync, ask: „Auf diesem Gerät sind Pläne eines anderen Kontos. In dein Konto übernehmen? (Abbrechen entfernt sie von diesem Gerät.)“ Yes: merge as on first login. No: local plans and local tombstones are cleared, then the new account's plans are pulled.
- Logout first pushes pending changes (best effort), then stops syncing; local plans stay on the device and `syncSub` stays remembered.
*(Builder's call.)*

**Empty starter plan:** a plan that still equals a fresh `createPlan()` (empty header fields, one empty block) is never pushed. Once the user types anything, it syncs normally. *(Builder's call.)*

**When it runs** (`src/sync/useSync.ts`, used by `usePlanEditor`):
- Full sync on app start (after the local load, so startup isn't blocked), on `online`, and when the tab becomes visible again.
- After every successful local save (`flush`), push that plan. The existing 500 ms debounce is the only debounce.
- After `remove`, write a local tombstone and push the delete.
- One sync at a time; a request while one is running queues exactly one more run.
- Pulled changes update `plans` in the editor. If the open plan was replaced by a newer remote version and has no pending local edit, the editor shows the new version; if it has a pending edit, the local edit wins: before pushing, its `updatedAt` is set to the later of now and the remote `updatedAt` + 1 ms, so the server accepts it instead of answering 409 *(builder's call)*. If the open plan was deleted remotely, show the first remaining plan (or a new empty one), same as `remove` does today.
- Any other 409 on push: pull the server version and apply the sync rule; never retry the same push in a loop.
- A pulled plan is validated with a variant of `parsePlanFile` that keeps `id` and `updatedAt` (new option, e.g. `parsePlanFile(text, { keepId: true })`). Invalid remote plans are skipped and logged, never stored.

**UI** (in `PlanBar`, German):
- Logged out: button "Anmelden". It navigates to `${VITE_API_URL}/auth/login?return=<current URL>`.
- Logged in: the name from `/api/me`, a small status ("Synchronisiert", "Synchronisiere …", "Offline", "Sync-Fehler" with the message as tooltip), and "Abmelden". Logging out only stops syncing; local plans stay on the device.
- Backend unreachable at start: treat as logged out silently, show nothing alarming. Show "Anmelden" anyway (clicking it while the backend is down fails in the browser, which is acceptable).

### Pocket ID setup (documented in `backend/README.md`)

New OIDC client, confidential, callback URL `https://lp-api.mikeditton.ch/auth/callback`, PKCE enabled.

### Testing

- Go: `go test ./...` with `httptest`. Store tests (encrypt/decrypt roundtrip, AAD mismatch fails, newer-wins incl. tombstones). Handler tests with a session cookie created by the test, covering 401, CORS preflight, Origin check, 409, body limit, return-URL validation. The OIDC callback itself is not unit-tested; it is verified once by hand against Pocket ID.
- Frontend: `merge.test.ts` covers every row of the sync rule plus clock-equal and starter-plan cases. `useSync` tested with a mocked `fetch` for: offline start, logged out (401), pull updates the open plan, pending local edit wins.
- Manual end-to-end check before merging: two browsers, same account, edit / delete / offline edit.

## Left to the builder

- Internal package structure of the Go module and of `src/sync/`.
- Exact German wording and styling of the status indicator.
- Logging format (plain `log/slog` to stdout).
- Whether `docker-compose.example.yml` includes a reverse-proxy label example.
