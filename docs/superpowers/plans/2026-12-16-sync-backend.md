# Sync-Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sync lesson plans between a user's devices through a small Go backend (Pocket ID login, encryption at rest), while the static frontend keeps working without it.

**Architecture:** Go service in `backend/` (one `package main`): OIDC backend-for-frontend with a signed session cookie, JSON API over a SQLite table whose plan blobs are AES-256-GCM encrypted. Frontend: a sync engine in `src/sync/` that compares local IndexedDB plans and tombstones with the server's list (newest `updatedAt` wins), wired into `usePlanEditor`, with login/status UI in `PlanBar`.

**Tech Stack:** Go 1.27 stdlib `net/http`, `github.com/coreos/go-oidc/v3`, `golang.org/x/oauth2`, `modernc.org/sqlite`; React 19 + TypeScript + `idb-keyval` + Vitest (existing).

**Spec:** `docs/superpowers/specs/2026-12-16-sync-backend-design.md`

## Global Constraints

- Frontend origin `https://lektionenplaner.mikeditton.ch`; API `https://lp-api.mikeditton.ch`. Neither is hard-coded in code: backend reads `LP_FRONTEND_ORIGIN` / `LP_PUBLIC_URL`, frontend reads `VITE_API_URL`.
- `VITE_API_URL` empty or missing: no sync code runs, no tombstones are written, no login UI. App behaves exactly as today.
- Backend env: `LP_ISSUER`, `LP_CLIENT_ID`, `LP_CLIENT_SECRET`, `LP_PUBLIC_URL`, `LP_FRONTEND_ORIGIN`, `LP_DATA_KEY` (base64, 32 bytes), `LP_SESSION_KEY` (base64, 32 bytes), `LP_DB_PATH` (default `/data/lp.db`), `LP_ADDR` (default `:8080`). Missing/malformed → exit at startup with a clear message.
- Only these Go dependencies: `github.com/coreos/go-oidc/v3`, `golang.org/x/oauth2`, `modernc.org/sqlite`. No new npm dependencies.
- Session cookie `lp_session`: host-only, `HttpOnly; Secure; SameSite=Lax; Path=/`, 30 days, HMAC-SHA256. Login-state cookie `lp_login`: same flags, 10 minutes.
- Request body limit 25 MB. `updatedAt` more than 5 minutes in the future → 400.
- UI copy is German: „Anmelden“, „Abmelden“, „Synchronisiert“, „Synchronisiere …“, „Offline“, „Sync-Fehler“, and the account-switch prompt „Auf diesem Gerät sind Pläne eines anderen Kontos. In dein Konto übernehmen? (Abbrechen entfernt sie von diesem Gerät.)“
- Frontend commands: `npm test`, `npm run typecheck`, `npm run lint`. Backend: `cd backend && go test ./... && go vet ./...`.

## Review Focus

1. A plan with large drawings exceeds the proxy's or server's body limit (413): status shows „Sync-Fehler“, the engine does not retry in a loop, the plan stays local. → Task 8 test `413 on push sets error and does not retry`.
2. Backend down or DNS failing at app start: the editor loads as usual, status „Offline“, no error banner. → Task 8 test `network failure at start gives offline status`; Task 10 test `app loads when backend unreachable`.
3. Session expires (401) while editing: status becomes logged out, local edits stay, and they are pushed by the full sync after the next login. → Task 8 test `401 during push gives loggedOut and keeps plan local`.
4. Edits arrive while a full sync is still running: no overlapping syncs, exactly one follow-up run. → Task 8 test `sync requested while running queues exactly one more run`.
5. The server returns a plan that fails validation (corrupted, older schema): it is skipped, never written to IndexedDB, and the rest of the sync continues. → Task 8 test `invalid remote plan is skipped`.

---

## File Structure

```
backend/
  go.mod, go.sum
  config.go        Config + loadConfig
  store.go         SQLite + AES-GCM, newer-wins
  session.go       signed cookies (session + login state)
  api.go           server struct, routes, CORS, Origin check, /api/* handlers
  auth.go          /auth/login, /auth/callback, /auth/logout, safeReturn
  main.go          wiring
  *_test.go
  Dockerfile, docker-compose.example.yml, README.md
.github/workflows/backend.yml
.github/workflows/deploy.yml          (modify: VITE_API_URL)
src/model/plan.ts                     (modify: isStarterPlan)
src/model/planFile.ts                 (modify: keepId option)
src/storage/planStore.ts              (modify: tombstones, syncSub)
src/sync/merge.ts                     planSync (pure)
src/sync/api.ts                       fetch client
src/sync/engine.ts                    createSyncEngine (no React)
src/sync/useSync.ts                   React hook around the engine
src/ui/usePlanEditor.ts               (modify: wire sync)
src/ui/PlanBar.tsx, src/App.tsx, src/styles.css   (modify: UI)
```

