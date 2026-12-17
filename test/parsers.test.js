import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseFeed, parseStatuspage, parseGcp, parseCisaKev, parseHn, tagItem, cleanText } from '../src/parsers.js';
import { buildSnapshot } from '../src/aggregator.js';

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const json = (name) => JSON.parse(fx(name));
const NOW = Date.parse('2026-12-17T12:00:00Z');

test('parses RSS 2.0 with CDATA and HTML entities', () => {
  const items = parseFeed(fx('rss.xml'), { name: 'Sec' });
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Ransomware gang leaks data stolen from hospital network');
  assert.equal(items[0].link, 'https://example.com/ransomware-hospital');
  assert.equal(items[0].published, '2026-12-17T10:00:00.000Z');
  assert.match(items[0].summary, /zero-day in a VPN appliance & leaked 2 TB\.$/);
  assert.ok(!items[0].summary.includes('<'));
});

test('parses Atom and picks the alternate link', () => {
  const [entry] = parseFeed(fx('atom.xml'), { name: 'Tech' });
  assert.equal(entry.link, 'https://example.org/ai-launch');
  assert.equal(entry.summary, "It's now available for download.");
});

test('rejects non-feed XML', () => {
  assert.throws(() => parseFeed('<html><body>nope</body></html>', { name: 'x' }), /Not an RSS or Atom feed/);
});

test('parses Statuspage summary into status and incidents', () => {
  const { status, items } = parseStatuspage(json('statuspage.json'), { name: 'GitHub', url: 'https://www.githubstatus.com' });
  assert.equal(status.indicator, 'major');
  assert.deepEqual(status.degraded, [{ name: 'Actions', status: 'major_outage' }]);
  assert.equal(items[0].title, 'Disruption with GitHub Actions');
  assert.equal(items[0].severity, 'major');
  assert.equal(items[0].link, 'https://stspg.io/abc');
});

test('Google Cloud: keeps open incidents, drops old resolved ones', () => {
  const { status, items } = parseGcp(json('gcp.json'), { name: 'Google Cloud' }, NOW);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Cloud Run: Elevated error rates in Cloud Run');
  assert.equal(items[0].link, 'https://status.cloud.google.com/incidents/g1');
  assert.equal(status.indicator, 'major');
});

test('CISA KEV: newest first, respects limit, flags ransomware use', () => {
  const items = parseCisaKev(json('kev.json'), { name: 'KEV', limit: 1 });
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'CVE-2026-12345');
  assert.match(items[0].summary, /ransomware/);
  assert.ok(items[0].tags.includes('actively-exploited'));
});

test('Hacker News: falls back to the discussion link for text posts', () => {
  const items = parseHn(json('hn.json'), { name: 'HN' });
  assert.equal(items[1].link, 'https://news.ycombinator.com/item?id=2');
  assert.equal(items[0].summary, '321 points · 88 comments');
});

test('tags items by keyword', () => {
  const t = tagItem({ title: 'Ransomware attack exploits zero-day', summary: 'CVE-2026-1 patched' }).tags;
  for (const tag of ['ransomware', 'zero-day', 'vulnerability']) assert.ok(t.includes(tag), tag);
  assert.ok(!tagItem({ title: 'Paint drying', summary: '' }).tags.length);
});

test('cleanText truncates on a word boundary', () => {
  const out = cleanText('word '.repeat(100), 40);
  assert.ok(out.length <= 40);
  assert.ok(out.endsWith('word…'));
});

test('buildSnapshot combines sources, dedupes, filters by age and reports failures', async () => {
  const sources = {
    hacked: [{ name: 'Sec', type: 'rss' }, { name: 'Sec mirror', type: 'rss' }, { name: 'KEV', type: 'cisa-kev' }],
    down: [{ name: 'GitHub', type: 'statuspage', url: 'https://www.githubstatus.com' }, { name: 'Broken', type: 'statuspage', url: 'https://x' }],
    new: [{ name: 'HN', type: 'hn' }],
  };
  const fetcher = async (s) => {
    if (s.name === 'Broken') throw new Error('HTTP 503');
    if (s.type === 'rss') return { items: parseFeed(fx('rss.xml'), s) };
    if (s.type === 'cisa-kev') return { items: parseCisaKev(json('kev.json'), s) };
    if (s.type === 'statuspage') return parseStatuspage(json('statuspage.json'), s);
    return { items: parseHn(json('hn.json'), s) };
  };
  const snap = await buildSnapshot(sources, { fetcher, now: NOW });

  // Two RSS copies dedupe to 2 items (utm query stripped), plus 1 recent KEV; the 2020 KEV entry is too old.
  assert.equal(snap.streams.hacked.length, 3);
  assert.ok(snap.streams.hacked.every((i) => i.category === 'hacked'));
  assert.equal(snap.streams.down.length, 1);
  assert.equal(snap.streams.new.length, 2);
  assert.equal(snap.services[0].name, 'GitHub'); // major outranks unknown
  assert.equal(snap.services[1].indicator, 'unknown');
  assert.deepEqual(snap.health.filter((h) => !h.ok).map((h) => h.error), ['HTTP 503']);
});

