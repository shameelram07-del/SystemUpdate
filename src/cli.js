// Prints a plain-text briefing to the terminal: `npm run snapshot` (add --json for raw data).
import { buildSnapshot, loadSources } from './aggregator.js';

const snap = await buildSnapshot(await loadSources());

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(snap, null, 2));
  process.exit(0);
}

const ago = (iso) => {
  if (!iso) return '';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

const problems = snap.services.filter((s) => !['none', 'unknown'].includes(s.indicator));
const unchecked = snap.services.filter((s) => s.indicator === 'unknown');
console.log(`SystemUpdate briefing · ${new Date(snap.generatedAt).toLocaleString()}\n`);
console.log('DOWN RIGHT NOW');
if (!problems.length) console.log('  All monitored services operational');
for (const s of problems) console.log(`  [${s.indicator}] ${s.name}: ${s.description}`);
if (unchecked.length) console.log(`  (couldn't check: ${unchecked.map((s) => s.name).join(', ')})`);

for (const [key, label] of [['hacked', 'HACKED'], ['down', 'OUTAGE REPORTS'], ['new', 'NEW']]) {
  console.log(`\n${label}`);
  const items = snap.streams[key].slice(0, 10);
  if (!items.length) console.log('  Nothing in this window');
  for (const it of items) console.log(`  • ${it.title}\n    ${it.source} · ${ago(it.published)} · ${it.link}`);
}

const failed = snap.health.filter((h) => !h.ok);
if (failed.length) {
  console.log(`\n${failed.length} source(s) failed: ${failed.map((f) => `${f.name} (${f.error})`).join(', ')}`);
}