---

### Task 1: Backend config and encrypted store

**Files:**
- Create: `backend/go.mod`, `backend/config.go`, `backend/store.go`
- Test: `backend/config_test.go`, `backend/store_test.go`

**Interfaces:**
- Produces:
  ```go
  type Config struct {
      Issuer, ClientID, ClientSecret, PublicURL, FrontendOrigin, DBPath, Addr string
      DataKey, SessionKey []byte
  }
  func loadConfig(getenv func(string) string) (Config, error)

  type PlanMeta struct {
      ID        string `json:"id"`
      UpdatedAt string `json:"updatedAt"`
      Deleted   bool   `json:"deleted"`
  }
  var errNotFound = errors.New("not found")
  func openStore(path string, key []byte) (*Store, error)        // creates table if missing
  func (s *Store) Close() error
  func (s *Store) List(ctx context.Context, sub string) ([]PlanMeta, error)
  func (s *Store) Get(ctx context.Context, sub, id string) ([]byte, error) // errNotFound if missing or deleted
  // Put/Delete store only if updatedAt is strictly newer than the stored row (plan or tombstone).
  // ok=false → current is the stored row, nothing written.
  func (s *Store) Put(ctx context.Context, sub, id, updatedAt string, plan []byte) (current PlanMeta, ok bool, err error)
  func (s *Store) Delete(ctx context.Context, sub, id, at string) (current PlanMeta, ok bool, err error)
  ```

- [ ] **Step 1: `go mod init github.com/mikeshootzz/lektionenplaner/backend` in `backend/`, `go get modernc.org/sqlite`.**

- [ ] **Step 2: Write failing tests**

`config_test.go`:
- `TestLoadConfigValid`: all vars set (keys = `base64.StdEncoding` of 32 bytes), `LP_DB_PATH`/`LP_ADDR` unset → `DBPath == "/data/lp.db"`, `Addr == ":8080"`, `len(DataKey) == 32`.
- `TestLoadConfigErrors`: table over: missing `LP_ISSUER`; `LP_DATA_KEY` not base64; `LP_SESSION_KEY` 16 bytes; `LP_FRONTEND_ORIGIN` with trailing `/` or a path → each returns an error whose message names the variable.

`store_test.go` (store on `filepath.Join(t.TempDir(), "lp.db")`):
- `TestPutGetRoundTrip`: `Put(ctx,"u1","p1","2026-12-16T10:00:00.000Z",[]byte(`{"a":1}`))` → ok; `Get` returns the same bytes; `List("u1")` == `[{p1, 2026-12-16T10:00:00.000Z, false}]`; `List("u2")` is empty.
- `TestPutOlderOrEqualRejected`: after the put above, `Put` with `09:00` and with `10:00` → `ok == false`, `current.UpdatedAt == "2026-12-16T10:00:00.000Z"`; `Get` unchanged.
- `TestCompareParsesTimes`: stored `2026-12-16T10:00:00.000Z`, Put with `2026-12-16T11:00:00+02:00` (= 09:00Z) → rejected.
- `TestDeleteTombstone`: Delete newer → ok; `Get` → `errNotFound`; `List` shows `Deleted: true`; Put older than tombstone → rejected; Put newer → ok and `Get` works again.
- `TestBlobEncryptedAndBound`: raw `SELECT blob` does not contain `{"a":1}`; copying `u1/p1`'s blob onto a row `u2/p1` via raw SQL then `Get(ctx,"u2","p1")` returns an error (AAD mismatch).
- `TestInvalidUpdatedAt`: Put with `"yesterday"` → error.

- [ ] **Step 3: Run `go test ./...` — FAIL (undefined).**

- [ ] **Step 4: Implement `config.go` and `store.go`.**
Schema exactly as in the spec (`plans(sub, id, updated_at, deleted, blob)`, PK `(sub,id)`). AES-256-GCM via `crypto/aes` + `cipher.NewGCM`; blob = 12-byte random nonce ‖ ciphertext; AAD = `sub + "\x00" + id`. Times parsed with `time.Parse(time.RFC3339Nano, …)`. Put/Delete read-compare-write inside one transaction (`BEGIN IMMEDIATE` via `db.Conn` or `SetMaxOpenConns(1)` — `// ponytail: single connection, fine for a personal server`).

