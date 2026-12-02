# Council input: Astro CMS for Kr8ors clients (2026-12-02)

## Outcome (accepted by owner)
A Kr8ors client opens `cms.<their-domain>`, logs in with an email link (no GitHub account), edits texts, images and blog posts of their Astro site in a Polish interface, clicks "Opublikuj", and sees "your change is live" within 3 minutes. Kr8ors connects a new Astro site in under 30 minutes, and the CMS fields are generated from the site's own Astro content schema.
Out of scope v1: drag-and-drop page builder, e-commerce, non-GitHub Git hosts, billing.

## Who
- Kr8ors = one-person Polish agency (owner hates technical work; Claude Code does all technical work). Many small client sites, Astro 5, hosted on Vercel/Cloudflare.
- Editors = non-technical Polish SMB owners. Target: "Apple-like" ease, European expectations (GDPR, EU hosting, Polish UI).

## Research facts (verified in code, 2026-12-02)
### Pages CMS 3.0 (MIT, Ronan Berder, single maintainer)
- 3.0 is a full rewrite released 2026-12-01 (3.0.1 on 12-02). React SPA + Hono API, TypeScript, ~120k LOC, 259 tests, Playwright e2e with a fake GitHub server.
- Runs on Node (libSQL/SQLite file) or Cloudflare Workers (D1). Better Auth: email one-time code (Resend), Google, GitHub. Collaborators invited by email, no GitHub account. Commits via GitHub App installation tokens. One install = many client repos.
- `.pages.yml` per repo; fields: string, text, number, boolean, date, select, image, file, rich-text, code, reference, object, block, uuid. Content i18n built in. Plugin system (`pagescms.config.ts`).
- UI i18n via Lingui: en, de, es, fr, ja, pt-BR, zh-CN. No Polish. Branding needs a patch.
- Gaps: no deploy/build status, no preview, editors see a branch menu, drafts only in browser, roles only in paid hosted tier.
### Sveltia CMS 5.1 (MIT, Kohei Yoshino, single maintainer)
- Svelte 5 SPA, no server, ~175k LOC, 1056 test files, released very often. Decap-compatible config; `CMS.init({config})` JS API, register widgets/previews/custom pages. Embeddable via npm/CDN at `/admin` of each site.
- Polish UI already exists (36 locales). Deploy/build status badge from GitHub commit statuses/deployments. Editorial workflow (PR-based). Content i18n strong. Rich text via Lexical. A `test-repo` in-browser backend exists.
- Login without GitHub: only via "Sveltia CMS Additions" (separate MIT repo, Cloudflare Worker + GitHub App, username/password accounts, roles, entry locks, comments). Additions is brand new (3 stars, pushed 2026-12-02). No email magic link.
- Weak points: UI dense and generic (not Apple-simple), Git concepts visible, branding limited to logo/title, "Sveltia" strings in some messages.
### Astro side
- Client sites use `src/content.config.ts` with Zod schemas (example: kr8ors-site `seo-pages` collection with enums, regex, max lengths, arrays of objects). `astro sync` can emit JSON Schemas per collection in `.astro/collections/` (to verify).
- A save that violates the Zod schema breaks `astro build` = the site does not deploy.

## Options on the table
- A. Thin fork of Pages CMS 3.0: add Polish catalog, Kr8ors branding, deploy-status plugin, Astro-schema -> `.pages.yml` generator. Self-host one instance for all clients (Node + SQLite on a small EU VPS, or Cloudflare).
- B. Sveltia CMS embedded (not forked) at each site's `/admin`, config generated from Astro schemas, plus Sveltia Additions for non-GitHub login.
- C. Build an own small CMS (own editor UI + own gateway), borrowing ideas from both.
- D. Hybrid: Sveltia editor UI + own small auth gateway (email magic link -> GitHub App token proxy) instead of Additions.
The shared piece in every option: an "astro-sync" generator that turns Astro content schemas into CMS config, plus a validation step so a save cannot break `astro build`.
