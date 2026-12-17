# SystemUpdate

One page for what's going on in tech: what's been **hacked**, what's **down** and what's **new**.

It pulls security news, the CISA list of actively exploited vulnerabilities, provider status pages and tech news into a single dashboard that refreshes itself.

## Run it

You need Node.js 22.9 or later.

```bash
npm install
npm start
```

Then open <http://127.0.0.1:3000>.

For a quick text briefing in the terminal instead:

```bash
npm run snapshot
```

## Website (GitHub Pages)

The dashboard is also published as a website, refreshed every 30 minutes by `.github/workflows/pages.yml`:

- Live dashboard: <https://shameelram07-del.github.io/SystemUpdate/>
- Demo with sample data: <https://shameelram07-del.github.io/SystemUpdate/demo/>

GitHub Actions runs the checks on a schedule and publishes the page with a saved `snapshot.json`; there's no server to run. **Reload** fetches the latest saved check. The site is public, so it only contains public news and status, never Microsoft 365 data. Each visitor's watchlist and theme stay in their own browser.

To switch it on once: on GitHub, go to **Settings**, then **Pages**, and under **Build and deployment** set **Source** to **GitHub Actions**. Then go to **Actions**, **Dashboard site**, **Run workflow** (or wait for the next half-hourly run).

To build the same site on your own computer: `npm run build:static`, then serve the `dist/` folder.

## Briefings at 6am, 12pm and 6pm

`.github/workflows/morning-briefing.yml` runs the checks three times a day on GitHub Actions: at about 6am, 12pm and 6pm New Zealand time, adjusting for daylight saving. Titles say Morning, Midday or Evening. It posts the results as an issue labelled `briefing` and assigned to the repository owner, so it arrives as a GitHub notification by email or in the GitHub mobile app. Each new briefing closes the previous one, so only the latest stays open.

- To run it now: on GitHub, go to **Actions**, then **Briefing (6am, 12pm, 6pm)**, then **Run workflow**.
- To change the time zone, edit `BRIEFING_TZ` and the two `cron` lines in the workflow.
- GitHub pauses scheduled workflows in a repository with no commits for 60 days. If the briefings stop, re-enable the workflow from the **Actions** tab.

## Microsoft 365 service health (optional, off by default)

You don't need this to hear about big Microsoft 365 outages: they appear under **Reported in the news** on the **Outages** tab. This optional extra shows your own organisation's view instead.

SystemUpdate can show your organisation's Microsoft 365 service health (the same information as **Service health** in the Microsoft 365 admin centre) as a status light on the **Outages** tab, with open incidents and advisories listed below it. It reads the Microsoft Graph service health API, which needs an app registration that a Microsoft 365 administrator approves. Until it's set up, the Microsoft 365 light links to Microsoft's public status page (status.cloud.microsoft) and the **Sources** list says "not set up".

Microsoft news needs no setup. SystemUpdate reads Microsoft's security update feed (Threats), the Microsoft 365 Roadmap and Office 365 for IT Pros (Latest), and tags any story about Microsoft products `microsoft`. Outlook and Microsoft Teams have lights that link to the public status page and their Downdetector reports.

This is your organisation's own data, so it appears only on your dashboard and in the Teams card. It is never put in the public GitHub issue.

To set it up (you may need your Microsoft 365 or Entra administrator for steps 2 and 3):

