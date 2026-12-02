# Council and red team record (2026-12-02)

Input: `_discover/council-input.md`. Minds from The Best Ones brain (board 7 plus four more), each speaking from its documented positions.

## Options
- A: thin fork of Pages CMS 3.0
- B: Sveltia CMS embedded + Sveltia CMS Additions for login
- C: own CMS built from scratch
- D: Sveltia CMS embedded + own small login gateway

## Seats
| Seat | Minds | Verdict | Main reason |
|---|---|---|---|
| 1 Software craft | Ousterhout, Hickey, Beck | B now, D as step 2 | Embedding keeps our interface small; the Astro schema stays the single source; `astro-sync` is the one deep module |
| 2 Product UX and data | Litt, Kleppmann, Willison + Apple-grade designer | A | Email-code login exists; tokens stay server-side; a server can validate before commit |
| 3 Operations | Majors, Larson, Hashimoto | D ("D-lite") | No fork of a one-day-old rewrite; small instrumented gateway; pin versions, upgrade monthly |

Chosen: **D**. It also meets seat 2's conditions: the gateway keeps GitHub tokens server-side and validates every file before the commit.

## Preserved dissent
- Seat 2: D puts login security in our own code. If Pages CMS 3.x stays stable for a quarter and accepts a Polish catalogue, A becomes cheaper.
- Seat 3 (Larson): if Sveltia CMS Additions matures (stable releases for 6 months, email login), B beats D because Kr8ors would stop owning the gateway.
- Seat 1 (Hickey, Ousterhout): Sveltia's UI is dense; reopen A or C after the pilot if editors trip over it.

## Designer seat: 5 UX rules
1. Business words only: never branch, commit, YAML.
2. Draft is safe, publishing is deliberate.
3. Honest live status: saved, building, live, or "the change did not go live, the previous version still works".
4. Undo always (history, restore a version).
5. Few choices, no invalid state: dropdowns from enums, counters from max length, publishing blocked until valid.

## Red team: findings that changed the build
1. Email link could hand a session to an attacker (link scanners): link now needs a POST confirm from the browser that started the login; other devices use the code.
2. GraphQL and REST could bypass a string-match guard or reach other client repos: deny-by-default proxy, parsed GraphQL, one allowed mutation (`createCommitOnBranch`), tokens minted for one repo without the workflows permission.
3. Guard rules in the repo could be widened by a save: rules live on the gateway; whole-segment path matching; code files, `cms/`, `.github/`, `.mdx`, SVG and `public/` refused.
4. SSRF via `//evil.com` paths: upstream URLs are rebuilt from validated segments on a fixed host.
5. Sveltia rewrites `api_root` to `/api/v3`: routes and injected config follow Sveltia's real behaviour.
6. YAML parser mismatch: the guard parses with js-yaml exactly as Astro does; an unquoted date in a text field is refused.
7. Expired session sent editors to a GitHub screen: refresh tokens through `/auth/access_token`.

## Falsifiable experiments still open
- Seat 1: 10 edits by a non-technical person, 3 of them invalid; all 3 must be refused in the editor.
- Seat 3: onboard 3 real sites, median under 30 minutes; 20 injected invalid saves, 0 reach `main`.
- Seat 2: a non-technical person finds "Opublikuj" without help; change live in under 3 minutes.
