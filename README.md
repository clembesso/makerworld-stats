# MakerWorld Stats

[![CI](https://github.com/clembesso/makerworld-stats/actions/workflows/ci.yml/badge.svg)](https://github.com/clembesso/makerworld-stats/actions/workflows/ci.yml) [![Docker image](https://img.shields.io/badge/image-ghcr.io-2496ED?logo=docker&logoColor=white)](https://github.com/clembesso/makerworld-stats/pkgs/container/makerworld-stats)

**A private statistics dashboard for your own MakerWorld account, which you host yourself.**

MakerWorld shows your totals, but not how they move day by day, when you will reach the next gift card, or which models are taking off this week. MakerWorld Stats takes a snapshot of your account every day at 12:00 and turns it into one page:

- **Points and next gift card**: your balance, the likely date of the next gift card with an 8-in-10 range, and your past gift cards.
- **A printer paid with gift cards**: for each printer on your list, how many cards you still need and roughly when you will have them.
- **Since the previous snapshot**: likes, prints and downloads gained since yesterday, model by model.
- **Models performing right now**: a 7-day ranking (a print counts 3, a download, favourite or like counts 1), rising or falling against the week before.
- **Models likely to earn points soon**: MakerWorld pays a model at fixed milestones of downloads and prints. This block lists the models close to their next one, with the chance of a reward this evening or within three evenings, and the likely amount. It is an estimate: MakerWorld hides how many downloads it counts as valid.
- **Points earned**: points per week over 26 weeks, and which models and print profiles earn them.
- **Profile evolution**: likes, favourites, prints and downloads over 7 days, 30 days, 90 days or everything.
- **My models and profiles**: a sortable table of all your models, and the print profiles that moved.

**[Try the online demo](https://clembesso.github.io/makerworld-stats/)** (invented account, nothing to install).

*Free and open source. Like it? [Support the project](#support-the-project) ☕*

One install = one MakerWorld account. English and French. No third-party service, no analytics, no tracking.

![Dashboard (demo account)](docs/dashboard.png)

<details>
<summary>Settings page</summary>

![Settings (demo account)](docs/settings.png)

</details>

*Screenshots show the built-in demo account, not real data.*

---

## Contents

- [Quick start with Docker](#quick-start-with-docker)
- [Without Docker](#without-docker)
- [First start](#first-start)
- [Where your data is stored](#where-your-data-is-stored)
- [Settings](#settings)
- [Putting it on the internet](#putting-it-on-the-internet)
- [Updating and backing up](#updating-and-backing-up)
- [FAQ](#faq)
- [Privacy and security](#privacy-and-security)
- [Disclaimer](#disclaimer)
- [Development](#development)
- [Support the project](#support-the-project)
- [License](#license)

## Quick start with Docker

On any machine with Docker (Raspberry Pi, Synology/QNAP NAS, home server, VPS):

A ready-made image is published for PCs, NAS and Raspberry Pi (64-bit and 32-bit), so nothing is compiled on your machine. You only need the `docker-compose.yml` file:

```bash
mkdir makerworld-stats && cd makerworld-stats
curl -O https://raw.githubusercontent.com/clembesso/makerworld-stats/main/docker-compose.yml
# edit TZ in docker-compose.yml (time zone of the 12:00 snapshot)
docker compose up -d
docker compose logs      # shows the one-time setup code
```

To build the image yourself instead, clone the repository and run `docker compose up -d --build` with the `build: .` line uncommented.

Then open `http://<machine address>:8080` and follow [First start](#first-start).

## Without Docker

You only need **Node.js 20.12 or later**: there is nothing to install with npm. It works the same on Linux, macOS and **Windows** (tested on all three at each change).

```bash
git clone https://github.com/clembesso/makerworld-stats.git
cd makerworld-stats
npm start
```

The setup code is printed in the terminal; open http://localhost:8080. To change the settings, copy `.env.example` to `.env` and edit it: `npm start` reads it. To keep the server running after you close the terminal, use systemd, pm2 or your NAS's task scheduler.

<details>
<summary>Windows</summary>

1. Install Node.js (LTS) from [nodejs.org](https://nodejs.org).
2. Download this repository (**Code** → **Download ZIP**), unzip it, and open a terminal (PowerShell) in the folder.
3. `copy .env.example .env`, edit `.env` (for example `TZ=Europe/Paris`), then `npm start`.

It is its own small web server: it does not run inside IIS or another web server. To reach it through IIS, add a reverse proxy rule (URL Rewrite + ARR) to `http://localhost:8080` and set `TRUST_PROXY=1`. To start it with Windows, use the Task Scheduler ("At startup", program `node`, arguments `server\start.js`, start in the folder), or a service wrapper such as [NSSM](https://nssm.cc) or [WinSW](https://github.com/winsw/winsw).

</details>

<details>
<summary>Example systemd service (Raspberry Pi, Debian, Ubuntu)</summary>

```ini
# /etc/systemd/system/makerworld-stats.service
[Unit]
Description=MakerWorld Stats
After=network-online.target
Wants=network-online.target

[Service]
User=pi
WorkingDirectory=/home/pi/makerworld-stats
Environment=TZ=Europe/Paris PORT=8080 DATA_DIR=/home/pi/makerworld-stats/data
ExecStart=/usr/bin/node server/index.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now makerworld-stats
journalctl -u makerworld-stats   # shows the setup code
```

</details>

## First start

1. **Choose the page password.** Open the page, enter the setup code shown in the server log, and choose a password of at least 8 characters. (If you set `DASHBOARD_PASSWORD` beforehand, this step is skipped.)
2. **Connect your MakerWorld account**, in one of two ways:
   - **E-mail and password** of your Bambu Lab account, then the code Bambu Lab e-mails you if it asks for one.
   - **Access key**, needed if your account uses **two-factor authentication** or was created with **Google or Apple**. Bambu Lab's site only lets real browsers through the two-factor step, so a server cannot complete it. The access key is the value of the `token` cookie on makerworld.com.

     **Easiest:** install the [key helper](key-helper/) browser extension in a browser where you are logged in to MakerWorld. On the connection page, click its icon, check the address, then **Connect this page**: the key goes straight into the page, without the clipboard.

     **Without the extension:**
     1. In your usual browser, open makerworld.com while logged in.
     2. Open the developer tools: `F12`, or `Cmd + Option + I` on a Mac.
     3. Go to the **Application** tab (in Firefox: **Storage**), then **Cookies**, then `https://makerworld.com`.
     4. Click the **`token`** row and copy its whole value (a long string).
     5. Paste it on the page and click **Use this key**.
3. The first reading takes a few seconds (it reads your whole points history), then the dashboard opens.

From then on:

- a **snapshot is taken every day at 12:00** (time zone `TZ`). If the server was off at noon, it is taken when the server starts;
- **Refresh now** on the dashboard takes one right away. It replaces that day's snapshot, so the history keeps one point per day.

The daily counters (likes, prints and downloads per model) start the day you install it. The recap, ranking and evolution charts fill in over the first days. The **points history is complete from day one**, because MakerWorld keeps it.

The access key lasts about 3 months. When it expires, the daily counters are still recorded (they are public) and the dashboard warns you that the points are no longer read until you connect again. Set up [alerts](#alerts) to hear about it the same day.

## Where your data is stored

**Only on your server, in one folder:** `DATA_DIR`.

| Install | Folder |
|---|---|
| Docker (provided `docker-compose.yml`) | the Docker volume `mws-data`, mounted at `/data` in the container |
| Node.js | `./data` next to the code, or the path in `DATA_DIR` |

What it contains:

| File | Content |
|---|---|
| `settings.json` | your settings |
| `state.json` | points history, latest totals of your models and profiles, titles of other people's models that earned you points |
| `days.json` | one snapshot per day (totals of each model and of your profile) |
| `secrets.json` | page password hash, session key, MakerWorld access key; **encrypted** (AES-256-GCM) and readable by the server's user only (mode 600) |
| `secret.key` | the key that decrypts `secrets.json`, unless you give it with `SECRET_KEY` (see below) |

Nothing is sent anywhere except MakerWorld's own API (`api.bambulab.com`, plus `bambulab.com` during two-factor login). The data folder is excluded from git (`.gitignore`), so publishing or forking the code never publishes your data.

Settings → **Export as JSON** downloads everything except `secrets.json`. **Delete all snapshots** empties `state.json` and `days.json` but keeps the settings and the connection.

## Settings

| Setting | Default |
|---|---|
| Language | English (French available) |
| Points per gift card | 524 |
| Value of one gift card | 40 |
| Currency | EUR |
| Gift-card value already held | 0. It goes up by itself when a new exchange appears in your points history. |
| Pace measured over | last 90 days, or from a date you choose (for example the day your models started to earn points) |
| Target printers | Bambu Lab P2S Combo 599, X2D Combo AMS 749, P3C Combo 1149. Edit names, prices and links freely. |

Environment variables:

| Variable | Default | |
|---|---|---|
| `PORT` | `8080` | port to listen on |
| `HOST` | `0.0.0.0` | address to listen on |
| `TZ` | system | time zone of the daily snapshot and of the days in the charts |
| `DATA_DIR` | `./data` (`/data` in Docker) | where data is stored |
| `DASHBOARD_PASSWORD` | none | fixed page password (otherwise chosen at first start) |
| `COOKIE_SECURE` | automatic | `1` to force Secure cookies |
| `TRUST_PROXY` | off | number of reverse proxies in front (usually `1`), so attempt limits apply per visitor |
| `SECRET_KEY` | `DATA_DIR/secret.key` | key that encrypts `secrets.json` (16 characters or more). `SECRET_KEY_FILE` reads it from a file (e.g. a Docker secret) |
| `NOTIFY_URL` | none | alert when the daily snapshot fails, see [Alerts](#alerts) |
| `DEMO` | off | `1` for the invented demo account (see [Development](#development)) |

### Alerts

If the MakerWorld sign-in expires, the points stop being read until you connect again. Set `NOTIFY_URL` to be told the same day: one message when a problem starts, one when it is solved, in the page language.

| Service | `NOTIFY_URL` |
|---|---|
| [ntfy](https://ntfy.sh) (phone app, free) | `https://ntfy.sh/<a-long-random-topic-name>` or your own ntfy server |
| Discord | the channel's webhook URL |
| Slack | the incoming webhook URL |
| Gotify | `https://<your server>/message?token=<app token>` |
| anything else | any URL that accepts a plain-text POST |

Check it with `NOTIFY_URL=... npm run notify-test` (or `docker compose exec makerworld-stats node -e "import('./server/notify.js').then(m => m.send('Test'))"`).

## Putting it on the internet

At home, nothing more is needed. To open the page from outside, put it behind **HTTPS** (Caddy, nginx, Traefik, Cloudflare Tunnel, Tailscale…) rather than exposing port 8080 directly. Behind a proxy:

- cookies are marked `Secure` automatically when the proxy sends `X-Forwarded-Proto: https` (otherwise set `COOKIE_SECURE=1`);
- set `TRUST_PROXY=1` (or the number of proxies in a chain) so the attempt limits apply per visitor. The address is read from the right of `X-Forwarded-For`, the part your proxy adds, so a visitor cannot forge it. If you forget, the server reminds you in its log, and a limit of 100 attempts in all still applies.

Example with Caddy, which gets the certificate by itself:

```
stats.example.com {
    reverse_proxy localhost:8080
}
```

## Updating and backing up

With Docker:

```bash
docker compose pull && docker compose up -d
```

Without Docker: `git pull`, then restart the Node process. The changes of each version are listed on the [releases page](https://github.com/clembesso/makerworld-stats/releases).

Your data is not touched by updates. To back it up, copy the data folder. With Docker:

```bash
docker run --rm -v makerworld-stats_mws-data:/data -v "$PWD":/backup alpine tar czf /backup/mws-backup.tgz -C /data .
```

The volume is named after the folder that holds `docker-compose.yml` (`<folder>_mws-data`): check with `docker volume ls`.

## FAQ

**"Code not accepted" or "two-factor authentication" when connecting.** Your account uses two-factor authentication: use the access key (see [First start](#first-start)).

**The dashboard says the points are no longer read.** The access key has expired (after about 3 months) or was revoked when you logged out of MakerWorld everywhere. Connect again in Settings: the points history is caught up in full, and the daily counters were recorded meanwhile.

**The gift-card date jumps from one day to the next.** It is a forecast built from your recent earnings, redrawn at each snapshot. The range "8 cases out of 10" says how sure it is.

**Dates are one day off compared with MakerWorld.** MakerWorld stores times in UTC. The server cuts every day in its own time zone (`TZ`): the daily snapshot, the points history and the charts all use that one zone, even when you open the page from a browser in another zone. An event at 23:30 UTC belongs to the next day in Paris.

**How do I change the page password?** Set `DASHBOARD_PASSWORD` and restart: it takes over from the password chosen at first start. To choose a new one on the page, stop the server, run `npm run reset-password` (Docker: `docker compose run --rm makerworld-stats node server/reset-password.js`), then start it again: a new setup code is printed and every browser is signed out.

**Can several people use one install?** No: one install follows one MakerWorld account. Run one install per account (for example two Docker services with different ports and volumes).

**It stopped working.** MakerWorld's API is unofficial and can change. Check the server log, and the repository's issues.

## Privacy and security

- **Your Bambu Lab password is never stored.** It goes from the page to your server, then to `api.bambulab.com`, which returns an access key. Only that key is kept, in `secrets.json`.
- `secrets.json` is **encrypted** (AES-256-GCM), so a copy of that file alone does not reveal the access key. By default the key is `secret.key` in the same folder, which protects against a leaked file but not against someone who has the whole folder: for that, give the key with `SECRET_KEY` or `SECRET_KEY_FILE` from outside the data folder (a Docker secret, your process manager). Files from older versions are encrypted at the first start.
- The access key gives access to your Bambu Lab account. Keep the data folder and your backups private.
- If Bambu Lab's service is down or unreachable, the page says so, and does not report a wrong password.
- The data folder and every file in it are readable by the server's user only (700/600). The Docker setup runs as a non-root user, on a read-only file system except `/data`, with no Linux capabilities.
- The page password is stored as a scrypt hash. Sessions are signed cookies (HttpOnly, SameSite=Strict, 30 days).
- Password, code and access-key attempts are limited to 10 per 10 minutes per address, and 100 in all.
- Visitors who are not signed in only learn whether the page is set up.
- GitHub Actions are pinned to exact commits and kept up to date by Dependabot; the Docker image is built by GitHub from the tagged code.
- The pages use a strict Content-Security-Policy, cannot be framed, and get HSTS behind an HTTPS proxy: no external scripts, fonts or trackers. The only outside resources are your model pictures from MakerWorld's image servers.

## Disclaimer

This project is **not** affiliated with Bambu Lab or MakerWorld. It relies on an **unofficial, undocumented API** that can change or disappear at any time; it may then stop working until it is updated. Use it with your own account only. Figures are estimates: check prices and points on MakerWorld and in the Bambu Lab store before buying anything.

## Development

```bash
npm install          # ESLint only; the server itself has no dependency
npm test             # unit tests, plus a real server on a temporary data folder
npm run lint
npm run demo         # invented account on http://localhost:8090, no password
```

Demo mode (`DEMO=1`) needs an empty data folder (`npm run demo` uses `./data-demo`). It refuses to start on a folder that holds real data, because it has no page password.

Project layout:

```
server/index.js        web server, API routes, daily 12:00 job
server/auth.js         page password, sessions, attempt limits
server/bambu-auth.js   Bambu Lab login: password, e-mail code, two-factor, access key
server/mw-api.js       MakerWorld API client
server/snapshot.js     one reading of the account
server/store.js        JSON files in DATA_DIR, secrets encrypted
server/demo.js         invented account for DEMO=1
server/start.js        `npm start`: reads .env, then starts server/index.js
server/client-ip.js    visitor address behind a reverse proxy
server/reset-password.js  `npm run reset-password`
public/                pages: dashboard, settings, sign-in, account connection
public/lib/            shared code: calculations and forecasts, charts, strings (en/fr)
server/notify.js       alerts when the daily snapshot fails
key-helper/            browser extension that fills in the access key (see its README)
docs/                  screenshots
demo/                  online demo (GitHub Pages): build script and its host.js
```

### Running on another platform

The snapshot and the pages do not depend on this server. `createSnapshot(store)` (`makerworld-stats/snapshot`) takes any storage that has the functions of `server/store.js`, for example a database in a cloud function. The pages call the API through `globalThis.MWS_HOST.api(path, body)` when a classic script sets it before them, so another site can bring its own sign-in and storage; `MWS_HOST.hide` removes the page parts it does not offer (`data-feature="account"`, `"clear"`, `"signout"`, `"profile"`). The author's own page runs this way on Firebase.

## Support the project

MakerWorld Stats is free and will stay free. I build it in my spare time, along with my models on MakerWorld as [Lilwakko3D](https://makerworld.com/en/@Lilwakko3D). If it helps you, here are two ways to say thanks:

- ☕ **[Buy me a coffee](https://buymeacoffee.com/lilwakko)**. It pays for filament and test prints.
- 🚀 **Boost one of [my models on MakerWorld](https://makerworld.com/en/@Lilwakko3D)**. If you have boosts left over, it costs you nothing and it really helps.

A star on GitHub ⭐ and feedback in the [issues](https://github.com/clembesso/makerworld-stats/issues) help too. Thank you!

## License

[MIT](LICENSE). Not affiliated with Bambu Lab or MakerWorld.