1. In the Microsoft Entra admin centre, go to **App registrations** and select **New registration**. Name it SystemUpdate, choose **Accounts in this organizational directory only**, leave the redirect URI empty, and register.
2. Under **API permissions**, select **Add a permission**, **Microsoft Graph**, **Application permissions**, then tick **ServiceHealth.Read.All**. It is read-only. Then select **Grant admin consent**.
3. Under **Certificates & secrets**, create a **New client secret** and copy its **Value** straight away (it's only shown once). Note when it expires and renew it before then.
4. From the app's **Overview**, copy the **Directory (tenant) ID** and **Application (client) ID**.
5. For the dashboard on your computer: copy `.env.example` to `.env` and fill in `M365_TENANT_ID`, `M365_CLIENT_ID` and `M365_CLIENT_SECRET`. Git ignores `.env`, so it won't be committed.
6. For the briefings: add the same three values as repository **secrets** on GitHub (**Settings**, **Secrets and variables**, **Actions**).

If something is wrong, the **Sources** list at the bottom of the dashboard says why. For example, `AADSTS7000215` means the secret is wrong, and "Graph refused access" means admin consent hasn't been granted.

## Teams briefing

Each briefing run can also post a card to a Microsoft Teams channel. The card shows the three headline numbers, your watchlist matches, what's down, New Zealand items, and the top threats and latest stories, with a button that opens the full briefing on GitHub.

To set it up:

1. In Teams, open the channel you want, select **⋯** (More options), then **Workflows**.
2. Choose the template **Send webhook alerts to a channel** ("Post to a channel when a webhook request is received"). Name it, for example SystemUpdate, confirm the team and channel, and select **Add workflow**.
3. Copy the URL it shows.
4. On GitHub, go to **Settings**, **Secrets and variables**, **Actions**, and add a repository **secret** called `TEAMS_WEBHOOK_URL` with that URL. Treat the URL like a password: anyone who has it can post to the channel.
5. Optional: on the **Variables** tab, add `BRIEFING_WATCHLIST` (for example `Fortinet, Citrix, Okta`) to get a "Your watchlist" section. It only goes to Teams, never into the public GitHub issue, so it doesn't reveal what you run. Add `DASHBOARD_URL` if you host the dashboard somewhere, to get an "Open dashboard" button.

If the secret isn't set, the Teams step is skipped and the GitHub issue still posts. Some organisations restrict Teams Workflows; if the template isn't available, ask your Microsoft 365 administrator. The older "Incoming Webhook" connector is being retired by Microsoft, so use Workflows.

To test from your own computer:

```bash
TEAMS_WEBHOOK_URL='paste-the-url' npm run teams
```

Add `-- --dry-run` to print the card instead of posting it. You can paste the `content` part into the Adaptive Cards Designer to preview it.

## What you see

Two colour themes are built in: **Forest** (dark forest green, sand and electric purple; the default) and **Navy & cream** (light cream, navy and coral). Switch with the two round buttons next to **Refresh**; your browser remembers the choice.

Three tabs: **Threats**, **Outages** and **Latest**. On a phone they sit in a bar docked to the bottom of the screen; on a tablet in a floating bar; on a desktop in a sidebar on the left. Each tab shows a count; the badge turns red when a tab has watchlist matches or, on **Outages**, when a provider has a problem.

- **Service status** (top of the **Outages** tab): one light per provider (GitHub, Cloudflare, Google Cloud and others). A plain grey light means operational. Amber, orange and red mean a problem. A dashed grey outline means the status page couldn't be reached.
- **Threats:** breaches, ransomware and newly exploited CVEs from BleepingComputer, The Hacker News, Krebs on Security, SecurityWeek and the CISA KEV catalogue (last 14 days).
- **Outages:** open incidents from provider status pages, then **Reported in the news**: outage stories from the news feeds (for example a Microsoft 365, Slack or AWS outage that BleepingComputer or The Verge reports). That's how outages at services without a public status feed, such as Microsoft 365, show up (last 3 days).
- **Latest:** the Hacker News front page, Ars Technica, The Verge and TechCrunch (last 3 days).
- **Watchlist:** type the vendors and products you run (for example `Fortinet, Citrix, Okta`). Matching items are highlighted, and "Watchlist only" hides everything else. Your browser saves the list.
- **New Zealand:** NCSC NZ alerts and SecurityBrief NZ feed into Threats; RNZ Technology and IT Brief NZ feed into Latest. Their items carry an `NZ` tag, and the **NZ only** switch shows just those.
- **Tags** such as `ransomware`, `zero-day` and `actively-exploited` are added by keyword. Click one to filter by it.

## Add or remove sources

Edit `config/sources.json`. Each source has a `name`, a `type` and a `url`:

| type | what it reads |
| --- | --- |
| `rss` | Any RSS or Atom feed |
| `statuspage` | An Atlassian Statuspage site; give the base URL, e.g. `https://www.githubstatus.com` |
| `gcp` | Google Cloud's `incidents.json` |
| `cisa-kev` | The CISA Known Exploited Vulnerabilities JSON |
| `hn` | The Hacker News Algolia API |
| `link` | Nothing: a status light that only links to `url` (and Downdetector) |

An `rss` source can point at an ordinary web page instead of the feed itself: if the page advertises a feed with a `<link rel="alternate">` tag, SystemUpdate finds and reads it. Add `"tags": ["nz"]` (or any other tag) to a source to tag every item from it, and `"limit": 15` to keep only its newest 15 items.

On a status source (`statuspage`, `gcp`, `m365`), add `"downdetector": "<page name>"` to put a user-reports link next to its status light. The page name is the last part of its address on Downdetector NZ: `github` for `https://downdetector.co.nz/status/github/`. Downdetector has no free API, so SystemUpdate only links to it and never reads it.

Put a source under `hacked` (Threats), `down` (Outages) or `new` (Latest) to choose which tab it appears in. Restart the app after editing.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to bind; use `0.0.0.0` to reach it from other machines |
| `REFRESH_MINUTES` | `10` | How often sources are fetched |

## Tests

```bash
npm test
```

The tests use saved sample feeds in `test/fixtures`, so they don't need network access.
