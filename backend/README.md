# Lektionenplaner sync backend

Small Go service that stores lesson plans per user, encrypted at rest in SQLite.
Login is OIDC against Pocket ID; the backend is a confidential client and gives
the browser a signed `HttpOnly` session cookie (no tokens in the frontend).

## Configuration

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

A missing or malformed variable stops the service at startup with a message
naming it. Pocket ID must be reachable at startup (OIDC discovery).

Generate each key with:

```sh
openssl rand -base64 32
```

**Back up `LP_DATA_KEY` separately from the `/data` volume.** Without it the
database cannot be decrypted; with it, anyone holding the volume can read it.
Changing `LP_SESSION_KEY` logs everyone out.

## Pocket ID client

Create an OIDC client in Pocket ID:

- Confidential client (not public); copy the client ID and secret.
- Callback URL: `https://lp-api.mikeditton.ch/auth/callback`
- PKCE: on.
- Restrict access with allowed user groups.

## Running

See `docker-compose.example.yml`. The image is
`ghcr.io/mikeshootzz/lektionenplaner-backend`, built by
`.github/workflows/backend.yml` on push to `main`. It runs as `nonroot` and
keeps its database in the `/data` volume. Put the secrets in `lp-api.env` next
to the compose file (`chmod 600`). The port is published on `127.0.0.1` only, for
the reverse proxy on the same host. With a bind mount instead of the named volume,
give the directory to the `nonroot` user first: `chown 65532:65532 ./data`.

The reverse proxy in front must terminate TLS (cookies are `Secure`) and allow
request bodies of at least 25 MB.

## E-reader feed (OPDS)

"An E-Reader senden" in the app uploads the current plan's PDF. The e-reader reads them from a per-user OPDS feed at `LP_PUBLIC_URL/opds/<token>`.

- Copy the URL from the account menu ("E-Reader-Link kopieren") and add it as an OPDS catalog on the e-reader.
- The token is the only protection: anyone with the URL can read the feed. "Neuen E-Reader-Link erstellen" replaces it; the old URL then returns 404.
- The token appears in reverse proxy access logs. Exclude `/opds/` from logging if others can read them.

## Development

```sh
go test ./...
docker build -t lp-api .
```
