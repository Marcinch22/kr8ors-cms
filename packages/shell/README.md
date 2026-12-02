# packages/shell

Static files the gateway serves for each client site: the Polish login screen, the
Sveltia CMS bootstrap and the popup fallback. Plain HTML, CSS and ES modules, no build
step, no external fonts or CDNs, no inline scripts (works with CSP `script-src 'self'`).

## Files

| File | Served at | Job |
|---|---|---|
| `index.html` + `shell.js` | `/` | Login card; after sign-in writes Sveltia's localStorage keys, adds `<link rel="cms-config-url" href="/config.yml">`, loads `/vendor/sveltia-cms/sveltia-cms.js`, watches for sign-out. |
| `auth.html` + `auth.js` | `/auth/authorize` | Popup fallback Sveltia opens. Same login, then the Decap popup handshake with `window.opener` (targetOrigin = `location.origin`). |
| `confirm.html` + `confirm.js` | `/auth/confirm` | Email link page. `?l=&t=` shows a "Potwierdź logowanie" button (form POST to `/auth/confirm`); `?ok=1` / `?ok=0` show the result. |
| `login-flow.js` | `/login-flow.js` | Pure helpers and API calls, importable in Node (no DOM at import). |
| `login-view.js` | `/login-view.js` | DOM of the login card (email step, 6 code boxes, resend, polling), shared by both pages. |
| `shell.css` | `/shell.css` | Card styles, light and dark. Accent colour: `--k8-accent` (default `#0a66ff`). |
| `sveltia-overrides.css` | `/sveltia-overrides.css` | Loaded after Sveltia. Only standard properties (accent-color, focus ring), because Sveltia has no public theming API. |
| `test/login-flow.test.mjs` | not served | Unit tests for the pure helpers. |

The HTML pages reference every asset by an absolute root path (`/shell.css`, `/shell.js`, ...),
so the gateway must serve the files of this folder at `/<file name>`.

## localStorage keys

| Key | Written by | Value |
|---|---|---|
| `kr8ors-cms.token` | shell, popup | Gateway access token (opaque). |
| `kr8ors-cms.refresh` | shell, popup | Gateway refresh token. |
| `sveltia-cms.user` | shell (then Sveltia) | `{backendName:'github', token, refreshToken, name, login, email}` |
| `sveltia-cms.prefs` | shell (merge) | Existing JSON plus `{locale:'pl'}`. |

Sign-out watch (every 2 s): `sveltia-cms.user` missing or without a token on two ticks in
a row means the editor signed out, so the shell calls `POST /api/auth/logout`, clears our
keys and reloads. A different token means Sveltia refreshed it: we copy it into our keys.

## Endpoints used

- `GET /api/site` -> `{id, name, siteUrl, logoUrl, trustNote}`
- `GET /api/session` (Bearer) -> 200 signed in, 401 signed out
- `POST /api/auth/start {email}` -> `{loginId, pollSecret}`
- `POST /api/auth/verify {loginId, code}` -> `{token, refreshToken, user}` or 4xx `{message}`
- `GET /api/auth/poll?l=&p=` every 2 s for up to 30 min -> `{status:'pending'}` or `{status:'confirmed', token, refreshToken, user}`
- `POST /api/auth/logout` (Bearer)
- `POST /auth/confirm` (form fields `l`, `t`), rendered by the gateway
- `GET /config.yml`, `GET /vendor/sveltia-cms/sveltia-cms.js`

## Tests

From the project root: `node --test "packages/shell/test/*.test.mjs"`
(Node 24 does not accept a directory after `--test`.)
