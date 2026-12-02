// Polish texts for the site's build state (contract section 3, "Studio publish texts").

import { relativeTime } from './format.js';

export const PUBLISH_TEXT = {
  saving: 'Zapisuję',
  saved: 'Zapisano. Sprawdzam stan strony.',
  building: 'Strona się buduje',
  live: 'Na żywo',
  failed: 'Zmiana nie weszła. Poprzednia wersja działa.',
  unknown: 'Zapisano. Strona zaktualizuje się w ciągu kilku minut.',
  timeout: 'Zapisano. Strona buduje się dłużej niż zwykle. Sprawdź ją za kilka minut.',
};

export const CONFLICT_TEXT = 'Ktoś zmienił ten wpis w międzyczasie. Odśwież, aby zobaczyć nową wersję.';

function sameCommit(a, b) {
  if (!a || !b) return true;
  return a.startsWith(b) || b.startsWith(a);
}

// Maps a /api/status answer to a publish phase for the commit we just made. A state that
// belongs to an older commit means ours has not been picked up yet, so it is still "building".
export function publishPhase(status, commit) {
  const state = status?.state;
  if (state === 'building') return 'building';
  if (state === 'unknown' || !state) return 'unknown';
  if (!sameCommit(status.commit, commit)) return 'building';
  if (state === 'live') return 'live';
  if (state === 'failed') return 'failed';
  return 'unknown';
}

export function isFinalPhase(phase) {
  return phase === 'live' || phase === 'failed';
}

export function publishText(phase) {
  return PUBLISH_TEXT[phase] ?? '';
}

// The line on the home screen, with a tone for the coloured dot.
export function homeStatusLine(status, now = Date.now()) {
  switch (status?.state) {
    case 'live': {
      const ago = status.updatedAt ? relativeTime(status.updatedAt, now) : '';
      return { tone: 'ok', text: ago ? `Strona działa, ostatnia zmiana ${ago}` : 'Strona działa' };
    }
    case 'building':
      return { tone: 'busy', text: 'Strona się buduje' };
    case 'failed':
      return { tone: 'bad', text: PUBLISH_TEXT.failed };
    case 'unknown':
      return { tone: 'none', text: 'Nie mamy informacji o stanie strony.' };
    default:
      return { tone: 'none', text: 'Nie udało się sprawdzić stanu strony.' };
  }
}
