# MakerWorld Stats (self-hosted)

A small website you host yourself (Raspberry Pi, NAS, home server, VPS…) that gives a MakerWorld creator a private dashboard of their own account:

- **Points and next gift card**: current balance, a forecast of the date you reach the next gift card (Monte-Carlo with 7-day blocks drawn from your recent earnings, 8-in-10 range), and the dates of your past gift cards.
- **A printer paid with gift cards**: for each printer in your list, how many cards you still need and when you will probably have them.
- **Since the previous snapshot**: likes, prints and downloads gained since the last daily snapshot, model by model.
- **Models performing right now**: 7-day ranking (print ×3, download/favourite/like ×1) with the trend against the week before.
- **Points earned**: points per week over 26 weeks, and which models and print profiles earn them.
- **Profile evolution**: one line per total (likes, favourites, prints, downloads), over 7 days, 30 days, 90 days or everything.
- **My models and profiles**: a sortable table of every model and the print profiles that moved.

One install = one MakerWorld account. Everything stays on your server: no third-party service, no analytics. English and French.

> Screenshot placeholders: add `docs/dashboard.png` and `docs/settings.png` here.

## Run it

### With Docker (recommended)

```bash
git clone <this repository> makerworld-stats
cd makerworld-stats
docker compose up -d --build
docker compose logs   # shows the one-time setup code
```

Edit `TZ` in `docker-compose.yml` first: it sets the time of the daily snapshot (12:00) and the days used in the charts.

### With Node.js (20 or later)

```bash
git clone <this repository> makerworld-stats
cd makerworld-stats
TZ=Europe/Paris node server/index.js
```

No `npm install` is needed to run it (there is no runtime dependency). To keep it running, use systemd, pm2 or your NAS's task manager. Settings can also go in a `.env` file (see `.env.example`), loaded with `node --env-file=.env server/index.js`.

### First start

1. Open `http://<your server>:8080`.
2. **Choose the page password** with the setup code printed in the server log (or set `DASHBOARD_PASSWORD` beforehand and skip this step).
3. **Connect your MakerWorld account**: your Bambu Lab e-mail and password, then the code Bambu Lab e-mails you if it asks for one (or your two-factor app code).
   Accounts created with Google or Apple have no password, and accounts with **two-factor authentication** cannot be confirmed from a server (Bambu Lab's site blocks non-browsers): for both, paste the access key instead (the value of the `token` cookie on makerworld.com, explained on the page).
4. The first reading takes a few seconds, then the dashboard appears.

After that:

- a **snapshot is taken every day at 12:00** (server time zone), and at start-up if the server was off at noon;
- **Refresh now** on the dashboard takes one immediately (it replaces that day's snapshot).

The daily counters (likes, prints, downloads per model) exist from the day you install it, so the recap, ranking and evolution charts fill in over the first days. The **points history is complete from day one**, since MakerWorld keeps it.

### Putting it on the internet

The page is protected by its password, but put it behind **HTTPS** if it is reachable from outside your home network (Caddy, nginx, Traefik, Cloudflare Tunnel, Tailscale…). Behind a proxy that sends `X-Forwarded-Proto: https`, cookies are marked `Secure` automatically; otherwise set `COOKIE_SECURE=1`.

## Settings

| Setting | Default |
|---|---|
| Language | English (French available) |
| Points per gift card | 524 |
| Value of one gift card | 40 |
| Currency | EUR |
| Gift-card value already held | 0 (increases by itself when a new exchange appears in your points history) |
| Pace measured over | last 90 days |
| Target printers | Bambu Lab P2S Combo 599, X2D Combo AMS 749, P3C Combo 1149 (edit names, prices and links freely) |

The settings page also shows the connected account, lets you connect another one or disconnect, export everything as JSON, or delete saved snapshots.

Environment variables:

| Variable | Default | |
|---|---|---|
| `PORT` | `8080` | port to listen on |
| `HOST` | `0.0.0.0` | address to listen on |
| `TZ` | system | time zone of the daily snapshot |
| `DATA_DIR` | `./data` (`/data` in Docker) | where data is kept |
| `DASHBOARD_PASSWORD` | none | fixed page password (otherwise chosen at first start) |
| `COOKIE_SECURE` | auto | `1` to force Secure cookies |

## Privacy and security

- Data lives in `DATA_DIR`: `settings.json`, `state.json` (points history, latest totals), `days.json` (one snapshot per day) and `secrets.json` (mode 600: page password hash, session key, MakerWorld access key). Back up this folder to keep your history.
- **Your Bambu Lab password is never stored.** It goes from the page to your server, then to `api.bambulab.com`, which returns an access key (valid about 3 months). The server keeps that key only. When it expires, the dashboard asks you to log in again.
- The access key gives access to your Bambu Lab account: keep `secrets.json` private, and do not share your data folder.
- The page password is stored as a scrypt hash; sessions are signed cookies (HttpOnly, SameSite=Strict, 30 days). Password and code attempts are limited to 10 per 10 minutes per address.
- The server only talks to MakerWorld's own API (`api.bambulab.com`, and `bambulab.com` for two-factor codes).

## Disclaimer

This is **not** an official Bambu Lab or MakerWorld product. It relies on an **unofficial, undocumented API** that can change or disappear at any time; it may then stop working until it is updated. Figures are estimates: check prices and points on MakerWorld and in the Bambu Lab store before buying anything.

## Development

```bash
npm install
npm test        # unit tests + a real server on a temporary data folder
npm run lint
```

Layout:

```
server/index.js        web server, API routes, daily 12:00 job
server/auth.js         page password, sessions, attempt limits
server/bambu-auth.js   Bambu Lab login (password, e-mail code, 2FA, pasted key)
server/mw-api.js       MakerWorld API client
server/snapshot.js     one reading of the account
server/store.js        JSON files in DATA_DIR
public/                pages: dashboard, settings, sign-in, account connection
public/lib/            shared code: calculations, charts, strings (en/fr)
```
