// Posts the briefing to Microsoft Teams.
//   TEAMS_WEBHOOK_URL=… npm run teams                  fetch fresh data and post
//   node src/notify-teams.js briefing/snapshot.json     post a snapshot saved by `cli.js --issue`
// Optional: BRIEFING_WATCHLIST="Fortinet, Citrix"  BRIEFING_LINK=<issue url>  DASHBOARD_URL=<url>
//           --dry-run prints the card JSON instead of posting.
import { readFile } from 'node:fs/promises';
import { buildSnapshot, loadSources } from './aggregator.js';
import { toAdaptiveCard, toTeamsMessage, postToTeams, parseWatchlist } from './teams.js';
import { briefingName, briefingDay } from './briefing.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const file = args.find((a) => !a.startsWith('--'));

const snap = file ? JSON.parse(await readFile(file, 'utf8')) : await buildSnapshot(await loadSources());
const tz = process.env.BRIEFING_TZ ?? 'Pacific/Auckland';
const date = new Intl.DateTimeFormat('en-NZ', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(briefingDay(snap.generatedAt, tz));

const card = toAdaptiveCard(snap, {
  title: `${briefingName(snap.generatedAt, tz)} briefing · ${date}`,
  link: process.env.BRIEFING_LINK || undefined,
  dashboardUrl: process.env.DASHBOARD_URL || undefined,
  watchlist: parseWatchlist(process.env.BRIEFING_WATCHLIST),
});

if (dryRun) {
  console.log(JSON.stringify(toTeamsMessage(card), null, 2));
} else {
  const url = process.env.TEAMS_WEBHOOK_URL;
  if (!url) {
    console.error('TEAMS_WEBHOOK_URL is not set; skipping the Teams post. See README: "Teams briefing".');
    process.exit(0);
  }
  await postToTeams(url, card);
  console.log('Posted the briefing to Teams.');
}