- [ ] **Step 5: `go test ./... && go vet ./...` — PASS.**

- [ ] **Step 6: Commit** `feat(backend): config and encrypted plan store`

---

### Task 2: Signed cookies

**Files:**
- Create: `backend/session.go`
- Test: `backend/session_test.go`

**Interfaces:**
- Produces:
  ```go
  type Session struct {
      Sub  string    `json:"sub"`
      Name string    `json:"name"`
      Exp  time.Time `json:"exp"`
  }
  const sessionCookie = "lp_session"
  const loginCookie = "lp_login"
  // value = base64url(json) + "." + base64url(HMAC-SHA256(key, json)); flags per Global Constraints.
  func setSignedCookie(w http.ResponseWriter, key []byte, name string, v any, maxAge time.Duration)
  func readSignedCookie(r *http.Request, key []byte, name string, v any) bool
  func clearCookie(w http.ResponseWriter, name string)
  func readSession(r *http.Request, key []byte, now time.Time) (Session, bool) // false if missing, bad signature or Exp <= now
  ```

- [ ] **Step 1: Failing tests**
- `TestSessionRoundTrip`: set via `httptest.Recorder`, copy cookie onto a request, `readSession` returns equal `Sub`/`Name`. Cookie has `HttpOnly`, `Secure`, `SameSiteLaxMode`, `Path=="/"`, empty `Domain`, `MaxAge == 30*24*3600`.
- `TestSessionTampered`: flip one char in the payload part → false. Signed with another key → false.
- `TestSessionExpired`: `Exp` = now-1s → false.
- `TestClearCookie`: `MaxAge < 0`.

- [ ] **Step 2: Run — FAIL. Step 3: implement (compare MAC with `hmac.Equal`). Step 4: Run — PASS.**

- [ ] **Step 5: Commit** `feat(backend): signed session cookies`

---

### Task 3: Plans API with CORS and CSRF protection

**Files:**
- Create: `backend/api.go`
- Test: `backend/api_test.go`

**Interfaces:**
- Consumes: Task 1 `Store`, `Config`; Task 2 `readSession`, `setSignedCookie`.
- Produces:
  ```go
  type server struct {
      cfg   Config
      store *Store
      auth  *authClient       // nil in API tests; defined in Task 4
      now   func() time.Time
  }
  func (s *server) routes() http.Handler
  ```
  Routes: `GET /healthz`, `GET /api/me`, `GET /api/plans`, `GET|PUT|DELETE /api/plans/{id}`, `OPTIONS /api/` (and `/auth/logout`) preflight, plus Task 4's `/auth/*`.

- [ ] **Step 1: Failing tests** (helper `newTestServer(t)` with temp store, fixed `now = 2026-12-16T12:00:00Z`, `FrontendOrigin = "https://app.example"`; helper `authed(req, sub, name)` adds a cookie made with `setSignedCookie`)
- `TestHealthz`: 200, no `Access-Control-Allow-Origin`.
- `TestUnauthenticated`: `GET /api/plans` without cookie → 401.
- `TestPreflight`: `OPTIONS /api/plans/x` with `Origin: https://app.example` → 204, `Access-Control-Allow-Origin: https://app.example`, `Access-Control-Allow-Credentials: true`, `Access-Control-Allow-Methods` contains `PUT` and `DELETE`, `Access-Control-Allow-Headers` contains `Content-Type`. With `Origin: https://evil.example` → no `Access-Control-Allow-Origin`.
- `TestMe`: → `{"sub":"u1","name":"Mike"}`.
- `TestPutListGet`: PUT `/api/plans/p1` with `Origin` and body `{"schemaVersion":1,"id":"p1","updatedAt":"2026-12-16T11:00:00.000Z","blocks":[]}` → 204; `GET /api/plans` → `[{"id":"p1","updatedAt":"2026-12-16T11:00:00.000Z","deleted":false}]`; `GET /api/plans/p1` → body JSON-equal to what was sent, `Content-Type: application/json`.
- `TestPutStale`: second PUT with older `updatedAt` → 409, body `{"id":"p1","updatedAt":"2026-12-16T11:00:00.000Z","deleted":false}`.
- `TestPutValidation` (each → 400): not JSON; `schemaVersion` 2; `id` ≠ path; `updatedAt` missing; `updatedAt` = now + 6 min. Path id longer than 100 chars → 400. Now + 4 min → 204.
- `TestPutMissingOrigin`: PUT without `Origin` → 403; with `Origin: https://evil.example` → 403.
- `TestBodyLimit`: body of 25 MB + 1 byte → 413.
- `TestDelete`: `DELETE /api/plans/p1?at=2026-12-16T11:30:00.000Z` (with Origin) → 204; `GET /api/plans/p1` → 404; list shows `deleted:true`. Older `at` → 409. `at` missing → 400.
- `TestUsersIsolated`: plan PUT by `u1` is not listed or readable for `u2` (404).

