// Fetches every configured source, normalises the results and keeps a cached snapshot.
import { readFile } from 'node:fs/promises';
import { parseFeed, parseStatuspage, parseGcp, parseCisaKev, parseHn, tagItem, looksLikeFeed, discoverFeed } from './parsers.js';

const FETCH_TIMEOUT_MS = 15_000;
const DAY = 24 * 3600 * 1000;
// How far back each stream looks. Status feeds go stale fast; news lasts longer.
const MAX_AGE = { hacked: 14 * DAY, down: 3 * DAY, new: 3 * DAY };
const MAX_ITEMS = 200;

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

/** Returns { items, status? } for one source. */
export async function fetchSource(source) {
  switch (source.type) {
    case 'rss':
      return { items: parseFeed(await getFeedText(source.url), source) };
    case 'statuspage':
      return parseStatuspage(await get(new URL('/api/v2/summary.json', source.url).href, 'json'), source);
    case 'gcp':
      return parseGcp(await get(source.url, 'json'), source);
    case 'cisa-kev':
      return { items: parseCisaKev(await get(source.url, 'json'), source) };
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
      const key = it.link.replace(/[?#].*$/, '') || it.id;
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

  const streams = { hacked: [], down: [], new: [] };
  const services = [];
  const health = [];

  results.forEach((r, i) => {
    const { category, source } = jobs[i];
    if (r.status === 'fulfilled') {
      // Tags set on the source in sources.json (e.g. "nz") are added to every item from it.
      const extra = source.tags ?? [];
      streams[category]?.push(...(r.value.items ?? []).map((it) => (extra.length ? { ...it, tags: [...new Set([...(it.tags ?? []), ...extra])] } : it)));
      if (r.value.status) services.push(r.value.status);
      health.push({ name: source.name, category, ok: true, count: r.value.items?.length ?? 0 });
    } else {
      const msg = r.reason?.name === 'TimeoutError' ? 'Timed out' : r.reason?.message ?? String(r.reason);
      health.push({ name: source.name, category, ok: false, error: msg });
      if (source.type === 'statuspage' || source.type === 'gcp') {
        services.push({ name: source.name, url: source.url, indicator: 'unknown', description: `Couldn't check: ${msg}`, degraded: [] });
      }
    }
  });

  const rank = { critical: 0, major: 1, minor: 2, maintenance: 3, unknown: 4, none: 5 };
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
