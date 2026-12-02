# Kr8ors CMS (working name)

Git-based CMS for Kr8ors client sites built with Astro. Editors are non-technical Polish small-business owners. Kr8ors runs one gateway for all client sites.

## Where things live
| Need | Go to |
|---|---|
| Why this exists, outcome, constraints | `_discover/` |
| Plan, architecture, HTTP contract | `docs/01-plan.md` |
| Why Sveltia + own gateway (council, red team) | `docs/council.md` |
| One-line decisions | `docs/decisions.md` |
| Connect a client site, add an editor, deploy | `docs/operations.md` |
| Astro schema to CMS config + guard validator | `packages/astro-sync/` |
| Login, sessions, guarded GitHub proxy, admin CLI | `packages/gateway/` |
| Polish login screen served by the gateway | `packages/shell/` |
| Studio, the client editor (tiles, publish, history) | `packages/studio/`, contract `docs/03-studio-contract.md` |
| Studio demo without GitHub | `node packages/studio/dev/mock-server.mjs examples/pilot-site 8791` |
| Test site used by tests and the demo | `examples/pilot-site/` |
| Editor demo without login (seeded, in-browser) | `node scripts/demo-server.mjs examples/pilot-site` |

## Rules
- Tests: `npm test` from the root (node:test). All must pass before a commit.
- The Astro schema is the single source of truth. Never hand-edit a site's `cms/` folder: run `astro-sync generate`.
- Never weaken the gateway guard (path allowlist, GraphQL allowlist, schema check) without a red-team note in `docs/council.md`.
- Sveltia CMS is pinned (`@sveltia/cms` exact version). Upgrade once a month on the pilot site first.
- Stop and ask the owner before: anything that writes to a real client repo, creating a GitHub App, sending real email, or deploying the gateway.
- Windows: keep the project in a short path; npm installs break past 260 characters.
