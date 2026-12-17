// Builds the morning briefing as a Microsoft Teams Adaptive Card and posts it to a
// Teams Workflows webhook ("Post to a channel when a webhook request is received").
import { ago, headline } from './briefing.js';

const PER_SECTION = 5;
const SEV_COLOUR = { critical: 'Attention', major: 'Attention', minor: 'Warning', maintenance: 'Accent' };

function matchesWatch(item, terms) {
  const hay = `${item.title} ${item.summary ?? ''} ${item.source}`.toLowerCase();
  return terms.some((t) => hay.includes(t));
}

export function parseWatchlist(text) {
  return String(text ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
}

// Adaptive Card markdown: keep link text from breaking the [text](url) syntax.
const linkText = (s) => String(s ?? '').replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();

function heading(text) {
  return { type: 'TextBlock', text, weight: 'Bolder', size: 'Medium', spacing: 'Large', separator: true, wrap: true };
}

function itemBlocks(items, now) {
  return items.map((it) => ({
    type: 'Container',
    spacing: 'Small',
    items: [
      { type: 'TextBlock', text: `[${linkText(it.title)}](${it.link})`, wrap: true },
      {
        type: 'TextBlock',
        text: [it.source, ago(it.published, now), it.tags?.includes('nz') ? 'NZ' : null, it.tags?.includes('actively-exploited') ? '⚠ actively exploited' : null, it.tags?.includes('m365') ? (it.tags.includes('incident') ? 'incident' : 'advisory') : null]
          .filter(Boolean)
          .join(' · '),
        isSubtle: true,
        size: 'Small',
        spacing: 'None',
        wrap: true,
      },
    ],
  }));
}

function stat(value, label, alert) {
  return {
    type: 'Column',
    width: 'stretch',
    items: [
      { type: 'TextBlock', text: String(value), size: 'ExtraLarge', weight: 'Bolder', color: alert && value > 0 ? 'Attention' : 'Default' },
      { type: 'TextBlock', text: label, isSubtle: true, size: 'Small', spacing: 'None', wrap: true },
    ],
  };
}

/**
 * @param snap      snapshot from buildSnapshot
 * @param options   { title, link (full briefing URL), dashboardUrl, watchlist: string[], now }
 */
export function toAdaptiveCard(snap, { title, link, dashboardUrl, watchlist = [], now = Date.now() } = {}) {
  const problems = snap.services.filter((s) => !['none', 'unknown', 'link'].includes(s.indicator));
  const exploited = snap.streams.hacked.filter((i) => i.tags?.includes('actively-exploited')).length;
  const all = [...snap.streams.hacked, ...snap.streams.down, ...snap.streams.new];
  const watched = watchlist.length ? all.filter((it) => matchesWatch(it, watchlist)) : [];
  const nz = all.filter((it) => it.tags?.includes('nz'));
  const failed = snap.health.filter((h) => !h.ok);

  const body = [
    { type: 'TextBlock', text: title ?? 'SystemUpdate morning briefing', size: 'Large', weight: 'Bolder', wrap: true },
    { type: 'TextBlock', text: headline(snap), isSubtle: true, spacing: 'None', wrap: true },
    {
      type: 'ColumnSet',
      spacing: 'Medium',
      columns: [
        stat(problems.length, 'providers with problems', true),
        stat(exploited, 'actively exploited', true),
        stat(snap.streams.new.length, 'latest stories', false),
      ],
    },
  ];

  if (watchlist.length) {
    body.push(heading(`Your watchlist (${watched.length})`));
    body.push(
      ...(watched.length
        ? itemBlocks(watched.slice(0, PER_SECTION), now)
        : [{ type: 'TextBlock', text: `Nothing today for ${watchlist.join(', ')}.`, isSubtle: true, wrap: true }])
    );
  }

  body.push(heading('Outages right now'));
  if (!problems.length) body.push({ type: 'TextBlock', text: '✅ All monitored providers operational', wrap: true });
  for (const s of problems) {
    const named = s.degraded?.filter((d) => !s.description.includes(d.name)) ?? [];
    const parts = named.length ? ` (${named.map((d) => d.name).join(', ')})` : '';
    body.push({
      type: 'TextBlock',
      text: `**[${linkText(s.name)}](${s.url})**: ${s.description}${parts}`,
      color: SEV_COLOUR[s.indicator] ?? 'Default',
      wrap: true,
      spacing: 'Small',
    });
  }

  // Incidents before advisories, newest first within each.
  const m365 = snap.streams.down.filter((it) => it.tags?.includes('m365')).sort((a, b) => (b.severity === 'major') - (a.severity === 'major'));
  if (m365.length) {
    body.push({ type: 'TextBlock', text: `Microsoft 365 issues (${m365.length})`, weight: 'Bolder', spacing: 'Medium', wrap: true });
    body.push(...itemBlocks(m365.slice(0, PER_SECTION), now));
  }

  const inNews = snap.streams.down.filter((it) => it.fromNews);
  if (inNews.length) {
    body.push({ type: 'TextBlock', text: `Reported in the news (${inNews.length})`, weight: 'Bolder', spacing: 'Medium', wrap: true });
    body.push(...itemBlocks(inNews.slice(0, PER_SECTION), now));
  }

  if (nz.length) {
    body.push(heading(`New Zealand (${nz.length})`));
    body.push(...itemBlocks(nz.slice(0, PER_SECTION), now));
  }

  for (const [key, label] of [['hacked', 'Threats'], ['new', 'Latest']]) {
    const items = snap.streams[key];
    body.push(heading(`${label} (${items.length})`));
    body.push(...(items.length ? itemBlocks(items.slice(0, PER_SECTION), now) : [{ type: 'TextBlock', text: 'Nothing in this window', isSubtle: true }]));
  }

  body.push({
    type: 'TextBlock',
    text: `${snap.health.length - failed.length} of ${snap.health.length} sources OK${failed.length ? `. Failed: ${failed.map((f) => f.name).join(', ')}` : ''}`,
    isSubtle: true,
    size: 'Small',
    spacing: 'Large',
    wrap: true,
  });

  const actions = [];
  if (link) actions.push({ type: 'Action.OpenUrl', title: 'Full briefing', url: link });
  if (dashboardUrl) actions.push({ type: 'Action.OpenUrl', title: 'Open dashboard', url: dashboardUrl });

  return {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    msteams: { width: 'Full' },
    body,
    ...(actions.length ? { actions } : {}),
  };
}

/** The message envelope Teams Workflows expects. */
export function toTeamsMessage(card) {
  return {
    type: 'message',
    attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: card }],
  };
}

export async function postToTeams(webhookUrl, card) {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(toTeamsMessage(card)),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Teams returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
}
