# Operations: run Kr8ors CMS

Claude runs these steps for Kr8ors. The owner only does the steps marked **owner**.

## 1. One-time setup (about 1 hour)
1. **owner**: rent a small EU VPS (for example Hetzner, Falkenstein or Helsinki, 2 GB RAM). Give Claude SSH access.
2. **owner**: create a GitHub App for the Kr8ors organisation. Settings:
   - Repository permissions: Contents read and write, Metadata read, Deployments read, Commit statuses read, Checks read. No Workflows permission.
   - Webhook: off. Where can it be installed: only this account.
   - Download the private key (.pem) and give it to Claude through a file, never in chat.
3. **owner**: an EU SMTP account for login emails (sender `cms@kr8ors.com`), with SPF, DKIM and DMARC on the domain.
4. Claude: install Node 24 and Caddy on the VPS, copy this repo to `/opt/kr8ors-cms`, run `npm ci --omit=dev`.
5. Claude: fill `/etc/kr8ors-cms/env` from `deploy/env.example`, install `deploy/kr8ors-cms.service` and `deploy/Caddyfile`, start the service. Check `https://<host>/healthz`.
6. Claude: set up a daily backup of `/var/lib/kr8ors-cms` (SQLite database and site registry) and an external uptime check on `/healthz`.

## 2. Connect a client site (target: under 30 minutes)
1. The site must use Astro content collections with `glob()` loaders (`src/content.config.ts`).
2. On a machine with the site checked out and `npm ci` done:
   ```
   node scripts/connect-site.mjs <siteDir> --id <id> --name "<Client name>" --host cms.<client-domain> \
     --repo <owner>/<repo> --site-url https://<client-domain> --editor "<email>=<Full name>"
   ```
   It runs `astro sync`, writes the site's `cms/` folder, checks all current content against the rules, registers the site and adds the editors. It stops if any current file breaks the rules.
3. Commit the site's `cms/` folder.
4. **owner** (or the client): add a DNS record `cms.<client-domain>` pointing at the VPS.
5. **owner**: install the GitHub App on that one repository ("Only select repositories").
6. Copy the registry to the VPS (`DATA_DIR/sites/<id>/`) and restart the service.
7. Send the editor the address `https://cms.<client-domain>/`.

After a schema change in the site: run `node scripts/connect-site.mjs` again with the same arguments. It updates the rules, including `cms/studio.json` (the field list Studio shows).

Editors open `https://cms.<client-domain>/` and get Studio after login. Pages built from tiles need a collection with `sections: z.array(z.discriminatedUnion('type', [...]))` and one Astro component per tile type; the pilot site (`examples/pilot-site`, collection `pages`) is the template.

## 3. Editors
- Add: `node packages/gateway/src/cli.mjs editor add <siteId> <email> --name "<Full name>"`
- Remove: `node packages/gateway/src/cli.mjs editor remove <siteId> <email>`
- List: `node packages/gateway/src/cli.mjs editor list <siteId>`

## 4. Monthly upkeep (about 30 minutes)
1. Bump `@sveltia/cms` to the newest exact version in `packages/gateway/package.json`, run `npm test`, open the demo (`node scripts/demo-server.mjs examples/pilot-site`) and the live pilot.
2. `npm audit --omit=dev`; fix anything high.
3. Delete `DATA_DIR/vendor-cache/` so the mirror fetches the files the new Sveltia version needs.

## 5. Demo for a prospective client
Studio (what clients see): `node packages/studio/dev/mock-server.mjs examples/pilot-site 8791`, open `http://127.0.0.1:8791/`, log in with any e-mail and the code `123456`. Content stays in memory; nothing goes to GitHub.

Old Sveltia screen (Kr8ors staff only, also served live at `/zaawansowane`):
`node scripts/demo-server.mjs <siteDir>` opens the editor with the site's own content in the browser, with no login and no GitHub. Nothing is saved outside the browser.

## 6. Live test repository
Run the gateway against it locally (Claude does this; the token never leaves the server process):
```
DATA_DIR=data-e2e node packages/gateway/src/cli.mjs site update-rules pilot --from examples/pilot-site/cms
DATA_DIR=data-e2e PORT=8787 GITHUB_TOKEN=$(gh auth token) node packages/gateway/src/server.mjs
```
Open `http://127.0.0.1:8787/`, log in as the pilot editor; the code is in `data-e2e/outbox/`.

`Marcinch22/kr8ors-cms-pilot` (private) was created on 2026-12-02 for the live test. Delete it when it is no longer needed:
```
gh repo delete Marcinch22/kr8ors-cms-pilot --yes
```
(`gh` asks for the `delete_repo` scope the first time.)
