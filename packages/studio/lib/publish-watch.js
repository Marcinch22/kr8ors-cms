// After a save, polls /api/status every 5 s for up to 10 min and reports the publish phase.
// Timers are injectable so tests run without waiting.

import { isFinalPhase, publishPhase } from './status-text.js';

export const WATCH_INTERVAL_MS = 5000;
export const WATCH_LIMIT_MS = 10 * 60 * 1000;

export function watchPublish({
  getStatus,
  commit,
  onPhase,
  now = Date.now,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (id) => clearTimeout(id),
  intervalMs = WATCH_INTERVAL_MS,
  limitMs = WATCH_LIMIT_MS,
}) {
  const startedAt = now();
  let timer = null;
  let stopped = false;
  let last = 'saved';
  const stop = () => {
    stopped = true;
    if (timer !== null) cancel(timer);
  };
  const tick = async () => {
    if (stopped) return;
    const result = await getStatus().catch(() => null);
    if (stopped) return;
    if (result?.ok) {
      last = publishPhase(result.data, commit);
      onPhase(last, result.data);
      if (isFinalPhase(last)) return stop();
    }
    if (now() - startedAt >= limitMs) {
      stop();
      if (last === 'building' || last === 'saved') onPhase('timeout', result?.data);
      return;
    }
    timer = schedule(tick, intervalMs);
  };
  onPhase('saved');
  timer = schedule(tick, intervalMs);
  return stop;
}
