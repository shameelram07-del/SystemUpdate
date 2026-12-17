// Pure parsers: raw feed text/JSON in, normalised items out. No network here,
// so every source type can be tested against fixtures.
import { XMLParser } from 'fast-xml-parser';

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: false,
});

const SUMMARY_MAX = 280;

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

function text(v) {
  if (v == null) return '';
  if (typeof v === 'object') return text(v['#text'] ?? '');
  return String(v);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function cleanText(html, max = SUMMARY_MAX) {
  let s = text(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
  if (max && s.length > max) s = s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
  return s;
}

function toIso(v) {
  const t = Date.parse(text(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function atomLink(link) {
  const links = asArray(link);
  const alt = links.find((l) => typeof l === 'object' && (!l['@_rel'] || l['@_rel'] === 'alternate'));
  const chosen = alt ?? links[0];
  return typeof chosen === 'object' ? chosen['@_href'] ?? text(chosen) : text(chosen);
}

/** RSS 2.0, RSS 1.0 (RDF) and Atom. */
export function parseFeed(body, source) {
  const doc = xml.parse(body);
  const rssItems = doc.rss?.channel?.item ?? doc['rdf:RDF']?.item;
  if (rssItems) {
    return asArray(rssItems).map((it) => {
      const link = text(it.link) || text(it.guid);
      return {
        id: text(it.guid) || link || text(it.title),
        source: source.name,
        title: cleanText(it.title, 0),
        link,
        summary: cleanText(it.description ?? it['content:encoded']),
        published: toIso(it.pubDate ?? it['dc:date']),
      };
    });
  }
  const entries = doc.feed?.entry;
  if (entries !== undefined) {
    return asArray(entries).map((e) => {
      const link = atomLink(e.link);
      return {
        id: text(e.id) || link,
        source: source.name,
        title: cleanText(e.title, 0),
        link,
        summary: cleanText(e.summary ?? e.content),
        published: toIso(e.published ?? e.updated),
      };
    });
  }
  throw new Error('Not an RSS or Atom feed');
}

/** True if the text looks like an RSS, RDF or Atom document rather than an HTML page. */
export function looksLikeFeed(body) {
  return /<(rss|feed|rdf:RDF)[\s>]/i.test(String(body).slice(0, 5000));
}

/**
 * Feed autodiscovery: finds <link rel="alternate" type="application/rss+xml|atom+xml" href="…">
 * in an HTML page and returns the absolute feed URL, or null.
 */
export function discoverFeed(html, baseUrl) {
  for (const tag of String(html).match(/<link\b[^>]*>/gi) ?? []) {
    const attr = (name) => tag.match(new RegExp(`${name}\\s*=\\s*["']([^"']+)["']`, 'i'))?.[1];
    if (!/alternate/i.test(attr('rel') ?? '')) continue;
    if (!/application\/(rss|atom)\+xml/i.test(attr('type') ?? '')) continue;
    const href = attr('href');
    if (href) return new URL(href.replace(/&amp;/g, '&'), baseUrl).href;
  }
  return null;
}

/**
 * Atlassian Statuspage /api/v2/summary.json.
 * Returns the service's current status plus one item per open incident.
 */
export function parseStatuspage(json, source) {
  const page = json.page ?? {};
  const pageUrl = page.url || source.url;
  const incidents = asArray(json.incidents).map((inc) => ({
    id: inc.id,
    source: source.name,
    title: inc.name,
    link: inc.shortlink || pageUrl,
    summary: cleanText(inc.incident_updates?.[0]?.body),
    published: toIso(inc.updated_at ?? inc.created_at),
    severity: inc.impact || 'minor',
    state: inc.status,
  }));
  const degraded = asArray(json.components)
    .filter((c) => !c.group && c.status && c.status !== 'operational')
    .map((c) => ({ name: c.name, status: c.status }));
  return {
    status: {
      name: source.name,
      url: pageUrl,
      indicator: json.status?.indicator ?? 'unknown',
      description: json.status?.description ?? 'Unknown',
      degraded,
    },
    items: incidents,
  };
}

/** Google Cloud status incidents.json: keep open incidents and anything from the last 3 days. */
export function parseGcp(json, source, now = Date.now()) {
  const recent = now - 3 * 24 * 3600 * 1000;
  const items = asArray(json)
    .filter((i) => !i.end || Date.parse(i.end) > recent)
    .map((i) => ({
      id: i.id,
      source: source.name,
      title: `${i.service_name ?? 'Google Cloud'}: ${cleanText(i.external_desc, 0)}`,
      link: i.uri ? new URL(i.uri, 'https://status.cloud.google.com/').href : 'https://status.cloud.google.com/',
      summary: cleanText(i.most_recent_update?.text),
      published: toIso(i.modified ?? i.begin),
      severity: i.severity === 'high' ? 'major' : 'minor',
      state: i.end ? 'resolved' : 'investigating',
    }));
  const open = items.filter((i) => i.state !== 'resolved');
  return {
    status: {
      name: source.name,
      url: 'https://status.cloud.google.com/',
      indicator: open.some((i) => i.severity === 'major') ? 'major' : open.length ? 'minor' : 'none',
      description: open.length ? `${open.length} open incident${open.length > 1 ? 's' : ''}` : 'All Systems Operational',
      degraded: [],
    },
    items,
  };
}

/** CISA Known Exploited Vulnerabilities catalogue: newest additions first. */
export function parseCisaKev(json, source) {
  return asArray(json.vulnerabilities)
    .slice()
    .sort((a, b) => String(b.dateAdded).localeCompare(String(a.dateAdded)))
    .slice(0, source.limit ?? 25)
    .map((v) => ({
      id: v.cveID,
      source: source.name,
      title: `${v.cveID}: ${v.vendorProject} ${v.product} – ${v.vulnerabilityName}`,
      link: `https://nvd.nist.gov/vuln/detail/${v.cveID}`,
      summary: cleanText(
        `${v.shortDescription ?? ''}${v.knownRansomwareCampaignUse === 'Known' ? ' Used in ransomware campaigns.' : ''}${v.dueDate ? ` CISA due date: ${v.dueDate}.` : ''}`
      ),
      published: toIso(v.dateAdded),
      tags: ['actively-exploited'],
    }));
}

/** Hacker News front page via the Algolia API. */
export function parseHn(json, source) {
  return asArray(json.hits).map((h) => ({
    id: `hn-${h.objectID}`,
    source: source.name,
    title: h.title,
    link: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
    summary: `${h.points ?? 0} points · ${h.num_comments ?? 0} comments`,
    discussion: `https://news.ycombinator.com/item?id=${h.objectID}`,
    published: toIso(h.created_at),
  }));
}

// Keyword tags so you can filter across sources.
const TAG_RULES = [
  ['ransomware', /\bransomware\b/i],
  ['breach', /\b(breach(ed)?|data leak|leaked|stolen data|exposed (data|records))\b/i],
  ['zero-day', /\b(zero[- ]day|0-day)\b/i],
  ['actively-exploited', /\b(actively exploited|exploited in the wild|under (active )?attack)\b/i],
  ['vulnerability', /\b(CVE-\d{4}-\d+|vulnerabilit(y|ies)|patch(es|ed)?|RCE)\b/i],
  ['outage', /\b(outage|down(time)?|disruption|degraded|unavailable)\b/i],
  ['ai', /\b(AI|LLM|GPT|Claude|Gemini|OpenAI|Anthropic|machine learning)\b/],
  ['cloud', /\b(AWS|Azure|Google Cloud|GCP|Cloudflare|Kubernetes)\b/i],
  ['microsoft', /\b(Microsoft|Windows|Azure|Entra|Intune|Exchange Online|SharePoint|OneDrive|Outlook|M365|Office 365|Copilot|Defender for)\b/],
  ['release', /\b(launch(es|ed)?|released?|announce[sd]?|unveil(s|ed)?|now available|v\d+\.\d+)\b/i],
];

export function tagItem(item) {
  const hay = `${item.title} ${item.summary ?? ''}`;
  const tags = new Set(item.tags ?? []);
  for (const [tag, re] of TAG_RULES) if (re.test(hay)) tags.add(tag);
  return { ...item, tags: [...tags] };
}

// Microsoft 365 service health (Microsoft Graph: /admin/serviceAnnouncement/healthOverviews?$expand=issues).
const M365_HEALTHY = new Set([
  'serviceOperational', 'serviceRestored', 'resolved', 'resolvedExternal', 'mitigated', 'mitigatedExternal',
  'falsePositive', 'postIncidentReviewPublished', 'investigationSuspended',
]);
const M365_LEVEL = { serviceInterruption: 'major', serviceDegradation: 'minor', extendedRecovery: 'minor', restoringService: 'minor', verifyingService: 'minor', investigating: 'minor', confirmed: 'minor', reported: 'minor' };
const M365_RANK = { none: 0, minor: 1, major: 2 };
const words = (s) => String(s ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

export function parseM365(json, source) {
  const overviews = asArray(json.value);
  const degraded = overviews
    .filter((o) => o.status && !M365_HEALTHY.has(o.status))
    .map((o) => ({ name: o.service, status: o.status }));
  const indicator = degraded.reduce((worst, d) => {
    const lvl = M365_LEVEL[d.status] ?? 'minor';
    return M365_RANK[lvl] > M365_RANK[worst] ? lvl : worst;
  }, 'none');

  const issues = overviews.flatMap((o) => asArray(o.issues)).filter((i) => !i.isResolved);
  const incidents = issues.filter((i) => i.classification === 'incident').length;
  const advisories = issues.length - incidents;
  const portal = 'https://admin.microsoft.com/Adminportal/Home#/servicehealth';

  const items = issues.map((i) => ({
    id: i.id,
    source: source.name,
    title: `${i.service ?? 'Microsoft 365'}: ${cleanText(i.title, 0)}`,
    link: `${portal}/:/alerts/${encodeURIComponent(i.id)}`,
    summary: cleanText(`${i.id} · ${i.impactDescription ?? ''}`),
    published: toIso(i.lastModifiedDateTime ?? i.startDateTime),
    severity: i.classification === 'incident' ? 'major' : 'minor',
    state: words(i.status),
    tags: ['m365', i.classification === 'incident' ? 'incident' : 'advisory'],
    private: true,
  }));

  const parts = [];
  if (incidents) parts.push(`${incidents} incident${incidents > 1 ? 's' : ''}`);
  if (advisories) parts.push(`${advisories} advisor${advisories > 1 ? 'ies' : 'y'}`);
  return {
    status: {
      name: source.name,
      url: portal,
      indicator,
      description: indicator === 'none' ? (parts.length ? `Operational · ${parts.join(', ')}` : 'All services operational') : `${degraded.map((d) => `${d.name}: ${words(d.status)}`).join('; ')}`,
      degraded,
      private: true,
    },
    items,
  };
}
