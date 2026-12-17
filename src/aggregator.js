// Fetches every configured source, normalises the results and keeps a cached snapshot.
import { readFile } from 'node:fs/promises';
import { parseFeed, parseStatuspage, parseGcp, parseCisaKev, parseHn, parseM365, tagItem, looksLikeFeed, discoverFeed } from './parsers.js';

const FETCH_TIMEOUT_MS = 15_000;
const DAY = 24 * 3600 * 1000;
// How far back each stream looks. Status feeds go stale fast; news lasts longer.
const MAX_AGE = { hacked: 14 * DAY, down: 3 * DAY, new: 3 * DAY };
const MAX_ITEMS = 200;
// Headline phrases that mean a service is down. Deliberately avoids bare "down" ("shuts down", "crackdown").
const DOWNDETECTOR = 'https://downdetector.co.nz';
const OUTAGE_NEWS = /\b(outages?|(is|are|goes|went|was|were) down|down for (some|many|thousands|millions|users|customers)|disruptions?|not working|unavailable|service (issues|problems))\b/i;

export async function loadSources(path = new URL('../config/sources.json', import.meta.url)) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function get(url, as) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'SystemUpdate/0.1 (tech news dashboard)',
      Accept: as === 'json' ? 'application/json' : 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return as === 'json' ? res.json() : res.text();
}

/** Fetches a feed; if the URL is a web page instead, follows the feed link the page advertises. */
async function getFeedText(url) {
  const body = await get(url, 'text');
  if (looksLikeFeed(body)) return body;
  const feedUrl = discoverFeed(body, url);
  if (!feedUrl) throw new Error('No RSS or Atom feed found at this address');
  return get(feedUrl, 'text');
}

// Microsoft 365 service health via Microsoft Graph, using an Entra ID app registration with the
// application permission ServiceHealth.Read.All (admin consent). Credentials come from the environment.
const GRAPH_HEALTH = 'https://graph.microsoft.com/v1.0/admin/serviceAnnouncement/healthOverviews?$expand=issues';
let graphToken = null; // { value, expires }

export function m365Credentials(env = process.env) {
  const { M365_TENANT_ID: tenant, M365_CLIENT_ID: clientId, M365_CLIENT_SECRET: secret } = env;
  return tenant && clientId && secret ? { tenant, clientId, secret } : null;
}

async function graphAccessToken({ tenant, clientId, secret }, fetchImpl) {
  if (graphToken && graphToken.expires > Date.now() + 60_000) return graphToken.value;
  const res = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret, scope: 'https://graph.microsoft.com/.default' }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const json = await res.json().catch(() => ({}));
  // Report Microsoft's error code (e.g. AADSTS7000215 = wrong secret) but never the secret itself.
  if (!res.ok) throw new Error(`Microsoft sign-in failed: ${json.error_codes?.[0] ? `AADSTS${json.error_codes[0]}` : json.error ?? `HTTP ${res.status}`}`);
  graphToken = { value: json.access_token, expires: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return graphToken.value;
}

