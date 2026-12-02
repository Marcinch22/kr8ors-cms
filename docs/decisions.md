# Decisions

One line per decision, newest last.

- 2026-12-02 Base: Sveltia CMS 5.1.0 embedded and pinned, not forked; own small gateway for login (council 2 of 3 seats; Pages CMS thin fork kept as fallback, see docs/council.md).
- 2026-12-02 Schema source: Astro's own `astro sync` output (.astro/collections/*.schema.json) plus a text scan of content.config.ts for folders and image() fields; no second hand-written schema.
- 2026-12-02 Guard: the gateway validates every file in a commit with js-yaml (as Astro does) and JSON Schema before it reaches GitHub; rules are stored on the gateway at connect time, never read from the repo at save time (red team finding 3).
- 2026-12-02 Login: email with a 6-digit code plus a link that needs a POST confirm from the same browser (red team finding 1: link scanners and login theft).
- 2026-12-02 Editors never hold a GitHub token: the browser holds an opaque, revocable gateway session token with a refresh token.
- 2026-12-02 Media: one folder, src/assets/uploads, raster images and PDF only; SVG, HTML and anything under public/ refused (stored XSS risk).
- 2026-12-02 MDX files are not editable in v1: MDX is code (imports, expressions).
- 2026-12-02 Sveltia preview pane off by default; site preview comes from the host's deploy status and the live link.
- 2026-12-02 Windows MAX_PATH: the session folder path is too long for npm installs; the project is mapped to K:\ with subst during this session. The durable project folder must have a short path.
- 2026-12-02 Vendor mirror: Sveltia's runtime downloads from unpkg.com and cdn.jsdelivr.net are rewritten to /vendor/ on the gateway and cached server-side, so editors' browsers contact no third-party host (GDPR). The npm build of Sveltia was tried first and needs a bundler, so the dist build stays.
- 2026-12-02 The save button stays Sveltia's "Zapisz": saving commits, and the host rebuilds the site. A label change to "Opublikuj" would need a patch of Sveltia's Polish strings.
- 2026-12-02 Clients see our own editor ("Studio"), not the Sveltia screen (owner chose the simple right-hand screen). Backend (astro-sync, gateway, login) stays. Plan: docs/02-editor-plan.md.
- 2026-12-02 Scope change: clients can change page tiles (add, remove, move, edit in a side panel), like the Fikołki wireframes canvas. Replaces "no page builder in v1".
- 2026-12-02 Studio stack: Preact 11.2.0 + htm 3.1.1 copied into packages/studio/vendor/ (no CDN, no build step); the bare "preact" import in hooks is rewritten to a relative path because CSP `script-src 'self'` blocks inline import maps.
- 2026-12-02 Studio writes go through a server-side content API: the gateway builds the file, runs validateFile and the same commit guard as the Sveltia proxy, and commits with createCommitOnBranch. The browser never sends file text or GraphQL.
- 2026-12-02 Tiles: a page is `sections: z.array(z.discriminatedUnion('type', ...))`; astro-sync emits widget `tiles` in cms/studio.json; guard errors name the tile ("Kafelek 2 (Baner główny): ...").
- 2026-12-02 Studio previews draw each tile type with its own small template (no preview build server in v1).
- 2026-12-02 /zaawansowane (old Sveltia screen) is unlinked, not role-restricted: it uses the same guarded proxy, so a client who finds it cannot do more than in Studio. Role check is a later option.
- 2026-12-02 Without a host that reports deploy status, Studio says "Zapisano. Strona zaktualizuje się w ciągu kilku minut." instead of a guessed "Na żywo".
