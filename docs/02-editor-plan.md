# Plan: own editor "Studio" (v1.1), replaces the Sveltia screen for clients

Decided by the owner on 2026-12-02: clients see our own simple editor (the "right" screen), not Sveltia CMS. Reason: Sveltia's screen is dense and not "almost Apple-like". This was the preserved dissent of council seat 1 (docs/council.md).

## Scope change (owner, 2026-12-02): tiles the client can change
The client must be able to change the tiles (sections) of their own pages, "a bit like the Fikołki wireframes artifact" (https://claude.ai/artifact/WcjQ1T5Qs5jn9KY5WbKpba, a Design canvas where you click an element and edit it in a side panel). This replaces "Out of scope v1: drag-and-drop page builder" from _discover. Required behaviour:
- A page is shown as a column of tiles that look like the real sections (hero, text with photo, offer cards, gallery, FAQ, contact, opening hours).
- Click a tile: a side panel opens with its fields (text, photo, button text and link). Changes show on the tile at once.
- Add a tile from a short list of allowed tile types, remove a tile (with undo), move a tile up or down (drag, plus arrow buttons for phones and accessibility).
- The client cannot break the layout: only tile types the site defines, only their fields, limits from the schema.
How it maps to Astro (recommendation, decide in the mockup session):
- Each editable page is an entry with `sections: z.array(z.discriminatedUnion('type', [...]))`; one Astro component per tile type renders it on the real site. astro-sync maps the discriminated union to tile types (JSON Schema `anyOf` with a `type` const) and the guard validates it like any other field.
- Tile previews in Studio: first version draws each tile type with a small Studio template in the site's colours (fast, no build server). Later option: an iframe of a preview build with `data-cms-tile` markers for click-to-edit on the real page.
- The pilot site gets a `pages` collection with 4 tile types to prove it end to end.
The mockup (step 0) must show this: the page as tiles, the side panel, add/remove/move.

## What stays (done, tested, do not rewrite)
- `packages/astro-sync`: Astro schema -> fields (`cms/config.yml` field lists) + guard (`validateFile`, `isPathAllowed`).
- `packages/gateway`: email-code login, sessions, site registry, GitHub token handling (`upstream-token.mjs`), vendor mirror, admin CLI.
- `packages/shell`: Polish login card (`login-flow.js`, `login-view.js`). After login it currently loads Sveltia; change that step to load Studio.
- 68 tests (`npm test`). They must keep passing.

## What changes
- New package `packages/studio/`: the editor UI, served by the gateway at `/` after login.
- New content API in the gateway (`/api/content/*`). The gateway builds the file text itself (js-yaml dump, same as Astro reads), runs `validateFile`, and commits server-side with `createCommitOnBranch`. The browser never sends raw files or GraphQL. This is simpler and safer than the Sveltia proxy.
- Sveltia stays reachable only for Kr8ors staff at `/zaawansowane` until Studio v1 is accepted; then decide whether to remove it and the `/github/*` proxy.

## Step 0: clickable mockup first (1 session), owner approves before any API code
Static HTML in `packages/studio/mockup/`, Polish, light and dark, phone width 360px. Screens:
1. Home: "Co chcesz dziś zmienić?" with one large tile per collection (icon, Polish label, count) and a site status line ("Strona działa, ostatnia zmiana 5 min temu" / "Strona się buduje" / "Zmiana nie weszła. Poprzednia wersja działa.").
2. List of entries of one collection: title, date, small photo; "Dodaj wpis" button.
3. Edit form: fields from the schema, character counters, inline Polish errors, photo picker with drag and drop, text editor with bold, headings, lists and links only.
4. Publish flow: "Opublikuj" -> "Zapisuję" -> "Strona się buduje" -> "Na żywo" with "Zobacz stronę"; failure text as above.
5. History of one entry: date, person, "Przywróć tę wersję".
Show it with the Artifact tool or the browser pane; get the owner's "ok" or changes.

## Content API (gateway), proposal
| Method and path | Does |
|---|---|
| `GET /api/content` | collections with label, icon, count, plus site status |
| `GET /api/content/:collection` | entries: id, title, date, image, updated |
| `GET /api/content/:collection/:id` | field values + body + file sha |
| `PUT /api/content/:collection/:id` | save: build file, validate, commit; 409 if the file changed since the sha the editor loaded |
| `POST /api/content/:collection` | new entry (slug from title, Polish characters transliterated) |
| `DELETE /api/content/:collection/:id` | delete with confirm |
| `POST /api/media` | upload one image (png, jpg, webp, avif; max 10 MB) into the media folder |
| `GET /api/status` | deploy state of the branch head from GitHub commit statuses, check runs and deployments |
| `GET /api/history/:collection/:id`, `POST .../restore` | commits touching the file; restore = new commit with the old content |
Every write goes through `validateFile` and `isPathAllowed`; reuse the guard code, never a second copy.

## UX rules (designer seat, docs/council.md)
1. Business words only. Never branch, commit, YAML, repo.
2. Nothing goes live without "Opublikuj". Unsaved changes stay in the browser only, with a "Masz niezapisane zmiany" note.
3. Honest live status after every publish.
4. Undo always: history plus restore.
5. Few choices, no invalid state: dropdowns from enums, counters from max length, "Opublikuj" blocked until valid.
Plus: one primary button per screen, large tap targets, system font, no CDN (GDPR), works on a phone.

## Frontend stack, recommendation
No build step, served from the gateway: ES modules + Preact and htm copied into `packages/studio/vendor/` (pinned, no CDN). The worker may pick Svelte + Vite instead if it records why in `docs/decisions.md`.

## Done means
- The owner approved the mockup.
- On the live pilot (`Marcinch22/kr8ors-cms-pilot`, local gateway): log in by code, change a blog title and photo, add a new post, publish, see "Na żywo" or the honest failure text, restore an older version.
- 5 forged API requests are refused (wrong path, too long title, other collection's schema, missing image, file changed meanwhile).
- `npm test` passes, including new tests for the content API.
- docs/operations.md and docs/01-plan.md updated.

## Stop and ask the owner before
Writing to a real client repository, creating the GitHub App, sending real email, deploying the gateway.

## Environment notes
- Project must sit in a short path (npm breaks past 260 characters on Windows).
- Tests: `npm test` (glob `packages/*/test/*.test.mjs`; `node --test <dir>/` does not work on Node 24).
- Local gateway: `DATA_DIR=<project>/data-e2e PORT=8787 GITHUB_TOKEN=$(gh auth token) node packages/gateway/src/server.mjs`; site `pilot` and editor `anna@kawiarnia-pilot.example` are registered there; login codes appear in `data-e2e/outbox/`.
- Demo without login: `node scripts/demo-server.mjs examples/pilot-site <port>`.
- House style hook: no em dash characters in any file.
