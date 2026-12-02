# Plan: own editor "Studio" (v1.1), replaces the Sveltia screen for clients

Status 2026-12-02: built and verified live (see the status table in docs/01-plan.md). Interface details: docs/03-studio-contract.md.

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
- Project lives in C:SERSMARCIDEVKR8ORS-CMS (SHORT PATH: NPM BREAKS PAST 260 CHARACTERS ON WINDOWS).
- Tests: `npm test` (glob `packages/*/test/*.test.mjs`; `node --test <dir>/` does not work on Node 24).
- Local gateway: `DATA_DIR=<project>/data-e2e PORT=8787 GITHUB_TOKEN=$(gh auth token) node packages/gateway/src/server.mjs`; site `pilot` and editor `anna@kawiarnia-pilot.example` are registered there; login codes appear in `data-e2e/outbox/`.
- Demo without login: `node scripts/demo-server.mjs examples/pilot-site <port>`.
- House style hook: no em dash characters in any file.

## Build contract (2026-12-02, written before the build session starts)
Goal hook from the owner: "finish this and hand me a finished cms". Build Studio v1 for real (it doubles as the clickable mockup); the owner reviews the working editor instead of a static mockup. Changed from step 0 above because the owner asked for a finished CMS without pauses.

### 1. astro-sync: `cms/studio.json` (new output, next to config.yml)
```
{ "version": 1, "collections": [ { "name", "label", "icon", "folder", "extension", "format",
    "identifier", "fields": [Field] } ], "media": { "folder": "src/assets/uploads" } }
Field = { name, label, hint?, required, widget, ...limits }
widget: string {minlength,maxlength,pattern:[re,msg]} | text | number {min,max,int} | boolean | date
      | select {options, multiple} | image | list {field | fields, min, max} | object {fields}
      | markdown (the body of .md files, name "body")
      | tiles {types: [{ type, label, icon, fields }], min, max}
```
- `tiles` comes from `z.array(z.discriminatedUnion('type', [...]))`: JSON Schema `items.anyOf` whose members each have a `type` property with `const` or a one-value `enum`.
- Image fields anywhere (also inside tiles and lists) are listed in manifest `imageFields` as dotted paths without indexes (`sections.image`); `validateFile` checks them.
- `gateway site add / update-rules` also copy `studio.json` into the registry.

### 2. Pilot site: a `pages` collection with tiles
`src/content/pages/*.json`: `{ title, description, sections: [...] }`, tile types: `hero` (heading, text, image, buttonText, buttonLink), `textImage` (heading, text, image, imageSide: left|right), `cards` (heading, items: [{title, text, price?}] 1..6), `faq` (heading, items: [{q, a}] 1..10). One Astro component per tile type; `src/pages/[...slug].astro` renders pages; `home.json` renders at `/`. `astro build` must pass. Push the change to the private repo `Marcinch22/kr8ors-cms-pilot` and run `update-rules` for site `pilot` in `data-e2e/`.

### 3. Gateway content API (Bearer session, JSON, Polish `message` on errors)
| Route | Result |
|---|---|
| `GET /api/content` | `{site:{name,siteUrl}, collections:[{name,label,icon,count}]}` |
| `GET /api/content/schema` | the site's `studio.json` |
| `GET /api/content/:c` | `{entries:[{id,title,date?,image?}]}` |
| `GET /api/content/:c/:id` | `{id,path,sha,data,body?}`; image values as repo paths (`src/assets/uploads/x.png`) |
| `PUT /api/content/:c/:id` `{data,body?,sha}` | build file (js-yaml or JSON), image repo paths -> paths relative to the entry, `validateFile`, commit with `createCommitOnBranch`; `{sha,commit}`; 409 if the file changed since `sha`; 422 `{errors:[{field,message}]}` |
| `POST /api/content/:c` `{data,body?}` | new entry, id = transliterated slug of the identifier; 409 if it exists |
| `DELETE /api/content/:c/:id?sha=` | delete |
| `POST /api/media` `{filename, contentBase64}` | commit one image into the media folder (png, jpg, webp, avif, max 10 MB); `{path}` |
| `GET /api/media?path=` | image bytes from the repo (for previews) |
| `GET /api/status` | `{state:'live'|'building'|'failed'|'unknown', commit, updatedAt, siteUrl}` from commit statuses, check runs and deployments of the branch head |
| `GET /api/content/:c/:id/history` | `[{sha,date,author,message}]` |
| `POST /api/content/:c/:id/restore` `{sha}` | new commit with that version's content, validated |
Commit messages in Polish, for example `Zmiana: Blog „Tytuł” (Anna Kowalska)`. Static: serve `packages/studio/**` at `/studio/` (safe segments only). `/zaawansowane` serves the old Sveltia boot page for Kr8ors staff.

### 4. Studio UI (`packages/studio/`) and shell
- Preact 11.2.0 + htm 3.1.1 ESM files copied into `packages/studio/vendor/` with their licences; no CDN, no build step.
- After login, the shell loads `/studio/app.js` instead of Sveltia; the old Sveltia boot moves to `packages/shell/advanced.html`.
- Screens: home tiles (collections) + status line; entry list; entry form; page editor where `tiles` fields show as a column of tile previews: click a tile -> side panel with its fields, add tile (type picker), remove (with undo), move up/down (drag plus arrow buttons); publish flow "Opublikuj" -> "Zapisuję" -> "Strona się buduje" -> "Na żywo"; history + "Przywróć tę wersję". UX rules above apply.

### 5. Done means (in addition to the list above)
`npm test` passes; live run on the pilot repo through the browser pane: log in by code, edit a tile on `home`, add a tile, move one, publish, see the new content after `astro build` of the pushed commit, restore an older version; 5 forged API calls refused.
Parallel build: three subagents with separate folders (astro-sync + pilot, gateway API, studio + shell), the contract above fixed first.
