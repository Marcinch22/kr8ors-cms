import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Only what Sveltia needs to read and commit content. No `workflows`, so a commit can never change
// .github/workflows even if the write guard had a bug.
const INSTALLATION_PERMISSIONS = {
  contents: 'write',
  metadata: 'read',
  deployments: 'read',
  statuses: 'read',
  checks: 'read',
};
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const b64url = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

/** RS256 JWT that authenticates the GitHub App itself (valid 9 minutes, clock skew allowed). */
export function createAppJwt(appId, privateKeyPem, now = Date.now()) {
  const iat = Math.floor(now / 1000) - 60;
  const head = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url({ iat, exp: iat + 600, iss: String(appId) })}`;
  const signature = createSign('RSA-SHA256').update(head).sign(privateKeyPem).toString('base64url');
  return `${head}.${signature}`;
}

async function githubJson(fetchImpl, url, init) {
  const response = await fetchImpl(url, {
    ...init,
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'kr8ors-cms-gateway',
      'x-github-api-version': '2022-11-28', ...init.headers },
  });
  if (!response.ok) throw new Error(`GitHub App request failed: HTTP ${response.status}`);
  return response.json();
}

/**
 * Token source for upstream calls. GitHub App mode mints an installation token limited to the one
 * repository and cached until 5 minutes before expiry; pilot mode uses GITHUB_TOKEN as is. Neither
 * token ever leaves the server.
 * @returns {{ getUpstreamToken: (site: object) => Promise<string>, forget: (site: object) => void, mode: string }}
 */
export function createTokenProvider({ githubAppId, githubAppPrivateKeyPath, githubToken, upstreamBase,
  fetchImpl = globalThis.fetch }) {
  if (githubAppId && githubAppPrivateKeyPath) {
    const pem = readFileSync(githubAppPrivateKeyPath, 'utf8');
    const cache = new Map();
    const mint = async (site) => {
      const auth = { authorization: `Bearer ${createAppJwt(githubAppId, pem)}` };
      const installation = await githubJson(fetchImpl,
        `${upstreamBase}/repos/${site.owner}/${site.repoName}/installation`, { headers: auth });
      const minted = await githubJson(fetchImpl, `${upstreamBase}/app/installations/${installation.id}/access_tokens`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ repositories: [site.repoName], permissions: INSTALLATION_PERMISSIONS }),
      });
      return { token: minted.token, expiresAt: Date.parse(minted.expires_at) };
    };
    return {
      mode: 'app',
      async getUpstreamToken(site) {
        const hit = cache.get(site.repo);
        if (hit && hit.expiresAt - REFRESH_MARGIN_MS > Date.now()) return hit.token;
        const fresh = await mint(site);
        cache.set(site.repo, fresh);
        return fresh.token;
      },
      forget: (site) => cache.delete(site.repo),
    };
  }
  if (githubToken) {
    return { mode: 'pilot', getUpstreamToken: async () => githubToken, forget: () => {} };
  }
  return {
    mode: 'none',
    getUpstreamToken: async () => {
      throw new Error('No GitHub credentials: set GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY_PATH or GITHUB_TOKEN');
    },
    forget: () => {},
  };
}
