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

test('Microsoft 365: worst service status, open issues only, marked private', async () => {
  const { parseM365 } = await import('../src/parsers.js');
  const { status, items } = parseM365(json('m365.json'), { name: 'Microsoft 365' });
  assert.equal(status.indicator, 'minor');
  assert.deepEqual(status.degraded, [{ name: 'Exchange Online', status: 'serviceDegradation' }]);
  assert.equal(items.length, 2, 'resolved issue dropped');
  assert.equal(items[0].title, "Exchange Online: Some users can't send email with attachments");
  assert.equal(items[0].severity, 'major');
  assert.equal(items[1].severity, 'minor');
  assert.match(items[0].link, /servicehealth\/:\/alerts\/EX123456$/);
  assert.ok(items.every((i) => i.private && i.tags.includes('m365')));
  assert.ok(status.private);
  const healthy = parseM365({ value: [{ service: 'Teams', status: 'serviceOperational', issues: [] }] }, { name: 'M' });
  assert.equal(healthy.status.indicator, 'none');
  assert.equal(healthy.status.description, 'All services operational');
});

test('Microsoft 365: signs in with client credentials, then reads Graph', async () => {
  const { fetchM365 } = await import('../src/aggregator.js');
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    if (String(url).includes('login.microsoftonline.com')) return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
    return new Response(fx('m365.json'), { status: 200 });
  };
  const env = { M365_TENANT_ID: 'tenant-1', M365_CLIENT_ID: 'app-1', M365_CLIENT_SECRET: 's3cret' };
  const r = await fetchM365({ name: 'Microsoft 365' }, { env, fetchImpl });
  assert.equal(r.items.length, 2);
  assert.match(calls[0].url, /login\.microsoftonline\.com\/tenant-1\/oauth2\/v2\.0\/token$/);
  assert.match(String(calls[0].opts.body), /grant_type=client_credentials/);
  assert.match(String(calls[0].opts.body), /scope=https%3A%2F%2Fgraph\.microsoft\.com%2F\.default/);
  assert.match(calls[1].url, /graph\.microsoft\.com\/v1\.0\/admin\/serviceAnnouncement\/healthOverviews\?\$expand=issues/);
  assert.equal(calls[1].opts.headers.Authorization, 'Bearer tok');

  const none = await fetchM365({ name: 'Microsoft 365' }, { env: {}, fetchImpl });
  assert.equal(none.skipped, true);
  assert.equal(none.status.description, 'Public status page');
});

test('public Markdown briefing leaves out Microsoft 365 tenant data', async () => {
  const { toMarkdown } = await import('../src/briefing.js');
  const { parseM365 } = await import('../src/parsers.js');
  const m = parseM365(json('m365.json'), { name: 'Microsoft 365' });
  const snap = {
    generatedAt: '2026-12-17T12:00:00Z',
    services: [m.status],
    streams: { hacked: [], down: m.items, new: [] },
    health: [{ name: 'Microsoft 365', ok: false, error: 'Microsoft sign-in failed', private: true }],
  };
  const md = toMarkdown(snap, NOW);
  assert.doesNotMatch(md, /Exchange|Microsoft 365|EX123456/);
  assert.match(md, /All monitored services operational/);
});

test('dedupe ignores tracking queries but keeps #fragments apart', async () => {
  const mk = (link) => ({ title: link, link, source: 'S', published: '2026-12-17T11:00:00Z' });
  const sources = { hacked: [], down: [{ name: 'A', type: 'x' }], new: [] };
  const fetcher = async () => ({ items: [mk('https://a/x?utm_source=rss'), mk('https://a/x'), mk('https://admin/#/alerts/EX1'), mk('https://admin/#/alerts/TM2')] });
  const snap = await buildSnapshot(sources, { fetcher, now: NOW });
  assert.deepEqual(snap.streams.down.map((i) => i.link).sort(), ['https://a/x?utm_source=rss', 'https://admin/#/alerts/EX1', 'https://admin/#/alerts/TM2']);
});

test('outage stories from news feeds also appear on the Outages tab', async () => {
  const mk = (title, n) => ({ id: String(n), title, link: `https://news/${n}`, source: 'BleepingComputer', published: '2026-12-17T11:00:00Z' });
  const sources = { hacked: [{ name: 'BC', type: 'x' }], down: [], new: [{ name: 'Verge', type: 'y' }] };
  const fetcher = async (s) => ({
    items: s.name === 'BC'
      ? [mk('Microsoft 365 outage blocks access to Outlook and Teams', 1), mk('FBI shuts down botnet in crackdown', 2)]
      : [mk('Microsoft 365 outage blocks access to Outlook and Teams', 1), mk('Slack is down for thousands of users', 3), mk('New phone launched', 4)],
  });
  const snap = await buildSnapshot(sources, { fetcher, now: NOW });
  const titles = snap.streams.down.map((i) => i.title).sort();
  assert.deepEqual(titles, ['Microsoft 365 outage blocks access to Outlook and Teams', 'Slack is down for thousands of users']);
  assert.ok(snap.streams.down.every((i) => i.fromNews && i.tags.includes('in-the-news') && i.category === 'down'));
  assert.equal(snap.streams.hacked.length, 2, 'original stories stay where they were');
});

