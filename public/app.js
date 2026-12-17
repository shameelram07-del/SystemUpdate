const $ = (id) => document.getElementById(id);
const WATCH_KEY = 'systemupdate.watchlist';
const AUTO_RELOAD_MS = 5 * 60_000;
const HOT_TAGS = new Set(['ransomware', 'zero-day', 'actively-exploited', 'breach']);

const TABS = ['hacked', 'down', 'new'];
const STATIC_SITE = document.documentElement.dataset.static === 'true';

const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;

let snapshot = null;

/** Replays the staggered rise-in on the visible tab's items. */
function reveal(tab) {
  if (REDUCED_MOTION) return;
  $(`list-${tab}`).querySelectorAll('li').forEach((li, i) => {
    li.classList.remove('reveal');
    li.style.setProperty('--i', Math.min(i, 12));
    void li.offsetWidth; // restart the animation
    li.classList.add('reveal');
  });
}

function currentTab() {
  return TABS.find((t) => !$(`tab-${t}`).hidden) ?? 'hacked';
}

/** Counts a stat up from its previous value. */
function countTo(el, value) {
  const from = Number(el.dataset.value ?? 0);
  el.dataset.value = value;
  if (REDUCED_MOTION || from === value) return void (el.textContent = value);
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / 700);
    el.textContent = Math.round(from + (value - from) * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderHero() {
  const problems = snapshot.services.filter((s) => !['none', 'unknown', 'link'].includes(s.indicator)).length;
  const exploited = snapshot.streams.hacked.filter((i) => i.tags?.includes('actively-exploited')).length;
  const fresh = snapshot.streams.new.length;
  const h = new Date().getHours();
  const greeting = h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
  $('headline').innerHTML = problems || exploited
    ? `${greeting}. Here's what <em>broke</em>.`
    : `${greeting}. All quiet, here's what's <em>new</em>.`;
  countTo($('stat-down'), problems);
  countTo($('stat-exploited'), exploited);
  countTo($('stat-new'), fresh);
  $('stat-down').parentElement.classList.toggle('alert', problems > 0);
  $('stat-exploited').parentElement.classList.toggle('hot', exploited > 0);
}

function showTab(tab, { push = true } = {}) {
  if (!TABS.includes(tab)) tab = 'hacked';
  for (const t of TABS) {
    $(`tab-${t}`).hidden = t !== tab;
    $(`nav-${t}`).setAttribute('aria-selected', String(t === tab));
  }
  document.querySelector('.bottom-nav').style.setProperty('--tab-index', TABS.indexOf(tab));
  reveal(tab);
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
      const reports = s.reports
        ? `<a class="svc-reports" href="${esc(s.reports)}" target="_blank" rel="noopener" title="User reports for ${esc(s.name)} on Downdetector" aria-label="${esc(s.name)} user reports on Downdetector"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M1 12h3l2-7 3 9 2-5h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`
        : '';
      return `<span class="svc" data-ind="${esc(s.indicator)}">
        <a class="svc-main" href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.description + detail)}"><span class="light"></span><strong>${esc(s.name)}</strong>${s.indicator === 'none' ? '' : `<small>${esc(s.description)}</small>`}</a>${reports}
      </span>`;
    })
    .join('');
}

