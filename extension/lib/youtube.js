// Pure URL rules. No browser APIs, no network, no side effects.

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const WATCH_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be']);

function firstPathSegment(pathname) {
  const segment = pathname.split('/').filter(Boolean)[0];
  return segment || null;
}

/**
 * Map a committed browser URL to one stable YouTube video id, or null.
 * Query noise (`t`, `si`, `list`, playback params), page reloads and
 * host aliases all collapse to the same id. Different videos do not.
 */
export function normalizeVideoId(url) {
  if (typeof url !== 'string' || !url) return null;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;

  const host = parsed.hostname.toLowerCase();
  let candidate = null;

  if (WATCH_HOSTS.has(host)) {
    if (parsed.pathname === '/watch') {
      candidate = parsed.searchParams.get('v');
    } else {
      const [kind, id] = parsed.pathname.split('/').filter(Boolean);
      if (kind === 'shorts' || kind === 'embed' || kind === 'live' || kind === 'v') {
        candidate = id || null;
      }
    }
  } else if (SHORT_HOSTS.has(host)) {
    candidate = firstPathSegment(parsed.pathname);
  }

  return candidate && VIDEO_ID.test(candidate) ? candidate : null;
}

export function isValidVideoId(videoId) {
  return typeof videoId === 'string' && VIDEO_ID.test(videoId);
}

export function canonicalUrl(videoId) {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

export function isYouTubeUrl(url) {
  return normalizeVideoId(url) !== null;
}
