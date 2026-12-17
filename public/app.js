const $ = (id) => document.getElementById(id);
const WATCH_KEY = 'systemupdate.watchlist';
const AUTO_RELOAD_MS = 5 * 60_000;
const HOT_TAGS = new Set(['ransomware', 'zero-day', 'actively-exploited', 'breach']);

const TABS = ['hacked', 'down', 'new'];

let snapshot = null;

function showTab(tab, { push = true } = {}) {
  if (!TABS.includes(tab)) tab = 'hacked';
  for (const t of TABS) {
    $(`tab-${t}`).hidden = t !== tab;
    $(`nav-${t}`).setAttribute('aria-selected', String(t === tab));
  }
  if (push && location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  window.scrollTo({ top: 0 });
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function ago(iso) {
  if (!iso) return '';
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}

function watchTerms() {
  return $('watchlist').value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
}

function matches(item, terms) {
  const hay = `${item.title} ${item.summary ?? ''} ${item.source} ${(item.tags ?? []).join(' ')}`.toLowerCase();
  return terms.some((t) => hay.includes(t));
}

function renderServices(services) {
  $('services').innerHTML = services
    .map((s) => {
      const detail = s.degraded?.length ? `: ${s.degraded.map((d) => d.name).join(', ')}` : '';
      return `<a class="svc" data-ind="${esc(s.indicator)}" href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.description + detail)}">
        <span class="light"></span><strong>${esc(s.name)}</strong>${s.indicator === 'none' ? '' : `<small>${esc(s.description)}</small>`}
      </a>`;
    })
    .join('');
}

function renderItem(it, watched) {
  const tags = (it.tags ?? [])
    .map((t) => `<button type="button" class="tag${HOT_TAGS.has(t) ? ' hot' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`)
    .join('');
  const sev = it.severity ? `<span class="sev ${esc(it.severity)}">${esc(it.severity)}</span>` : '';
  const state = it.state ? `<span>${esc(it.state)}</span>` : '';
  const disc = it.discussion ? `<a href="${esc(it.discussion)}" target="_blank" rel="noopener">discussion</a>` : '';
  return `<li class="item${watched ? ' watched' : ''}">
    <a class="title" href="${esc(it.link)}" target="_blank" rel="noopener">${esc(it.title)}</a>
    <div class="meta"><span>${esc(it.source)}</span><span title="${esc(it.published ?? '')}">${ago(it.published)}</span>${sev}${state}${disc}</div>
    ${it.summary ? `<p>${esc(it.summary)}</p>` : ''}
    ${tags ? `<div class="tags">${tags}</div>` : ''}
  </li>`;
}

function render() {
  if (!snapshot) return;
  const q = $('search').value.trim().toLowerCase();
  const terms = watchTerms();
  const watchOnly = $('watchOnly').checked;

  renderServices(snapshot.services);

  for (const key of ['hacked', 'down', 'new']) {
    let items = snapshot.streams[key];
    if (q) items = items.filter((it) => matches(it, [q]));
    if (watchOnly) items = terms.length ? items.filter((it) => matches(it, terms)) : [];
    $(`count-${key}`).textContent = items.length;
    const watchedHits = terms.length ? items.filter((it) => matches(it, terms)).length : 0;
    const badge = $(`badge-${key}`);
    if (key === 'down') {
      const problems = snapshot.services.filter((s) => !['none', 'unknown'].includes(s.indicator)).length;
      badge.textContent = problems || '';
      badge.className = `badge${problems ? ' alert' : ''}`;
      badge.title = problems ? `${problems} provider(s) with problems` : '';
    } else {
      badge.textContent = items.length || '';
      badge.className = `badge${watchedHits ? ' alert' : ''}`;
      badge.title = watchedHits ? `${watchedHits} match your watchlist` : '';
    }
    $(`list-${key}`).innerHTML = items.length
      ? items.map((it) => renderItem(it, terms.length && matches(it, terms))).join('')
      : `<li class="empty">${key === 'down' && !q && !watchOnly ? 'No open incidents on monitored status pages.' : 'Nothing matches.'}</li>`;
  }

  const bad = snapshot.health.filter((h) => !h.ok);
  $('health-summary').textContent = `Sources: ${snapshot.health.length - bad.length} of ${snapshot.health.length} OK`;
  $('health').innerHTML = snapshot.health
    .map((h) => `<li class="${h.ok ? '' : 'bad'}">${esc(h.name)} <span class="muted">(${esc(h.category)})</span>: ${h.ok ? `${h.count} items` : esc(h.error)}</li>`)
    .join('');
  $('updated').textContent = `Updated ${ago(snapshot.generatedAt)} · ${new Date(snapshot.generatedAt).toLocaleString()}`;
}

async function load(force = false) {
  const btn = $('refresh');
  btn.disabled = true;
  btn.textContent = 'Refreshing…';
  try {
    const res = await fetch(force ? '/api/refresh' : '/api/snapshot', { method: force ? 'POST' : 'GET' });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    snapshot = await res.json();
    render();
  } catch (err) {
    $('updated').textContent = `Couldn't load data: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Refresh';
  }
}

function updateWatchPreview() {
  const terms = watchTerms();
  $('watch-preview').textContent = terms.length ? `(${terms.join(', ')})` : '(empty: add the vendors you run)';
}

$('watchlist').value = localStorage.getItem(WATCH_KEY) ?? '';
updateWatchPreview();
$('watchlist').addEventListener('input', () => {
  localStorage.setItem(WATCH_KEY, $('watchlist').value);
  updateWatchPreview();
  render();
});
document.querySelectorAll('.bottom-nav [data-tab]').forEach((btn) => btn.addEventListener('click', () => showTab(btn.dataset.tab)));
window.addEventListener('hashchange', () => showTab(location.hash.slice(1), { push: false }));
showTab(location.hash.slice(1), { push: false });
$('search').addEventListener('input', render);
$('watchOnly').addEventListener('change', render);
$('refresh').addEventListener('click', () => load(true));
document.addEventListener('click', (e) => {
  const tag = e.target.closest('.tag');
  if (tag) {
    $('search').value = tag.dataset.tag;
    render();
  }
});

load();
setInterval(() => load(), AUTO_RELOAD_MS);
setInterval(render, 60_000); // keep "x minutes ago" fresh
