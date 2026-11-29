import { canonicalUrl, normalizeVideoId } from './youtube.js';

export function normalizeStudyUrl(value) {
  if (typeof value !== 'string') return null;

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const videoId = normalizeVideoId(url.href);
  return videoId ? canonicalUrl(videoId) : url.href;
}
