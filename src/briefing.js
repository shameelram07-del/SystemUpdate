// Turns a snapshot into a readable briefing, as plain text or Markdown.

const PER_SECTION = 10;

export function ago(iso, now = Date.now()) {
  if (!iso) return '';
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (m < 1) return 'just now';
  return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

/** Drops anything marked private (your Microsoft 365 tenant's health) for public output. */
export function publicOnly(snap) {
  const keep = (x) => !x.private;
  return {
    ...snap,
    services: snap.services.filter(keep),
    streams: Object.fromEntries(Object.entries(snap.streams).map(([k, v]) => [k, v.filter(keep)])),
    health: snap.health.filter(keep),
  };
}

function split(snap) {
  return {
    problems: snap.services.filter((s) => !['none', 'unknown', 'link'].includes(s.indicator)),
    unchecked: snap.services.filter((s) => s.indicator === 'unknown'),
    failed: snap.health.filter((h) => !h.ok),
  };
}

const SECTIONS = [
  ['hacked', 'Threats', 'THREATS'],
  ['down', 'Outages', 'OUTAGES'],
  ['new', 'Latest', 'LATEST'],
];

export function toText(snap, now = Date.now()) {
  const { problems, unchecked, failed } = split(snap);
  const out = [`SystemUpdate briefing · ${new Date(snap.generatedAt).toLocaleString()}`, '', 'DOWN RIGHT NOW'];
  if (!problems.length) out.push('  All monitored services operational');
  for (const s of problems) out.push(`  [${s.indicator}] ${s.name}: ${s.description}`);
  if (unchecked.length) out.push(`  (couldn't check: ${unchecked.map((s) => s.name).join(', ')})`);
  for (const [key, , label] of SECTIONS) {
    out.push('', label);
    const items = snap.streams[key].slice(0, PER_SECTION);
    if (!items.length) out.push('  Nothing in this window');
    for (const it of items) out.push(`  • ${it.title}`, `    ${it.source} · ${ago(it.published, now)} · ${it.link}`);
  }
  if (failed.length) out.push('', `${failed.length} source(s) failed: ${failed.map((f) => `${f.name} (${f.error})`).join(', ')}`);
  return out.join('\n');
}

const md = (s) => String(s ?? '').replace(/([\\`*_[\]<>|])/g, '\\$1');

export function toMarkdown(snap, now = Date.now()) {
  snap = publicOnly(snap);
  const { problems, unchecked, failed } = split(snap);
  const out = ['## Down right now', ''];
  if (!problems.length) out.push('✅ All monitored services operational');
  for (const s of problems) {
    const parts = s.degraded?.length ? ` (${s.degraded.map((d) => md(d.name)).join(', ')})` : '';
    out.push(`- **[${md(s.name)}](${s.url})**: ${md(s.description)}${parts}`);
  }
  if (unchecked.length) out.push('', `_Couldn't check: ${unchecked.map((s) => md(s.name)).join(', ')}_`);

  for (const [key, title] of SECTIONS) {
    const all = snap.streams[key];
    out.push('', `## ${title}${all.length ? ` (${all.length})` : ''}`, '');
    if (!all.length) out.push('_Nothing in this window_');
    for (const it of all.slice(0, PER_SECTION)) {
      const tags = it.tags?.length ? ` · \`${it.tags.join('` `')}\`` : '';
      out.push(`- [${md(it.title)}](${it.link})  `, `  ${md(it.source)} · ${ago(it.published, now)}${tags}`);
    }
    if (all.length > PER_SECTION) out.push(`- _…and ${all.length - PER_SECTION} more on the dashboard_`);
  }

  out.push('', '---', `${snap.health.length - failed.length} of ${snap.health.length} sources OK.`);
  if (failed.length) out.push(`Failed: ${failed.map((f) => `${md(f.name)} (${md(f.error)})`).join(', ')}`);
  return out.join('\n');
}

/** One-line headline for an issue title or notification. */
export function headline(snap) {
  const { problems } = split(snap);
  const exploited = snap.streams.hacked.filter((i) => i.tags?.includes('actively-exploited')).length;
  const bits = [problems.length ? `${problems.length} provider${problems.length > 1 ? 's' : ''} with problems` : 'all providers up'];
  if (exploited) bits.push(`${exploited} actively exploited`);
  return bits.join(', ');
}

// "Morning", "Midday" or "Evening" for the 6am, 12pm and 6pm briefings. The scheduled workflow
// says which one it is (BRIEFING_SLOT), because GitHub can start a run hours late; a run by hand
// is named by the local time.
export function briefingName(when, tz = 'Pacific/Auckland', slot = process.env.BRIEFING_SLOT) {
  if (['Morning', 'Midday', 'Evening'].includes(slot)) return slot;
  const hour = Number(new Intl.DateTimeFormat('en-NZ', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date(when)));
  return hour < 10 ? 'Morning' : hour < 15 ? 'Midday' : 'Evening';
}

// The day a briefing belongs to: an Evening briefing that GitHub starts after midnight is still the previous day's.
export function briefingDay(when, tz = 'Pacific/Auckland', slot = process.env.BRIEFING_SLOT) {
  const d = new Date(when);
  const hour = Number(new Intl.DateTimeFormat('en-NZ', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(d));
  return slot === 'Evening' && hour < 12 ? new Date(d.getTime() - 24 * 3600_000) : d;
}
