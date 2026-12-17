# SystemUpdate

One page for what's going on in tech: what's been **hacked**, what's **down** and what's **new**.

It pulls security news, the CISA list of actively exploited vulnerabilities, provider status pages and tech news into a single dashboard that refreshes itself.

## Run it

You need Node.js 20 or later.

```bash
npm install
npm start
```

Then open <http://127.0.0.1:3000>.

For a quick text briefing in the terminal instead:

```bash
npm run snapshot
```

## What you see

- **Service status:** one light per provider (GitHub, Cloudflare, Google Cloud and others). Green means operational. Amber, orange and red mean a problem. A dashed grey outline means the status page couldn't be reached.
- **Hacked:** breaches, ransomware and newly exploited CVEs from BleepingComputer, The Hacker News, Krebs on Security, SecurityWeek and the CISA KEV catalogue (last 14 days).
- **Down:** open incidents from provider status pages (last 3 days).
- **New:** the Hacker News front page, Ars Technica, The Verge and TechCrunch (last 3 days).
- **Watchlist:** type the vendors and products you run (for example `Fortinet, Citrix, Okta`). Matching items are highlighted, and "Watchlist only" hides everything else. Your browser saves the list.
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

Put a source under `hacked`, `down` or `new` to choose which column it appears in. Restart the app after editing.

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
