// Prints a briefing: `npm run snapshot` (plain text), `-- --markdown`, or `-- --json` for raw data.
// `--issue <dir>` writes title.txt, body.md and snapshot.json for the GitHub issue and Teams post.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildSnapshot, loadSources } from './aggregator.js';
import { toText, toMarkdown, headline, publicOnly, briefingName, briefingDay } from './briefing.js';

const snap = await buildSnapshot(await loadSources());
const args = process.argv.slice(2);

const issueDir = args.includes('--issue') ? args[args.indexOf('--issue') + 1] : null;

if (issueDir) {
  const tz = process.env.BRIEFING_TZ ?? 'Pacific/Auckland';
  const date = new Intl.DateTimeFormat('en-NZ', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(briefingDay(snap.generatedAt, tz));
  await mkdir(issueDir, { recursive: true });
  await writeFile(join(issueDir, 'title.txt'), `${briefingName(snap.generatedAt, tz)} briefing ${date}: ${headline(publicOnly(snap))}`);
  await writeFile(join(issueDir, 'body.md'), toMarkdown(snap));
  await writeFile(join(issueDir, 'snapshot.json'), JSON.stringify(snap));
  console.log(`Wrote briefing to ${issueDir}`);
} else if (args.includes('--json')) console.log(JSON.stringify(snap, null, 2));
else if (args.includes('--markdown')) console.log(toMarkdown(snap));
else if (args.includes('--headline')) console.log(headline(snap));
else console.log(toText(snap));
