export const DISTRACTION_DOMAINS_KEY = 'study-zone:distraction-domains';

export function normalizeDomain(value) {
  if (typeof value !== 'string') return null;
  const input = value.trim().replace(/\.$/, '');
  if (!input || /[\s/:?#@*%\\]/u.test(input)) return null;
  try {
    const { hostname } = new URL(`https://${input}`);
    const labels = hostname.split('.');
    return hostname.length <= 253 && labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? hostname : null;
  } catch {
    return null;
  }
}

export function readDistractionDomains(value) {
  return Array.isArray(value) ? [...new Set(value.map(normalizeDomain).filter(Boolean))] : [];
}

export function matchesDistractionDomain(url, domains) {
  if (!url) return false;
  const hostname = new URL(url).hostname.replace(/\.$/, '');
  return domains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
}
