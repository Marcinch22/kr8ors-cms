# Kr8ors CMS gateway

Node 24 server that lets Polish small-business editors edit their Astro site in Sveltia CMS without a GitHub account.

- Editors log in with a 6-digit email code (or the email link, on the same browser).
- Sveltia talks to GitHub only through this gateway, with an opaque session token.
- The gateway swaps that token for a GitHub token on the server and refuses any write that breaks the site's Astro schema or touches a file outside the allowlist.

## Run

```sh
# from the project root
DATA_DIR=./data GITHUB_TOKEN=... node packages/gateway/src/server.mjs
node --test "packages/gateway/test/*.test.mjs"
```

## Environment variables

| Name | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | HTTP port. |
| `HOST` | `127.0.0.1` | Bind address. Keep it on localhost behind Caddy. |
| `DATA_DIR` | `./data` | Site registry (`sites/<id>/`), `gateway.db` (SQLite), dev `outbox/`. |
| `NODE_ENV` | | `production` turns off `?site=` and the single-site fallback, and requires `SMTP_URL`. |
| `PUBLIC_SCHEME` | `https` in production, else `http` | Scheme for email links and `/config.yml`. Also sets the `Secure` cookie flag. |
| `TRUST_PROXY` | | `1` behind Caddy: take the client IP from `X-Forwarded-For` for rate limits. |
| `SMTP_URL` | | nodemailer URL, e.g. `smtps://user:pass@smtp.example.eu:465`. Missing: mail goes to stdout and `DATA_DIR/outbox/`. |
| `MAIL_FROM` | `Kr8ors CMS <cms@kr8ors.com>` | Sender. |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH` | | GitHub App mode (recommended): per-repo installation tokens with `contents:write, metadata/deployments/statuses/checks:read`, no `workflows`. |
| `GITHUB_TOKEN` | | Pilot mode only: one token from Kr8ors. Used when no App is set. |

No token ever reaches the browser.

## Admin CLI (run by Claude on the server)

```sh
node packages/gateway/src/cli.mjs sites
node packages/gateway/src/cli.mjs site add kawiarnia --name "Kawiarnia Pod Lipą" --host cms.kawiarnia.pl \
  --repo kr8ors-clients/kawiarnia --branch main --site-url https://kawiarnia.pl \
  --from /path/to/site-repo/cms [--logo-url https://...] [--trust-note "..."]
node packages/gateway/src/cli.mjs site update-rules kawiarnia --from /path/to/site-repo/cms
node packages/gateway/src/cli.mjs editor add kawiarnia anna@kawiarnia.pl --name "Anna Nowak"
node packages/gateway/src/cli.mjs editor remove kawiarnia anna@kawiarnia.pl   # ends her sessions at once
node packages/gateway/src/cli.mjs editor list kawiarnia
```

The `cms/` folder comes from `astro-sync generate`. The gateway keeps its own copy of the manifest, the schemas and `config.yml`; it never reads them from the repo at save time, so a commit to `cms/` cannot loosen the guard. After `site add` or `update-rules`, reload the server: `systemctl reload kr8ors-cms` (sends SIGHUP). Editor changes apply at once.

## Routes

| Route | Purpose |
|---|---|
| `GET /` and shell files | Polish login shell (`packages/shell/`). |
| `GET /vendor/sveltia-cms/*` | Sveltia CMS 5.1.0 bundle from `node_modules`. |
| `GET /config.yml` | Registry config plus the injected `backend` block, `app_title`, `site_url`, `display_url`, `logo`. |
| `GET /api/site` | `{id, name, siteUrl, logoUrl, trustNote}`. |
| `POST /api/auth/start` | `{email}` -> always `{loginId, pollSecret}` plus the `k8login` cookie. 429 when rate limited. |
| `POST /api/auth/verify` | `{loginId, code}` -> `{token, refreshToken, user}`. |
| `GET /api/auth/poll?l=&p=` | `{status:'pending'}` or `{status:'confirmed', token, refreshToken, user}`. |
| `GET /auth/confirm` | Page with the "Potwierdź logowanie" button. `POST` confirms only with the `k8login` cookie, then 303 to `?ok=1` or `?ok=0`. |
| `GET /auth/authorize` | Sveltia's sign-in popup (shell `auth.html`). |
| `POST /auth/access_token` | Sveltia's refresh: `{grant_type:'refresh_token', refresh_token}` -> `{access_token, refresh_token}`; rotation, and reuse of an old refresh token revokes the session. |
| `GET /api/session`, `POST /api/auth/logout` | Bearer token. |
| `/github/api/v3/*` | REST proxy: reads only, deny by default, session repo only. `/user` and `/user/repository_invitations` are answered here. |
| `POST /github/graphql` | GraphQL proxy: queries on the session repo; the only mutation is `createCommitOnBranch`, checked file by file with astro-sync `validateFile`. |
| `GET /healthz` | `{ok:true}`. |

## Limits

Codes: 6 digits, 30 minutes, 5 wrong tries per login. Starts: 3 per email and 20 per IP per 15 minutes. Wrong codes: 10 per email per day. Sessions: access token 12 h (sliding), refresh token 30 days from login. Uploads: 10 MB per file, 20 MB per request. The database stores only SHA-256 hashes of codes, link secrets and tokens.

## Content Security Policy

Set on every HTML page; the reasons are in `src/static.mjs`. In short: no `unsafe-eval` (the Sveltia bundle has no eval). `https://unpkg.com` is allowed for scripts and fetches, because Sveltia 5.1.0 loads its Polish strings and helper libraries (dayjs, transliterate, and others) from unpkg at runtime. `style-src 'unsafe-inline'` is needed because Svelte injects component CSS. Fonts come from `cdn.jsdelivr.net/fontsource/`.

## Deploy on a small EU VPS (e.g. Hetzner CX22, Falkenstein)

1. Install Node 24 and Caddy. Create user `kr8ors`, copy the project to `/opt/kr8ors-cms`, run `npm ci --omit=dev`.
2. `/etc/kr8ors-cms.env` (mode 600): `NODE_ENV=production`, `DATA_DIR=/var/lib/kr8ors-cms`, `TRUST_PROXY=1`, `SMTP_URL=...`, `MAIL_FROM=...`, `GITHUB_APP_ID=...`, `GITHUB_APP_PRIVATE_KEY_PATH=/etc/kr8ors-cms/app.pem`.
3. systemd unit `/etc/systemd/system/kr8ors-cms.service`:
   ```ini
   [Service]
   User=kr8ors
   EnvironmentFile=/etc/kr8ors-cms.env
   ExecStart=/usr/bin/node /opt/kr8ors-cms/packages/gateway/src/server.mjs
   ExecReload=/bin/kill -HUP $MAINPID
   Restart=on-failure
   NoNewPrivileges=true
   ProtectSystem=strict
   ReadWritePaths=/var/lib/kr8ors-cms
   [Install]
   WantedBy=multi-user.target
   ```
4. Caddyfile (TLS from Let's Encrypt; add one line per client host):
   ```
   cms.kawiarnia.pl, cms.malard.pl {
     reverse_proxy 127.0.0.1:8787
     request_body {
       max_size 21MB
     }
   }
   ```
5. Client DNS: `cms.<domain>` CNAME to the VPS. Then `site add` with that host and reload.
6. Back up `DATA_DIR` daily (SQLite file plus `sites/`).

## Logs

One JSON line per event (`login`, `write_refused`, `write_allowed`, `rest_refused`, `graphql_refused`, `refresh_reuse`, `upstream_error`). Logs carry the site id and session id, never tokens, codes or email addresses.
