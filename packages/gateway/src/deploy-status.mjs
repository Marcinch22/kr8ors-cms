// GET /api/status: is the newest commit on the site branch live? Built from the commit statuses,
// check runs and deployments GitHub reports for the branch head.
import { readHead, restJson } from './content-github.mjs';
import { sendJson } from './http-utils.mjs';

const CACHE_MS = 4000;

const CHECK_FAILED = new Set(['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'stale']);
const DEPLOY_STATES = { success: 'success', inactive: 'success', failure: 'failure', error: 'failure',
  pending: 'pending', queued: 'pending', in_progress: 'pending' };

const statusSignals = (body) => (body?.statuses ?? []).map((s) => ({
  state: s.state === 'success' ? 'success' : s.state === 'pending' ? 'pending' : 'failure',
  at: s.updated_at ?? s.created_at,
}));

const checkSignals = (body) => (body?.check_runs ?? []).map((run) => {
  if (run.status !== 'completed') return { state: 'pending', at: run.started_at };
  return { state: CHECK_FAILED.has(run.conclusion) ? 'failure' : 'success', at: run.completed_at };
});

/** The newest deployment of the head and its newest status (GitHub lists both newest first). */
async function deploymentSignals(ctx, site, head) {
  const list = await restJson(ctx, site, 'deployments', { sha: head, per_page: '5' });
  const latest = Array.isArray(list.body) ? list.body[0] : null;
  if (!latest || !/^\d{1,12}$/.test(String(latest.id))) return [];
  const statuses = await restJson(ctx, site, `deployments/${latest.id}/statuses`, { per_page: '5' });
  const newest = Array.isArray(statuses.body) ? statuses.body[0] : null;
  if (!newest) return [{ state: 'pending', at: latest.created_at }];
  const state = DEPLOY_STATES[newest.state];
  return state ? [{ state, at: newest.created_at }] : [];
}

/**
 * Fold all signals into one state: anything still running means building; otherwise the newest
 * finished signal decides between live and failed; nothing reported is unknown.
 */
export function foldSignals(signals) {
  if (signals.length === 0) return { state: 'unknown', at: null };
  if (signals.some((s) => s.state === 'pending')) return { state: 'building', at: latestAt(signals) };
  const newest = [...signals].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))[0];
  return { state: newest.state === 'success' ? 'live' : 'failed', at: newest.at ?? null };
}

const latestAt = (signals) => signals.map((s) => s.at).filter(Boolean).sort().at(-1) ?? null;

async function computeStatus(ctx, site) {
  const { head, committedDate } = await readHead(ctx, site);
  const [statuses, checks, deployments] = await Promise.all([
    restJson(ctx, site, `commits/${head}/status`),
    restJson(ctx, site, `commits/${head}/check-runs`),
    deploymentSignals(ctx, site, head),
  ]);
  const signals = [
    ...(statuses.status === 200 ? statusSignals(statuses.body) : []),
    ...(checks.status === 200 ? checkSignals(checks.body) : []),
    ...deployments,
  ];
  const { state, at } = foldSignals(signals);
  return { state, commit: head, updatedAt: at ?? committedDate ?? null, siteUrl: site.siteUrl ?? null };
}

/** GET /api/status, cached a few seconds per site because Studio polls it every 5 s. */
export async function deployStatus({ ctx, res, site }) {
  ctx.statusCache ??= new Map();
  const hit = ctx.statusCache.get(site.id);
  if (hit && hit.until > Date.now()) return sendJson(res, 200, hit.value);
  const value = await computeStatus(ctx, site);
  ctx.statusCache.set(site.id, { value, until: Date.now() + (ctx.config.statusCacheMs ?? CACHE_MS) });
  return sendJson(res, 200, value);
}