test('Microsoft 365 without tenant access links to the public status page', async () => {
  const sources = { hacked: [], down: [{ name: 'Microsoft 365', type: 'm365', downdetector: 'microsoft-365' }], new: [] };
  const { fetchM365 } = await import('../src/aggregator.js');
  const snap = await buildSnapshot(sources, { fetcher: (s) => fetchM365(s, { env: {} }), now: NOW });
  assert.equal(snap.services.length, 1);
  assert.equal(snap.services[0].indicator, 'link');
  assert.equal(snap.services[0].url, 'https://status.cloud.microsoft');
  assert.equal(snap.services[0].reports, 'https://downdetector.co.nz/status/microsoft-365/');
  assert.equal(snap.services[0].private, undefined, 'nothing from the tenant, so it can go on the public site');
  assert.deepEqual(snap.health, [{ name: 'Microsoft 365', category: 'down', ok: true, count: 0, skipped: true, private: true }]);
});

test('status lights link to Downdetector user reports when a page name is set', async () => {
  const { buildSnapshot } = await import('../src/aggregator.js');
  const sources = { hacked: [], new: [], down: [
    { name: 'GitHub', type: 'statuspage', url: 'https://www.githubstatus.com', downdetector: 'github' },
    { name: 'npm', type: 'statuspage', url: 'https://status.npmjs.org' },
  ] };
  const fetcher = async (s) => { if (s.name === 'npm') throw new Error('HTTP 403'); return { items: [], status: { name: s.name, url: s.url, indicator: 'none', description: 'ok', degraded: [] } }; };
  const snap = await buildSnapshot(sources, { fetcher, now: new Date('2026-12-17T00:00:00Z') });
  assert.equal(snap.services.find((s) => s.name === 'GitHub').reports, 'https://downdetector.co.nz/status/github/');
  assert.equal(snap.services.find((s) => s.name === 'npm').reports, undefined);
});

test('Microsoft stories are tagged, and a feed limit keeps busy feeds short', async () => {
  assert.ok(tagItem({ title: 'Exchange Online mail delays in Australia and NZ' }).tags.includes('microsoft'));
  assert.ok(tagItem({ title: 'Patch now: Windows SMB flaw exploited' }).tags.includes('microsoft'));
  assert.ok(!tagItem({ title: 'New windows open for Apple developers' }).tags.includes('microsoft'));
  const { fetchSource } = await import('../src/aggregator.js');
  const link = await fetchSource({ name: 'Microsoft Teams', type: 'link', url: 'https://status.cloud.microsoft' });
  assert.equal(link.status.indicator, 'link');
});

test('briefings are named by the New Zealand time they run', async () => {
  const { briefingName } = await import('../src/briefing.js');
  // NZDT (+13): 6am, 12pm, 6pm on 17 Dec 2026, each started a few minutes late.
  assert.equal(briefingName('2026-12-16T17:03:00Z'), 'Morning');
  assert.equal(briefingName('2026-12-16T23:04:00Z'), 'Midday');
  assert.equal(briefingName('2026-12-17T05:10:00Z'), 'Evening');
  // NZST (+12) in July.
  assert.equal(briefingName('2026-07-01T18:00:00Z'), 'Morning');
  // A scheduled run started hours late keeps the name of the briefing it was scheduled as.
  assert.equal(briefingName('2026-12-21T12:29:00Z', 'Pacific/Auckland', 'Evening'), 'Evening');
  assert.equal(briefingName('2026-12-21T12:29:00Z', 'Pacific/Auckland', ''), 'Morning');
  // ...and the day it was scheduled for (1:29am Tue 22 Dec belongs to Monday evening).
  const { briefingDay } = await import('../src/briefing.js');
  const day = (d) => new Intl.DateTimeFormat('en-NZ', { timeZone: 'Pacific/Auckland', day: 'numeric' }).format(d);
  assert.equal(day(briefingDay('2026-12-21T12:29:00Z', 'Pacific/Auckland', 'Evening')), '21');
  assert.equal(day(briefingDay('2026-12-21T05:10:00Z', 'Pacific/Auckland', 'Evening')), '21');
  assert.equal(day(briefingDay('2026-12-20T20:22:00Z', 'Pacific/Auckland', 'Morning')), '21');
});
