import path from 'node:path';

const DEFAULT_UPSTREAM = 'https://api.github.com';

/**
 * Read gateway settings from environment variables. Options passed to createServer win, so tests
 * can run without touching process.env.
 * @param {NodeJS.ProcessEnv} env
 * @returns {object} Settings.
 */
export function readConfig(env = process.env) {
  return {
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? '127.0.0.1',
    dataDir: path.resolve(env.DATA_DIR ?? './data'),
    production: env.NODE_ENV === 'production',
    publicScheme: env.PUBLIC_SCHEME ?? (env.NODE_ENV === 'production' ? 'https' : 'http'),
    smtpUrl: env.SMTP_URL || null,
    mailFrom: env.MAIL_FROM ?? 'Kr8ors CMS <cms@kr8ors.com>',
    githubAppId: env.GITHUB_APP_ID || null,
    githubAppPrivateKeyPath: env.GITHUB_APP_PRIVATE_KEY_PATH || null,
    githubToken: env.GITHUB_TOKEN || null,
    upstreamBase: DEFAULT_UPSTREAM,
    // Behind Caddy the client IP arrives in X-Forwarded-For; trusting it without a proxy would let
    // anyone pick their own IP and dodge the per-IP rate limit.
    trustProxy: env.TRUST_PROXY === '1',
  };
}

/** Lifetimes and limits in one place so the README and tests can point at them. */
export const LIMITS = {
  codeTtlMs: 30 * 60 * 1000,
  maxCodeAttempts: 5,
  startsPerEmail: { count: 3, windowMs: 15 * 60 * 1000 },
  startsPerIp: { count: 20, windowMs: 15 * 60 * 1000 },
  wrongCodesPerEmail: { count: 10, windowMs: 24 * 60 * 60 * 1000 },
  accessTtlMs: 12 * 60 * 60 * 1000,
  refreshTtlMs: 30 * 24 * 60 * 60 * 1000,
  maxFileBytes: 10 * 1024 * 1024,
  maxGraphqlBodyBytes: 20 * 1024 * 1024,
  maxJsonBodyBytes: 16 * 1024,
  // Studio content saves (pages with many tiles) and image uploads (10 MB as base64 plus JSON).
  maxContentBodyBytes: 512 * 1024,
  maxMediaBodyBytes: 14 * 1024 * 1024,
};