test('briefing: Markdown lists problems, escapes titles and caps each section', async () => {
  const { toMarkdown, headline } = await import('../src/briefing.js');
  const item = (n, extra = {}) => ({ title: `Item *${n}*`, link: `https://x/${n}`, source: 'S', published: '2026-12-17T11:00:00Z', tags: [], ...extra });
  const snap = {
    generatedAt: '2026-12-17T12:00:00Z',
    services: [
      { name: 'GitHub', url: 'https://www.githubstatus.com', indicator: 'major', description: 'Partial System Outage', degraded: [{ name: 'Actions' }] },
      { name: 'Zoom', url: 'https://status.zoom.us', indicator: 'unknown', description: "Couldn't check" },
      { name: 'Cloudflare', url: 'https://www.cloudflarestatus.com', indicator: 'none', description: 'OK' },
    ],
    streams: {
      hacked: Array.from({ length: 12 }, (_, i) => item(i, i === 0 ? { tags: ['actively-exploited'] } : {})),
      down: [],
      new: [item('n')],
    },
    health: [{ ok: true }, { ok: false, name: 'Zoom', error: 'HTTP 503' }],
  };
  const out = toMarkdown(snap, Date.parse('2026-12-17T12:00:00Z'));
  assert.match(out, /\*\*\[GitHub\]\(https:\/\/www\.githubstatus\.com\)\*\*: Partial System Outage \(Actions\)/);
  assert.match(out, /Couldn't check: Zoom/);
  assert.ok(!out.includes('Cloudflare'));
  assert.match(out, /\[Item \\\*0\\\*\]\(https:\/\/x\/0\)/);
  assert.match(out, /## Threats \(12\)/);
  assert.match(out, /and 2 more on the dashboard/);
  assert.match(out, /S · 1h ago · `actively-exploited`/);
  assert.match(out, /Failed: Zoom \(HTTP 503\)/);
  assert.equal(headline(snap), '1 provider with problems, 1 actively exploited');
});

test('feed autodiscovery finds the advertised RSS link in an HTML page', async () => {
  const { discoverFeed, looksLikeFeed } = await import('../src/parsers.js');
  const html = '<html><head><link rel="stylesheet" href="/a.css"><link type="application/rss+xml" rel="alternate" href="/alerts/rss?x=1&amp;y=2"></head></html>';
  assert.equal(discoverFeed(html, 'https://www.example.govt.nz/alerts/'), 'https://www.example.govt.nz/alerts/rss?x=1&y=2');
  assert.equal(discoverFeed('<html><head></head></html>', 'https://x/'), null);
  assert.equal(looksLikeFeed(html), false);
  assert.equal(looksLikeFeed(fx('rss.xml')), true);
  assert.equal(looksLikeFeed(fx('atom.xml')), true);
});

test('tags set on a source are added to its items', async () => {
  const sources = { hacked: [{ name: 'NZ', type: 'rss', tags: ['nz'] }], down: [], new: [] };
  const fetcher = async (s) => ({ items: parseFeed(fx('rss.xml'), s) });
  const snap = await buildSnapshot(sources, { fetcher, now: NOW });
  assert.ok(snap.streams.hacked.every((i) => i.tags.includes('nz')));
  assert.ok(snap.streams.hacked[0].tags.includes('ransomware'), 'keyword tags still applied');
});

test('Teams card: stats, watchlist, NZ section, outages and links', async () => {
  const { toAdaptiveCard, toTeamsMessage, parseWatchlist } = await import('../src/teams.js');
  const it = (title, extra = {}) => ({ title, link: `https://x/${encodeURIComponent(title)}`, source: 'S', published: '2026-12-17T11:00:00Z', tags: [], ...extra });
  const snap = {
    generatedAt: '2026-12-17T12:00:00Z',
    services: [{ name: 'GitHub', url: 'https://www.githubstatus.com', indicator: 'major', description: 'Partial System Outage', degraded: [{ name: 'Actions' }] }],
    streams: {
      hacked: [it('Fortinet [critical] flaw', { tags: ['actively-exploited'] }), it('NZ council breached', { tags: ['nz', 'breach'] })],
      down: [],
      new: [it('New laptop')],
    },
    health: [{ ok: true }, { ok: false, name: 'RNZ', error: 'HTTP 404' }],
  };
  const card = toAdaptiveCard(snap, { title: 'Morning', link: 'https://github.com/o/r/issues/1', watchlist: parseWatchlist(' Fortinet , ,Okta') });
  const text = JSON.stringify(card);
  assert.equal(card.type, 'AdaptiveCard');
  assert.equal(card.version, '1.4');
  assert.match(text, /Your watchlist \(1\)/);
  assert.match(text, /\[Fortinet critical flaw\]\(https:\/\/x\/Fortinet%20%5Bcritical%5D%20flaw\)/, 'brackets stripped from link text');
  assert.match(text, /New Zealand \(1\)/);
  assert.match(text, /\*\*\[GitHub\]\(https:\/\/www\.githubstatus\.com\)\*\*: Partial System Outage \(Actions\)/);
  assert.match(text, /Failed: RNZ/);
  assert.deepEqual(card.actions, [{ type: 'Action.OpenUrl', title: 'Full briefing', url: 'https://github.com/o/r/issues/1' }]);
  const stats = card.body[2].columns.map((c) => c.items[0]);
  assert.deepEqual(stats.map((s) => s.text), ['1', '1', '1']);
  assert.equal(stats[0].color, 'Attention');
  const msg = toTeamsMessage(card);
  assert.equal(msg.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
  // No watchlist section when none is configured
  assert.doesNotMatch(JSON.stringify(toAdaptiveCard(snap)), /Your watchlist/);
});
