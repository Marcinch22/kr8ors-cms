# Vendored libraries (no CDN, no build step)

Downloaded with `npm pack preact@11.2.0 htm@3.1.1` on 2026-12-02 (preact 11.2.0 is the npm `latest` tag that day).

| File | Source in the npm package | Version | Change |
|---|---|---|---|
| `preact.js` | `preact/dist/preact.mjs` | preact 11.2.0 | renamed to `.js`; source map comment removed |
| `hooks.js` | `preact/hooks/dist/hooks.mjs` | preact 11.2.0 | renamed to `.js`; `from"preact"` rewritten to `from"./preact.js"` (CSP `script-src 'self'` blocks inline import maps); source map comment removed |
| `htm.js` | `htm/dist/htm.mjs` | htm 3.1.1 | renamed to `.js` |
| `LICENSE-preact.txt` | `preact/LICENSE` | MIT | none |
| `LICENSE-htm.txt` | `htm/LICENSE` | Apache 2.0 | none |

Files are `.js` because the gateway serves only `.js .css .svg .json .txt` under `/studio/`.

Upgrade: run `npm pack` again in a scratch folder, copy the same files, repeat the changes above, run the pilot site first.
