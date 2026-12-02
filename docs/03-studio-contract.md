# Studio v1: interface details (fixed before the parallel build)

Adds the details the build contract in `docs/02-editor-plan.md` leaves open. Where the two differ, this file wins.

## 1. `cms/studio.json` (astro-sync writes it; gateway stores a copy; Studio renders from it)
```
{ "version": 1,
  "collections": [{ "name": "pages", "label": "Strony", "icon": "page", "folder": "src/content/pages",
                    "extension": "json", "format": "json", "identifier": "title", "fields": [Field] }],
  "media": { "folder": "src/assets/uploads" } }
```
- `icon` is a key Studio maps to its own inline SVG: `page`, `post`, `people`, `search`, `list` (default). astro-sync picks it from the collection name (`pages` page, `blog` post, `team` people, `seo-pages` search) or `cms/overrides.json` `collections.<name>.icon`.
- `identifier`: the field used as the entry title and for the new entry's slug (same rule as `identifier_field` today).
- Field common keys: `name`, `label`, `hint?`, `required` (boolean, always present), `widget`, `default?`.
- Widgets and their extra keys:
  - `string` `{minlength?, maxlength?, pattern?: [regex, polishMessage]}`; `text` (multi-line) same keys
  - `number` `{min?, max?, int: boolean}`; `boolean`; `date` (value `YYYY-MM-DD`)
  - `select` `{options: string[], optionLabels?: {value: label}, multiple?: boolean}`
  - `image` (value: repo path, see section 3)
  - `list` `{field: Field}` (list of single values) or `{fields: Field[]}` (list of objects), plus `min?`, `max?`
  - `object` `{fields}`; `markdown` (only the body of `.md` files, `name: "body"`)
  - `tiles` `{types: [{type, label, icon, fields}], min?, max?}`. The `type` discriminator is not in `fields`.
- Tile type icon keys: `hero`, `textImage`, `cards`, `faq`, default `tile`. Tile labels in Polish (hero "Baner główny", textImage "Tekst ze zdjęciem", cards "Karty oferty", faq "Pytania i odpowiedzi"); a `.describe()` on the union member wins.
- `imageSide` style enums get `optionLabels` from the Polish label map (`left` "Z lewej", `right` "Z prawej").

## 2. Manifest (guard) changes
- `imageFields` hold dotted paths without indexes, also inside tiles and lists: `sections.image`. `validateFile` already walks arrays.
- Errors inside a tile name the tile field and position in Polish, for example `Kafelek 2 (Baner główny): „Nagłówek” może mieć najwyżej 80 znaków.` Never a raw list of errors from every union branch.

## 3. Gateway content API
All routes: `Authorization: Bearer <access token>` (same session as `/api/session`; 401 `{message}` when expired), JSON bodies, Polish `{message}` on every error. A site without `studio.json` in the registry answers 404 `{message:'Edytor nie jest jeszcze włączony dla tej strony.'}`.
- Entry id: file name without extension, `^[a-z0-9][a-z0-9-]{0,80}$`; entry path `${folder}/${id}.${extension}`; only files directly in the folder.
- `GET` returns image values as repo paths (`src/assets/uploads/x.png`); `PUT`/`POST` receive repo paths and the gateway writes paths relative to the entry file (`../../assets/uploads/x.png`, `./x.png` in the same folder), as Astro's `image()` needs.
- Dates: YAML dates come back as `YYYY-MM-DD` strings.
- `sha` is the git blob sha of the entry file; the gateway computes the new one locally after a commit.
- Commits go through GraphQL `createCommitOnBranch` on `site.branch` with `expectedHeadOid` = current head, built and validated server-side (`validateFile` with a `fileExists` that checks the head tree). The browser never sends file text or GraphQL.
- Commit messages: `Zmiana: <Collection label> „<title>” (<editor name>)`, `Nowy wpis: ...`, `Usunięcie: ...`, `Przywrócenie: ... z <YYYY-MM-DD HH:MM>`, `Zdjęcie: <file> (<editor name>)`.
- History `author` = the editor name in the trailing parentheses of the message, else the git author name.
- `POST /api/media`: name transliterated and sanitised, extension png/jpg/jpeg/webp/avif, content must match the extension by magic bytes, max 10 MB decoded, a free name is chosen if taken (`-2`, `-3`).
- `GET /api/media?path=`: only clean paths under `src/` with an image extension; bytes from GitHub; `content-type` by extension, `x-content-type-options: nosniff`, `content-security-policy: default-src 'none'; sandbox`, `cache-control: private, max-age=300`. Studio fetches it with the Bearer header and shows a `blob:` URL (an `<img src>` cannot send the header).
- `GET /api/media` (no `path`): `{images:[{path,name}]}`, the image files in the media folder (for the photo picker).
- `GET /api/status` states: `live` (latest status, check or deployment of the head succeeded), `building` (any pending, queued or in progress), `failed` (latest one failed or errored), `unknown` (nothing reported).
- Static: `GET /studio/<path>` serves `packages/studio/` files (segments `^[A-Za-z0-9_.-]+$`, none starting with `.`; extensions .js .css .svg .json .txt; never `test/`, `dev/` or `mockup/`). `GET /zaawansowane` serves `packages/shell/advanced.html` (old Sveltia boot; not linked from Studio).

- Studio publish texts: after `PUT` answers, poll `/api/status` every 5 s for up to 10 min: `building` "Strona się buduje", `live` with `commit` equal to the new commit "Na żywo" plus "Zobacz stronę" (`siteUrl`), `failed` "Zmiana nie weszła. Poprzednia wersja działa.", `unknown` "Zapisano. Strona zaktualizuje się w ciągu kilku minut." (honest when the host reports nothing).

## 4. Shell to Studio hand-over
After login the shell clears its card, adds class `k8-studio` on `<html>`, loads `/studio/studio.css` and calls:
```
const { mountStudio } = await import('/studio/app.js');
mountStudio(document.getElementById('k8-app'), {
  site,                 // GET /api/site answer: {name, siteUrl, ...}
  user,                 // {name, email, ...} from login or /api/session
  getToken,             // () => current access token
  refresh,              // async () => new access token, or null when the session ended (shell then shows login)
  signOut,              // async () => logs out and shows the login card
});
```
`refresh` uses `POST /auth/access_token` `{grant_type:'refresh_token', refresh_token}` and stores the new pair under the existing localStorage keys. Studio retries a request once after a 401 with the refreshed token.

## 5. Ownership in the parallel build
| Worker | Owns (writes only here) |
|---|---|
| A | `packages/astro-sync/**`, `examples/pilot-site/**` (not `node_modules`, not `.astro`) |
| B | `packages/gateway/**` (including `test/helpers.mjs` and the fake GitHub) |
| C | `packages/studio/**`, `packages/shell/**` |
Nobody edits `docs/`, root `package.json` or another worker's folders; the lead integrates. Shared rules: files under 300 lines, functions under 50 lines, no em dash character anywhere, no secrets, Polish user text, English code and comments, `npm test` stays green.
