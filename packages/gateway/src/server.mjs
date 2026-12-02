import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { LIMITS, readConfig } from './config.mjs';
import { openDb, pruneDb } from './db.mjs';
import { drain, HttpError, logEvent, safeRawPath, sendJson } from './http-utils.mjs';
import { createMailer } from './mail.mjs';
import { loadRegistry } from './registry.mjs';
import { createStatic } from './static.mjs';
import { createTokenProvider } from './upstream-token.mjs';
import { createVendorMirror } from './vendor-mirror.mjs';
import { routeAuth } from './routes-auth.mjs';
import { routeContent } from './routes-content.mjs';
import { routeGithub } from './routes-github.mjs';

/** Which site this request is for. Production trusts only the Host header against the registry. */
function resolveSite(ctx, req, url) {
  const bySite = ctx.registry.byHost(req.headers.host);
  if (bySite || ctx.config.production) return bySite;
  const wanted = url.searchParams.get('site');
  if (wanted) return ctx.registry.get(wanted);
  const all = ctx.registry.list();
  return all.length === 1 ? all[0] : null;
}

async function route(ctx, req, res) {
  const rawPath = safeRawPath(req.url);
  if (!rawPath) {
    await drain(req);
    return sendJson(res, 400, { message: 'Nieprawidłowy adres.' });
  }
  const url = new URL(req.url, 'http://gateway.invalid');
  const isRead = req.method === 'GET' || req.method === 'HEAD';
  if (rawPath === '/healthz') return sendJson(res, 200, { ok: true });
  if (isRead && rawPath.startsWith('/vendor/')) {
    // Vendor files embed the origin, so in production only registered hosts may get them.
    if (ctx.config.production && !ctx.registry.byHost(req.headers.host)) return sendJson(res, 404, { message: 'Nie znaleziono.' });
    const origin = `${ctx.config.publicScheme}://${req.headers.host}`;
    if (rawPath.startsWith('/vendor/sveltia-cms/')
      && ctx.static.vendor(res, rawPath.slice('/vendor/sveltia-cms/'.length), req.method, origin)) return undefined;
    if (await ctx.mirror.serve(res, req.url, origin)) return undefined;
    return sendJson(res, 404, { message: 'Nie znaleziono.' });
  }
  const site = resolveSite(ctx, req, url);
  if (!site) return sendJson(res, 404, { message: 'Ta strona nie jest podłączona do CMS.' });
  const env = { site, url, rawPath, origin: `${ctx.config.publicScheme}://${req.headers.host}` };
  if (rawPath.startsWith('/github/')) return routeGithub(ctx, req, res, env);
  if (await routeAuth(ctx, req, res, env)) return undefined;
  if (await routeContent(ctx, req, res, env)) return undefined;
  if (isRead && rawPath.startsWith('/studio/') && ctx.static.studio(res, rawPath.slice('/studio/'.length), req.method)) return undefined;
  // The old Sveltia screen, for Kr8ors staff only; Studio does not link to it.
  if (isRead && rawPath === '/zaawansowane' && ctx.static.shell(res, 'advanced.html', req.method)) return undefined;
  if (isRead) {
    const name = rawPath === '/' ? 'index.html' : rawPath.slice(1);
    if (ctx.static.shell(res, name, req.method)) return undefined;
  }
  await drain(req);
  return sendJson(res, 404, { message: 'Nie znaleziono.' });
}

/**
 * Build the gateway. Every dependency can be swapped for tests: upstreamBase/fetchImpl point at a
 * fake GitHub, dataDir at a temp folder.
 * @param {object} [options] Overrides for readConfig() values plus fetchImpl, shellDir, studioDir, statusCacheMs, quiet.
 */
export function createServer(options = {}) {
  const config = { ...readConfig(options.env ?? process.env), ...options };
  const db = openDb(config.dataDir);
  const log = config.quiet ? () => {} : logEvent;
  const ctx = {
    config,
    db,
    log,
    registry: loadRegistry(config.dataDir),
    mailer: createMailer({ smtpUrl: config.smtpUrl, mailFrom: config.mailFrom, dataDir: config.dataDir, quiet: config.quiet }),
    tokens: createTokenProvider({ ...config, fetchImpl: config.fetchImpl ?? globalThis.fetch }),
    static: createStatic({ shellDir: config.shellDir, studioDir: config.studioDir }),
    mirror: createVendorMirror({ cacheDir: path.join(config.dataDir, 'vendor-cache'), fetchImpl: config.fetchImpl ?? globalThis.fetch }),
    upstreamBase: config.upstreamBase.replace(/\/$/, ''),
    fetchImpl: config.fetchImpl ?? globalThis.fetch,
    treeCache: new Map(),
  };
  const server = http.createServer((req, res) => {
    route(ctx, req, res).catch((error) => {
      if (error instanceof HttpError) return sendJson(res, error.status, { message: error.message });
      log('server_error', { reason: error.message });
      if (!res.headersSent) sendJson(res, 500, { message: 'Coś poszło nie tak. Spróbuj ponownie za chwilę.' });
      else res.destroy();
      return undefined;
    });
  });
  server.requestTimeout = 120_000;
  server.headersTimeout = 20_000;
  const pruneTimer = setInterval(() => pruneDb(db), 60 * 60 * 1000).unref();
  return {
    server,
    ctx,
    listen: (port = config.port, host = config.host) =>
      new Promise((resolve) => server.listen(port, host, () => resolve(server.address()))),
    close: async () => {
      clearInterval(pruneTimer);
      await new Promise((resolve) => server.close(resolve));
      await ctx.mailer.idle();
      db.close();
    },
  };
}

export { LIMITS };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const startup = readConfig();
  // The dev outbox prints login codes to stdout; in production that would put codes in the logs.
  if (startup.production && !startup.smtpUrl) {
    console.error('NODE_ENV=production needs SMTP_URL (login codes must not go to stdout).');
    process.exit(1);
  }
  const gateway = createServer();
  const address = await gateway.listen();
  logEvent('listening', { port: address.port, sites: gateway.ctx.registry.list().length, token: gateway.ctx.tokens.mode });
  // `kill -HUP` reloads sites after `cli.mjs site add` without dropping connections.
  process.on('SIGHUP', () => {
    gateway.ctx.registry.reload();
    logEvent('registry_reloaded', { sites: gateway.ctx.registry.list().length });
  });
  const stop = () => gateway.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