- [ ] **Step 2: Run — FAIL. Step 3: implement `api.go`.**
Validation decodes into `struct{ SchemaVersion int; ID string; UpdatedAt string }` but stores the original bytes. Body read via `http.MaxBytesReader(w, r.Body, 25<<20)`; `*http.MaxBytesError` → 413. CORS headers set for every `/api/*` and `/auth/logout` response when `Origin == cfg.FrontendOrigin`.

- [ ] **Step 4: Run — PASS. Step 5: Commit** `feat(backend): plans API`

---

### Task 4: OIDC login, main, container, deploy

**Files:**
- Create: `backend/auth.go`, `backend/main.go`, `backend/Dockerfile`, `backend/docker-compose.example.yml`, `backend/README.md`, `.github/workflows/backend.yml`
- Test: `backend/auth_test.go`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  ```go
  type authClient struct {
      oauth    oauth2.Config            // RedirectURL = cfg.PublicURL + "/auth/callback", scopes openid profile email
      verifier *oidc.IDTokenVerifier
  }
  func newAuthClient(ctx context.Context, cfg Config) (*authClient, error) // oidc.NewProvider(cfg.Issuer)
  type loginState struct{ State, Nonce, Verifier, Return string }
  func safeReturn(frontendOrigin, ret string) string
  ```

- [ ] **Step 1: Failing tests**
- `TestSafeReturn` (origin `https://app.example`): `https://app.example/` → same; `https://app.example/?x=1#a` → same; `https://app.example.evil.com/` → `https://app.example/`; `https://evil.example/` → `https://app.example/`; `//evil.example` → `https://app.example/`; `""` → `https://app.example/`.
- `TestLoginRedirect`: server with an `authClient` whose `oauth.Endpoint.AuthURL = "https://idp.example/authorize"` (verifier unused) → `GET /auth/login?return=https://app.example/x` is 302 to `https://idp.example/authorize?...` with `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`; sets `lp_login` cookie whose decoded `loginState.Return == "https://app.example/x"` and `State` equals the query `state`.
- `TestCallbackBadState`: `GET /auth/callback?state=wrong&code=x` with a valid `lp_login` cookie → 400; without cookie → 400.
- `TestLogout`: `POST /auth/logout` with Origin → 204 and `lp_session` cleared; without Origin → 403.

- [ ] **Step 2: Run — FAIL. Step 3: implement `auth.go`.**
Login: random `state`/`nonce` (`crypto/rand`, base64url 32 bytes), `oauth2.GenerateVerifier()`, `AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(v))`. Callback: check `state`, `Exchange(ctx, code, oauth2.VerifierOption(v))`, take `id_token`, `verifier.Verify`, check `nonce`, read claims `sub`, `name`, `email`; name = `name` or `email`. Set `lp_session` (Exp now+30d), clear `lp_login`, 302 to `Return`. Any failure → 400 with plain text, logged via `slog`.

- [ ] **Step 4: Run — PASS.**

- [ ] **Step 5: `main.go`:** `loadConfig(os.Getenv)` (error → `log.Fatal`), `openStore`, `newAuthClient` (failure is fatal: Pocket ID unreachable at start), `http.Server{Addr, Handler: s.routes(), ReadHeaderTimeout: 10s}`, graceful shutdown on SIGTERM. Check: `go build ./...` succeeds.