function renderItem(it, watched) {
  const tags = (it.tags ?? [])
    .filter((t) => t !== 'in-the-news') // already shown by the group heading
    .map((t) => `<button type="button" class="tag${HOT_TAGS.has(t) ? ' hot' : ''}" data-tag="${esc(t)}">${t === 'nz' ? 'NZ' : t === 'microsoft' ? 'Microsoft' : esc(t)}</button>`)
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
  const nzOnly = $('nzOnly').checked;
  const msOnly = $('msOnly').checked;

  renderHero();
  renderServices(snapshot.services);

  for (const key of ['hacked', 'down', 'new']) {
    let items = snapshot.streams[key];
    if (q) items = items.filter((it) => matches(it, [q]));
    if (watchOnly) items = terms.length ? items.filter((it) => matches(it, terms)) : [];
    if (nzOnly) items = items.filter((it) => it.tags?.includes('nz'));
    if (msOnly) items = items.filter((it) => it.tags?.includes('microsoft'));
    $(`count-${key}`).textContent = items.length;
    const watchedHits = terms.length ? items.filter((it) => matches(it, terms)).length : 0;
    const badge = $(`badge-${key}`);
    if (key === 'down') {
      const problems = snapshot.services.filter((s) => !['none', 'unknown', 'link'].includes(s.indicator)).length;
      badge.textContent = problems || '';
      badge.className = `badge${problems ? ' alert' : ''}`;
      badge.title = problems ? `${problems} provider(s) with problems` : '';
    } else {
      badge.textContent = items.length || '';
      badge.className = `badge${watchedHits ? ' alert' : ''}`;
      badge.title = watchedHits ? `${watchedHits} match your watchlist` : '';
    }
    const html = (list) => list.map((it) => renderItem(it, terms.length && matches(it, terms))).join('');
    const news = key === 'down' ? items.filter((it) => it.fromNews) : [];
    const own = key === 'down' ? items.filter((it) => !it.fromNews) : items;
    $(`list-${key}`).innerHTML = items.length
      ? html(own) + (news.length ? `<li class="group-h">Reported in the news</li>${html(news)}` : '')
      : `<li class="empty">${key === 'down' && !q && !watchOnly && !nzOnly && !msOnly ? 'No open incidents on monitored status pages.' : 'Nothing matches.'}</li>`;
  }

  const bad = snapshot.health.filter((h) => !h.ok);
  $('health-summary').textContent = `Sources: ${snapshot.health.length - bad.length} of ${snapshot.health.length} OK`;
  $('health').innerHTML = snapshot.health
    .map((h) => `<li class="${h.ok ? '' : 'bad'}">${esc(h.name)} <span class="muted">(${esc(h.category)})</span>: ${h.skipped ? 'not set up' : h.ok ? `${h.count} items` : esc(h.error)}</li>`)
    .join('');
  $('updated').textContent = `${STATIC_SITE ? 'Checked' : 'Updated'} ${ago(snapshot.generatedAt)} · ${new Date(snapshot.generatedAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}`;
}

async function load(force = false) {
  const btn = $('refresh');
  btn.disabled = true;
  btn.textContent = 'Refreshing…';
  try {
    // On the hosted site (GitHub Pages) there is no server: read the snapshot that the
    // scheduled build saved next to the page. Locally, ask the server.
    const res = STATIC_SITE
      ? await fetch(`snapshot.json?t=${Date.now()}`, { cache: 'no-store' })
      : await fetch(force ? 'api/refresh' : 'api/snapshot', { method: force ? 'POST' : 'GET' });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    snapshot = await res.json();
    render();
    reveal(currentTab());
  } catch (err) {
    $('updated').textContent = `Couldn't load data: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = STATIC_SITE ? 'Reload' : 'Refresh';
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
document.querySelectorAll('.stat[data-goto]').forEach((btn) => btn.addEventListener('click', () => {
  showTab(btn.dataset.goto);
  $(`tab-${btn.dataset.goto}`).scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'start' });
}));
// Flashlight border: track the cursor over each panel.
document.querySelectorAll('.stream').forEach((panel) => {
  panel.addEventListener('pointermove', (e) => {
    const r = panel.getBoundingClientRect();
    panel.style.setProperty('--mx', `${e.clientX - r.left}px`);
    panel.style.setProperty('--my', `${e.clientY - r.top}px`);
  });
  panel.addEventListener('pointerleave', () => panel.style.setProperty('--my', '-200px'));
});
// Colour themes
const THEME_KEY = 'systemupdate.theme';
const THEME_COLOURS = { forest: '#10261b', navy: '#f4efe6' };
function applyTheme(theme) {
  if (!THEME_COLOURS[theme]) theme = 'forest';
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name=theme-color]').content = THEME_COLOURS[theme];
  document.querySelectorAll('[data-theme-pick]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themePick === theme)));
  localStorage.setItem(THEME_KEY, theme);
}
applyTheme(localStorage.getItem(THEME_KEY));
document.querySelectorAll('[data-theme-pick]').forEach((b) => b.addEventListener('click', () => applyTheme(b.dataset.themePick)));
$('search').addEventListener('input', render);
$('watchOnly').addEventListener('change', render);
$('nzOnly').addEventListener('change', render);
$('msOnly').addEventListener('change', render);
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
