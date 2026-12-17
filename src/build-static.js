// Builds the hosted dashboard (GitHub Pages) into dist/: the page plus a fresh snapshot.json.
// Only public data is written (no Microsoft 365 tenant health), because the site is public.
//   npm run build:static
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { buildSnapshot, loadSources } from './aggregator.js';
import { publicOnly } from './briefing.js';

const out = new URL('../dist/', import.meta.url);
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(new URL('../public/', import.meta.url), out, { recursive: true });

const snap = publicOnly(await buildSnapshot(await loadSources()));
await writeFile(new URL('snapshot.json', out), JSON.stringify(snap));

// Mark the page as the static build so it reads snapshot.json instead of the server API.
const indexUrl = new URL('index.html', out);
const html = await readFile(indexUrl, 'utf8');
await writeFile(indexUrl, html.replace('<html lang="en">', '<html lang="en" data-static="true">'));
await writeFile(new URL('.nojekyll', out), '');

const failed = snap.health.filter((h) => !h.ok);
console.log(`Built dist/ with ${snap.streams.hacked.length + snap.streams.down.length + snap.streams.new.length} items; ${snap.health.length - failed.length}/${snap.health.length} sources OK.`);
if (failed.length) console.log(`Failed: ${failed.map((f) => `${f.name} (${f.error})`).join(', ')}`);