- [ ] **Step 6: Container and docs**
- `Dockerfile`: `golang:1.27-alpine` build with `CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /lp .`; runtime `gcr.io/distroless/static:nonroot`, `VOLUME /data`, `EXPOSE 8080`, `USER nonroot`. The `/data` directory must be writable by `nonroot` (create it in the build stage with owner 65532 and `COPY --chown`).
- `docker-compose.example.yml`: service `lp-api`, image `ghcr.io/mikeshootzz/lektionenplaner-backend:latest`, all env vars as placeholders, named volume on `/data`.
- `README.md`: env table (from the spec), Pocket ID client setup (confidential, callback `https://lp-api.mikeditton.ch/auth/callback`, PKCE on, access via groups), key generation `openssl rand -base64 32`, "back up `LP_DATA_KEY` separately from the volume", reverse proxy must allow ≥ 25 MB bodies.
- Check: `docker build -t lp-api backend` succeeds; `docker run --rm lp-api` exits with a message naming a missing `LP_` variable.

- [ ] **Step 7: `.github/workflows/backend.yml`:** on push to `main` with `paths: [backend/**, .github/workflows/backend.yml]` and `workflow_dispatch`; job: `actions/setup-go` (go-version-file `backend/go.mod`), `go test ./...` in `backend`, `docker/login-action` to `ghcr.io` with `GITHUB_TOKEN`, `docker/build-push-action` context `backend`, tags `ghcr.io/${{ github.repository_owner }}/lektionenplaner-backend:latest` and `:${{ github.sha }}`. Permissions: `contents: read`, `packages: write`.

- [ ] **Step 8: Commit** `feat(backend): OIDC login, container and image workflow`

---

### Task 5: Model helpers for sync

**Files:**
- Modify: `src/model/plan.ts`, `src/model/planFile.ts`
- Test: `src/model/plan.test.ts`, `src/model/planFile.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function isStarterPlan(plan: Plan): boolean
  export function parsePlanFile(text: string, options?: { keepId?: boolean }): Plan
  ```

- [ ] **Step 1: Failing tests**
- `isStarterPlan(createPlan())` → true. Becomes false after each of: `thema = 'x'`; `blocks[0].ablauf = 'x'`; `blocks[0].minutes = 5`; a second block; `dauer = '45'`; `blocks[0].drawing` set. Ignores `id`/`updatedAt`.
- `parsePlanFile(serializePlan(plan), { keepId: true })` keeps `id` and `updatedAt` exactly. With `keepId: true` and missing `id` or unparsable `updatedAt` → throws `PlanFileError`. Without the option, behavior unchanged (existing tests stay green).

- [ ] **Step 2: Run `npx vitest run src/model` — FAIL. Step 3: implement. Step 4: Run — PASS.**

- [ ] **Step 5: Commit** `feat: model helpers for plan sync`

---

### Task 6: Local tombstones and the sync rule