export async function fetchM365(source, { env = process.env, fetchImpl = fetch } = {}) {
  const creds = m365Credentials(env);
  if (!creds) {
    return {
      skipped: true,
      // Without tenant access, the light links to Microsoft's public status page (it isn't read, so it isn't private).
      status: { name: source.name, url: 'https://status.cloud.microsoft', indicator: 'link', description: 'Public status page', degraded: [] },
      items: [],
    };
  }
  const token = await graphAccessToken(creds, fetchImpl);
  const res = await fetchImpl(GRAPH_HEALTH, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (res.status === 403) throw new Error('Graph refused access: grant ServiceHealth.Read.All with admin consent');
  if (!res.ok) throw new Error(`Graph HTTP ${res.status}`);
  return parseM365(await res.json(), source);
}

/** Returns { items, status? } for one source. */
export async function fetchSource(source) {
  switch (source.type) {
    case 'rss':
      return { items: parseFeed(await getFeedText(source.url), source).slice(0, source.limit ?? Infinity) };
    case 'link':
      // A provider with no readable status feed: a light that links to its status page (and Downdetector).
      return { items: [], status: { name: source.name, url: source.url, indicator: 'link', description: 'Public status page', degraded: [] } };
    case 'statuspage':
      return parseStatuspage(await get(new URL('/api/v2/summary.json', source.url).href, 'json'), source);
    case 'gcp':
      return parseGcp(await get(source.url, 'json'), source);
    case 'cisa-kev':
      return { items: parseCisaKev(await get(source.url, 'json'), source) };
    case 'm365':
      return fetchM365(source);
    case 'hn':
      return { items: parseHn(await get(source.url, 'json'), source) };
    default:
      throw new Error(`Unknown source type "${source.type}"`);
  }
}

function finalise(items, category, now) {
  const seen = new Set();
  return items
    .filter((it) => it.title && it.link)
    .filter((it) => !it.published || now - Date.parse(it.published) <= MAX_AGE[category])
    .filter((it) => {
      // Same story from two feeds: ignore query strings (tracking), but keep #fragments, which
      // single-page apps such as the Microsoft 365 admin centre use to tell items apart.
      const key = it.link.replace(/\?[^#]*/, '') || it.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((it) => tagItem({ ...it, category }))
    .sort((a, b) => (b.published ?? '').localeCompare(a.published ?? ''))
    .slice(0, MAX_ITEMS);
}

export async function buildSnapshot(sources, { fetcher = fetchSource, now = Date.now() } = {}) {
  const jobs = Object.entries(sources).flatMap(([category, list]) =>
    list.map((source) => ({ category, source }))
  );

  const results = await Promise.allSettled(jobs.map((j) => fetcher(j.source)));
  // User reports for a provider, from Downdetector NZ (set "downdetector" to its page name in sources.json).
  const withReports = (status, source) => (source.downdetector ? { ...status, reports: `${DOWNDETECTOR}/status/${source.downdetector}/` } : status);

  const streams = { hacked: [], down: [], new: [] };
  const services = [];
  const health = [];

  results.forEach((r, i) => {
    const { category, source } = jobs[i];
    if (r.status === 'fulfilled') {
      // Tags set on the source in sources.json (e.g. "nz") are added to every item from it.
      const extra = source.tags ?? [];
      streams[category]?.push(...(r.value.items ?? []).map((it) => (extra.length ? { ...it, tags: [...new Set([...(it.tags ?? []), ...extra])] } : it)));
      if (r.value.status) services.push(withReports(r.value.status, source));
      if (source.type !== 'link') health.push({ name: source.name, category, ok: true, count: r.value.items?.length ?? 0, ...(r.value.skipped ? { skipped: true } : {}), ...(source.type === 'm365' ? { private: true } : {}) });
    } else {
      const msg = r.reason?.name === 'TimeoutError' ? 'Timed out' : r.reason?.message ?? String(r.reason);
      health.push({ name: source.name, category, ok: false, error: msg, ...(source.type === 'm365' ? { private: true } : {}) });
      if (['statuspage', 'gcp', 'm365'].includes(source.type)) {
        services.push(withReports({ name: source.name, url: source.url, indicator: 'unknown', description: `Couldn't check: ${msg}`, degraded: [], ...(source.type === 'm365' ? { private: true } : {}) }, source));
      }
    }
  });

  // Outage reports from the news feeds also appear on the Outages tab ("Reported in the news").
  // This is how big outages without a public status feed (e.g. Microsoft 365) show up.
  const seenNews = new Set();
  for (const it of [...streams.hacked, ...streams.new]) {
    if (!OUTAGE_NEWS.test(it.title) || seenNews.has(it.link)) continue;
    seenNews.add(it.link);
    streams.down.push({ ...it, id: `news-${it.id}`, fromNews: true, tags: [...new Set([...(it.tags ?? []), 'in-the-news'])] });
  }

  const rank = { critical: 0, major: 1, minor: 2, maintenance: 3, link: 4, unknown: 5, none: 6 };
  services.sort((a, b) => (rank[a.indicator] ?? 4) - (rank[b.indicator] ?? 4) || a.name.localeCompare(b.name));

  return {
    generatedAt: new Date(now).toISOString(),
    services,
    streams: {
      hacked: finalise(streams.hacked, 'hacked', now),
      down: finalise(streams.down, 'down', now),
      new: finalise(streams.new, 'new', now),
    },
    health,
  };
}

/** Keeps one snapshot in memory and refreshes it on a timer; concurrent callers share one refresh. */
export function createCache({ refreshMs, loader = loadSources, build = buildSnapshot }) {
  let snapshot = null;
  let inflight = null;

  async function refresh() {
    inflight ??= (async () => {
      try {
        snapshot = await build(await loader());
        return snapshot;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  async function get() {
    if (!snapshot || Date.now() - Date.parse(snapshot.generatedAt) > refreshMs) return refresh();
    return snapshot;
  }

  return { get, refresh };
}