**Files:**
- Modify: `src/storage/planStore.ts`
- Create: `src/sync/merge.ts`
- Test: `src/storage/planStore.test.ts`, `src/sync/merge.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // planStore.ts — second idb-keyval store: createStore('lektionenplaner-deleted', 'deleted')
  export interface Tombstone { id: string; deletedAt: string }
  export function listTombstones(): Promise<Tombstone[]>
  export function saveTombstone(t: Tombstone): Promise<void>
  export function deleteTombstone(id: string): Promise<void>
  export function clearTombstones(): Promise<void>
  export function getSyncSub(): string | null          // localStorage 'lektionenplaner.syncSub'
  export function setSyncSub(sub: string): void

  // merge.ts
  export interface RemoteMeta { id: string; updatedAt: string; deleted: boolean }
  export type SyncAction =
    | { kind: 'push'; id: string }
    | { kind: 'pull'; id: string }
    | { kind: 'deleteLocal'; id: string }
    | { kind: 'pushDelete'; id: string; at: string }
    | { kind: 'dropTombstone'; id: string }
  export function planSync(local: Plan[], tombstones: Tombstone[], remote: RemoteMeta[]): SyncAction[]
  ```
  (idb-keyval: a second `createStore` needs its own database name, because one `createStore` call owns its database's only object store.)

- [ ] **Step 1: Failing tests**

`planStore.test.ts`: tombstone save/list/delete/clear round trip; `getSyncSub()` null by default, returns what `setSyncSub` stored. `beforeEach` also calls `clearTombstones()`.

`merge.test.ts` — one test per row, times compared with `Date.parse`, `T1 < T2`:

| local | tombstone | remote | expected |
|---|---|---|---|
| plan@T2 | – | – | `push` |
| plan@T2 | – | plan@T1 | `push` |
| plan@T1 | – | plan@T2 | `pull` |
| – | – | plan@T1 | `pull` |
| plan@T1 | – | deleted@T2 | `deleteLocal` |
| plan@T2 | – | deleted@T1 | `push` |
| – | T2 | plan@T1 | `pushDelete` at T2 |
| – | T1 | plan@T2 | `pull` + `dropTombstone` |
| – | T2 | – | `pushDelete` at T2 |
| – | T1 | deleted@T1 | `dropTombstone` |
| – | T1 | deleted@T2 | `dropTombstone` |
| plan@T1 | – | plan@T1 | none |
| starter plan@T2 | – | – | none |
| starter plan@T2 | – | plan@T1 | `pull` (remote content beats an untouched starter) |

Plus: equal instants in different formats (`…T10:00:00.000Z` vs `…T12:00:00+02:00`) → none.

- [ ] **Step 2: Run — FAIL. Step 3: implement. Step 4: Run — PASS.**

- [ ] **Step 5: Commit** `feat: local tombstones and sync rule`

---

### Task 7: API client

**Files:**
- Create: `src/sync/api.ts`
- Test: `src/sync/api.test.ts`

**Interfaces:**
- Consumes: Task 5 `parsePlanFile`, Task 6 `RemoteMeta`.
- Produces:
  ```ts
  export function apiUrl(): string                    // import.meta.env.VITE_API_URL ?? '', trailing '/' stripped; read at call time
  export class OfflineError extends Error {}           // network error or 5xx
  export class LoggedOutError extends Error {}         // 401
  export class SyncHttpError extends Error { constructor(public status: number) }  // other non-2xx except 404/409
  export type WriteResult = { ok: true } | { ok: false; current: RemoteMeta }      // 409 → ok:false
  export function getMe(): Promise<{ sub: string; name: string }>
  export function listRemote(): Promise<RemoteMeta[]>
  export function getRemote(id: string): Promise<Plan | null>   // null on 404 or PlanFileError (logged via console.warn)
  export function putRemote(plan: Plan): Promise<WriteResult>
  export function deleteRemote(id: string, at: string): Promise<WriteResult>
  export function postLogout(): Promise<void>
  export function loginUrl(returnTo: string): string            // `${apiUrl()}/auth/login?return=${encodeURIComponent(returnTo)}`
  ```
  Every request: `credentials: 'include'`; bodies with `Content-Type: application/json`; ids `encodeURIComponent`-ed.

- [ ] **Step 1: Failing tests** (`vi.stubEnv('VITE_API_URL', 'https://api.test/')`, `vi.stubGlobal('fetch', vi.fn())`)
- `loginUrl('https://app/x?a=1')` → `https://api.test/auth/login?return=https%3A%2F%2Fapp%2Fx%3Fa%3D1`.
- `putRemote(plan)` calls `https://api.test/api/plans/<id>` with `method: 'PUT'`, `credentials: 'include'`, body `serializePlan(plan)`; 204 → `{ ok: true }`; 409 with meta → `{ ok: false, current: meta }`.
- fetch rejects → `OfflineError`; 503 → `OfflineError`; 401 → `LoggedOutError`; 413 → `SyncHttpError` with `status 413`.
- `getRemote` 404 → null; body `{"schemaVersion":2}` → null.

- [ ] **Step 2: Run — FAIL. Step 3: implement. Step 4: Run — PASS.**

- [ ] **Step 5: Commit** `feat: sync API client`

---

### Task 8: Sync engine

**Files:**
- Create: `src/sync/engine.ts`
- Test: `src/sync/engine.test.ts`

**Interfaces:**
- Consumes: Tasks 5–7.
- Produces:
  ```ts
  export type SyncStatus = 'off' | 'loggedOut' | 'syncing' | 'synced' | 'offline' | 'error'
  export interface SyncState { status: SyncStatus; userName: string | null; error: string | null }
  export interface RemoteChange { upserted: Plan[]; deletedIds: string[]; reset: boolean }
  export interface SyncEngineDeps {
    getPending: () => Plan | null                 // the open plan's unsaved edit, if any
    onChange: (change: RemoteChange) => void      // after IndexedDB was updated
    onState: (state: SyncState) => void
    confirmAccountSwitch: () => boolean           // window.confirm with the German prompt
  }
  export interface SyncEngine {
    start(): Promise<void>                         // getMe + account check + full sync
    sync(): Promise<void>                          // full sync; coalesces (one running + at most one queued)
    pushLocalEdit(plan: Plan): Promise<void>       // after a local save; 409 → re-stamp and retry once
    recordDelete(id: string): Promise<void>        // saves tombstone, then pushes the delete
    logout(): Promise<void>                        // final sync (best effort), postLogout, status loggedOut
  }
  export function createSyncEngine(deps: SyncEngineDeps): SyncEngine
  ```
  `status` is `'off'` and every method is a no-op when `apiUrl()` is empty; then `recordDelete` writes no tombstone either.

Behavior not fixed by the signatures:
- `start`: `getMe()`. `LoggedOutError` → `loggedOut`; `OfflineError` → `offline`. If `getSyncSub()` is set and differs from `me.sub`: `confirmAccountSwitch()`; false → `clearPlans()`, `clearTombstones()`, emit `{ reset: true }` before syncing. After the first successful full sync, `setSyncSub(me.sub)`.
- `sync`: `listRemote`, `listPlans`, `listTombstones`, `planSync`, then execute actions. `pull` skips a plan whose id equals `getPending()?.id`. Full-sync push answered 409 → pull that id instead. `pushDelete` ok or 409 → `deleteTombstone`. One `onChange` per sync with everything pulled or deleted.
- `pushLocalEdit` on 409: `updatedAt = max(now, Date.parse(current.updatedAt) + 1)` as ISO string, `savePlan`, `onChange({ upserted: [restamped] ... })`, retry once. Skips starter plans.
- Errors: `LoggedOutError` → `loggedOut`; `OfflineError` → `offline`; anything else → `error` with message, no retry until the next trigger.

- [ ] **Step 1: Failing tests** (fake-indexeddb is already set up; mock `./api` with `vi.mock`, `vi.stubEnv('VITE_API_URL','https://api.test')`)
- `does nothing without VITE_API_URL`: env empty → `start` makes no api call, `recordDelete` leaves `listTombstones()` empty, state `off`.
- `network failure at start gives offline status`.
- `401 during push gives loggedOut and keeps plan local`: `putRemote` throws `LoggedOutError` → state `loggedOut`; `getPlan(id)` still returns the plan.
- `pulls newer remote plans and reports them`: remote has p1 newer → `getPlan('p1')` equals remote, `onChange` called with `upserted: [p1]`.
- `does not pull over a pending edit`: `getPending` returns p1 → p1 not fetched.
- `local edit wins on 409`: `putRemote` first → `{ok:false, current:{updatedAt: T_future}}`, then `{ok:true}` → second call's plan has `updatedAt` > `T_future`; stored locally too.
- `remote deletion removes local plan`: → `getPlan` undefined, `onChange` `deletedIds: ['p1']`.
- `offline delete is pushed later`: `deleteRemote` throws `OfflineError` → tombstone kept; next `sync()` with server online → `deleteRemote` called with the tombstone's time, tombstone removed.
- `account switch declined clears local data`: `setSyncSub('a')`, `getMe` → `{sub:'b'}`, confirm → false → `listPlans()` empty before pull, `onChange` with `reset: true`, `getSyncSub() === 'b'` after sync.
- `account switch accepted merges`: confirm → true → local plans pushed.
- `first login does not ask`: no syncSub → `confirmAccountSwitch` not called.
- `sync requested while running queues exactly one more run`: three `sync()` calls while `listRemote` is pending → `listRemote` called exactly 2 times.
- `invalid remote plan is skipped`: `getRemote` → null for p2 → p2 not stored, p3 from the same sync is stored.
- `413 on push sets error and does not retry`: `putRemote` throws `SyncHttpError(413)` → state `error`, `putRemote` called once.
- `starter plan is never pushed`.

- [ ] **Step 2: Run `npx vitest run src/sync` — FAIL. Step 3: implement. Step 4: Run — PASS.**

- [ ] **Step 5: Commit** `feat: sync engine`

---

### Task 9: Wire sync into the editor

**Files:**
- Create: `src/sync/useSync.ts`
- Modify: `src/ui/usePlanEditor.ts`
- Test: `src/ui/usePlanEditor.test.tsx`

**Interfaces:**
- Consumes: Task 8 `createSyncEngine`.
- Produces:
  ```ts
  // useSync.ts
  export interface SyncHandle extends SyncState {
    login(): void                     // location.assign(loginUrl(location.href))
    logout(): Promise<void>
    pushLocalEdit(plan: Plan): void
    recordDelete(id: string): void
  }
  export function useSync(deps: Omit<SyncEngineDeps, 'onState' | 'confirmAccountSwitch'>): SyncHandle
  // usePlanEditor return gains: sync: SyncHandle
  ```
  `useSync` creates the engine once (ref, StrictMode-safe like `started` in `usePlanEditor`), calls `start()` on mount, and `sync()` on `online` and on `visibilitychange` to visible.

Changes in `usePlanEditor`:
- `flush`: after `savePlan(plan)`, `sync.pushLocalEdit(plan)`.
- `addAndShow`: after `savePlan`, `sync.pushLocalEdit(plan)`.
- `remove`: after `deletePlan(id)`, `sync.recordDelete(id)`.
- `getPending` = `() => pending.current`.
- `onChange({ upserted, deletedIds, reset })`: reload `setPlans(await listPlans())`. If `reset` or the current plan's id is in `deletedIds`: show the first plan of the reloaded list, or `addAndShow(createPlan())` if empty. Else if the current id is in `upserted` and `pending.current` is null: `show(upserted plan)`.
- `logout`: `await flush()` before `sync.logout()`.

- [ ] **Step 1: Failing tests** in `usePlanEditor.test.tsx` (mock `../sync/engine` with a fake engine capturing `deps`):
- `pushes after autosave`: dispatch an edit, advance 500 ms → `pushLocalEdit` called with the edited plan.
- `records delete`: `remove(id)` (confirm stubbed true) → `recordDelete(id)`.
- `remote update replaces the open plan when there is no pending edit`: save newer version to IndexedDB, call `deps.onChange({ upserted: [newer], deletedIds: [], reset: false })` → `current.thema` is the new one.
- `remote update does not replace a pending edit`.
- `remote deletion of the open plan shows another plan`.
- `reset with no plans left creates an empty plan`.

- [ ] **Step 2: Run — FAIL. Step 3: implement. Step 4: Run `npm test` — PASS (all existing tests green too).**

- [ ] **Step 5: Commit** `feat: sync plans from the editor`

---

### Task 10: Login and status UI, deploy variable

**Files:**
- Modify: `src/ui/PlanBar.tsx`, `src/App.tsx`, `src/styles.css`, `.github/workflows/deploy.yml`
- Test: `src/App.test.tsx`

**Interfaces:**
- Consumes: `editor.sync: SyncHandle` (Task 9).
- Produces: `PlanBar` prop `sync: SyncHandle`.

UI:
- `status === 'off'`: render nothing.
- `loggedOut`: button „Anmelden“ → `sync.login()`.
- otherwise: `userName`, a status label (`syncing` „Synchronisiere …“, `synced` „Synchronisiert“, `offline` „Offline“, `error` „Sync-Fehler“ with `title={error}`), button „Abmelden“ → `sync.logout()`. Status label is `role="status"`.
- `App` note: when status is not `off` or `loggedOut`: „Pläne werden mit deinem Konto synchronisiert.“; otherwise the existing note.
- `deploy.yml`: build step gets `env: VITE_API_URL: ${{ vars.API_URL }}`.
- `useSync` wires `confirmAccountSwitch` to `window.confirm('Auf diesem Gerät sind Pläne eines anderen Kontos. In dein Konto übernehmen? (Abbrechen entfernt sie von diesem Gerät.)')`.

- [ ] **Step 1: Failing tests** in `App.test.tsx`:
- `no login button without API URL` (env empty) → no „Anmelden“.
- `app loads when backend unreachable`: env set, `fetch` rejects → „PDF erstellen“ appears, no `role="alert"`, status „Offline“.
- `shows login when logged out`: `fetch` → 401 → „Anmelden“ visible.
- `shows name and status when logged in`: `/api/me` → `{sub:'u1',name:'Mike'}`, `/api/plans` → `[]` → „Mike“ and „Synchronisiert“.

- [ ] **Step 2: Run — FAIL. Step 3: implement. Step 4: `npm test && npm run typecheck && npm run lint` — PASS.**

- [ ] **Step 5: Commit** `feat: login and sync status in the plan bar`

---

### Task 11: End-to-end check (manual)

- [ ] Run backend locally against Pocket ID (or deploy), set `VITE_API_URL`, `npm run dev`. Note: cookies need the real same-site domains plus HTTPS; locally, test against the deployed API from a frontend served on a `*.mikeditton.ch` host, or do this check after deploying.
- [ ] Two browsers, same account: create and edit a plan in A → appears in B after focus. Delete in B → gone in A. A offline: edit, back online → B gets it. Log in as a second account in A → prompt appears; „Abbrechen“ clears A's plans and shows the second account's plans.
- [ ] Report results; fix anything found with a test first.
