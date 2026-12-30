# Deploying openGym TV

openGym TV is one small Node 22 server with no dependencies. Whichever way you run it, you need:

- **A self-hosted openGym server** and its address (`OPENGYM_URL`). The openGym TV server must
  be able to reach it. The openGym phone app on its own ("On this phone only") isn't enough:
  it keeps everything on the phone, with no server for the TV to follow.
- **HTTPS in front of openGym TV.** The TV keeps its pairing in a `Secure` cookie, and browsers
  only store those over HTTPS (or on `localhost`). Any reverse proxy works: Caddy, Traefik,
  nginx, Cloudflare Tunnel. No public domain? See
  [Home network only](#home-network-only-no-public-domain).
- **A persistent `/data` volume.** It holds the pairing state (`tv.json`). Without it, every
  restart means pairing the screens again.

Contents:

- [Docker](#docker)
- [Docker Compose](#docker-compose)
- [Next to openGym (same Docker host)](#next-to-opengym-same-docker-host)
- [Home network only (no public domain)](#home-network-only-no-public-domain)
- [Coolify](#coolify)
- [Running without Docker](#running-without-docker)
- [The API token (optional)](#the-api-token-optional)
- [The Android TV app](#the-android-tv-app)
- [Updating](#updating)
- [Troubleshooting](#troubleshooting)

## Docker

A ready-made image is published for every change to `main`, for PCs and servers (amd64) and
Raspberry Pi (arm64, and arm/v7 for 32-bit Raspberry Pi OS):

```bash
docker run -d --name opengym-tv --restart unless-stopped \
  -p 3000:3000 \
  -e OPENGYM_URL=https://gym.example.com \
  -v opengym-tv-data:/data \
  ghcr.io/ragibs/opengym-tv:latest
```

| Tag | What it is |
|---|---|
| `latest` | The newest build of `main` |
| `1.2.0`, `1.2`, `1` | Releases, once there are tagged ones |
| `sha-<commit>` | One exact build, to pin it |

To build the image yourself instead:

```bash
git clone https://github.com/ragibs/opengym-tv.git
cd opengym-tv
docker build -t opengym-tv .
```

Then run it as above, with `opengym-tv` in place of the `ghcr.io/…` name.

Then point your reverse proxy at port 3000, for example with Caddy:

```
tv.example.com {
    reverse_proxy localhost:3000
}
```

Check that it runs:

```bash
curl https://tv.example.com/healthz
```

## Docker Compose

`docker-compose.yml` in this repository uses the ready-made image:

```bash
cp .env.example .env      # then set OPENGYM_URL (and OPENGYM_TOKEN if you use one)
docker compose pull
docker compose up -d
```

`docker compose up -d --build` builds the image from the folder instead.

## Next to openGym (same Docker host)

If openGym already runs with its own `docker-compose.yml` on this machine, run openGym TV beside
it. It joins openGym's Compose network and talks to openGym's `web` container directly, so its
requests never leave the machine. openGym's own files stay untouched, so updating openGym works
as before.

1. Start openGym as usual. Its Compose project is called `opengym`, so its network is
   `opengym_default`. Check that it's there:

   ```bash
   docker network ls | grep opengym_default
   ```

2. In this repository:

   ```bash
   cp .env.example .env    # set OPENGYM_TOKEN if you use one; OPENGYM_URL isn't needed here
   docker compose -f docker-compose.with-opengym.yml pull
   docker compose -f docker-compose.with-opengym.yml up -d
   ```

3. Put HTTPS in front of port 3000. If openGym already sits behind a reverse proxy, add a second
   site for the TV next to it. Without a public domain, see
   [Home network only](#home-network-only-no-public-domain).

`docker-compose.with-opengym.yml` reaches openGym at `http://web`. Change it in `.env` when your
setup differs:

| Variable | Default | When to change it |
|---|---|---|
| `OPENGYM_INTERNAL_URL` | `http://web` | You set `NGINX_PORT` in openGym's `.env` (use `http://web:<port>`), or serve openGym under a `BASE_PATH` (add the path) |
| `OPENGYM_NETWORK` | `opengym_default` | You run openGym's stack under another project name (`<name>_default`) |
| `TV_PORT` | `3000` | Port 3000 is already taken on the host |

openGym must be running when openGym TV starts, because the network only exists while openGym's
stack does. Both restart on their own after a reboot.

## Home network only (no public domain)

The TV keeps its pairing in a `Secure` cookie, and browsers only keep those over HTTPS.
Opening openGym TV at a plain address such as `http://192.168.1.20:3000` doesn't work: the TV
shows **"This screen needs HTTPS"** and can't be paired. A self-signed certificate doesn't help
either: TV browsers and Android apps don't trust certificates you install yourself.

Here are three ways to get HTTPS on a home network, easiest first.

### Tailscale

Works without a domain. Only devices signed in to your tailnet can reach it.

1. Install Tailscale on the machine running openGym TV, and turn on **MagicDNS** and **HTTPS
   Certificates** under DNS in the Tailscale admin console.
2. Serve the TV over HTTPS from that machine:

   ```bash
   sudo tailscale serve --bg 3000
   ```

   The TV address is `https://<machine-name>.<tailnet-name>.ts.net`. `tailscale serve status`
   shows it.
3. Install the Tailscale app on the TV (it's on Google Play for Android TV) and on the phone
   you pair with, and sign both in.
4. Open that address on the TV, or build the Android TV app with it as `TV_URL`.

### Cloudflare Tunnel

Needs a domain on Cloudflare, and opens no ports on your router. The TV address is reachable
from the internet, but that's no wider than openGym itself: a screen sees nothing until it's
paired, and pairing takes a fresh code from your openGym account.

1. In Cloudflare's Zero Trust dashboard, create a tunnel and copy its token.
2. Add `cloudflared` next to openGym TV, for example in `docker-compose.with-opengym.yml`, and
   put `TUNNEL_TOKEN=<the token>` in `.env`:

   ```yaml
     cloudflared:
       image: cloudflare/cloudflared:latest
       restart: unless-stopped
       command: tunnel --no-autoupdate run
       environment:
         TUNNEL_TOKEN: ${TUNNEL_TOKEN}
       networks:
         - opengym
   ```

3. In the tunnel, add a public hostname such as `tv.example.com` with the service
   `http://opengym-tv:3000`.

### Your own domain, pointing at a home address

For a home-only address with a real certificate:

1. Add a DNS record such as `tv.home.example.com` pointing at the server's home address, for
   example `192.168.1.20`. With Cloudflare, leave the proxy off (grey cloud).
2. Get a Let's Encrypt certificate with a **DNS challenge**. It works without the server being
   reachable from the internet. Nginx Proxy Manager and Traefik both support it with your DNS
   provider's API key.
3. Proxy `tv.home.example.com` to port 3000.

Some routers refuse DNS answers that point at a home address ("DNS rebinding protection"). If
the TV can't resolve the name, allow that domain in the router, or add the name to your local
DNS (Pi-hole, AdGuard Home or the router's own).

## Coolify

### From a Git repository (recommended)

1. **New resource → Public/Private Repository**, pick this repository and the `main` branch.
2. **Build pack:** Dockerfile. **Ports exposes:** `3000`.
3. **Domains:** your TV address, e.g. `https://tv.example.com`. Coolify's proxy handles HTTPS.
4. **Environment variables:** `OPENGYM_URL` (required) and `OPENGYM_TOKEN` (optional).
5. **Persistent storage:** add a volume with destination path `/data`.
6. **Health check:** path `/healthz`, port `3000`.
7. Deploy.

To update later, push to the repository and redeploy (or turn on automatic deploys).

### Without Git (file storages)

If you'd rather not keep a repository, Coolify can run `Dockerfile.coolify`. That image
contains only Node, and the source files are mounted into it:

1. Create a Dockerfile application and paste `Dockerfile.coolify` as its Dockerfile.
2. Under **Storages**, add a file mount for each source file, using its path under `/app`:
   `/app/package.json`, `/app/server.js`, `/app/plan.js`, `/app/public/index.html`,
   `/app/public/tv.css`, `/app/public/tv.js`, `/app/public/pair.html`, `/app/public/pair.js`
   and `/app/public/icon.svg`. Paste each file's content into its mount.
3. Add the `/data` volume, the environment variables and the domain as above, then deploy.

After you change a file there, redeploy, then compare `GET /healthz` with
`sha256sum <file> | cut -c1-12` to confirm that the running copy matches.

## Running without Docker

```bash
OPENGYM_URL=https://gym.example.com DATA_DIR=./data node server.js
```

Node 22 or newer. Run it under systemd, pm2 or similar, behind HTTPS.

## The API token (optional)

Without a token the TV shows the workout. With a view-only openGym API token it also shows:

- **How to load the weight:** `70 lb per side` and the plates for each side (or `Load 50 lb`
  for a dip belt or a sled, `Empty bar` at or below the bar). The rules come from openGym:
  - Whether an exercise loads per side, as one stack, or not at all is your per-exercise choice
    in openGym. If you haven't set one, the equipment decides: barbell, EZ bar, Smith machine
    and trap bar load per side.
  - The bar weight is yours per exercise or per bar type in openGym, or the standard weights
    (45/20 lb or kg, and so on).
  - The plates are the inventory you set in openGym, or a standard set. When your plates can't
    make the exact weight, the TV says how much is missing per side.
- **The week's plan** under the idle clock: today and the next training days, as openGym plans
  them, including a coach week.

To set it up:

1. In openGym, open **Settings → Integrations → API tokens** and create a token with
   **Plans & routines: See**, **Workouts: See** and every other category **Off**. Workouts is
   what tells the TV which sessions of a coach week or rotation you've already done. Without it
   the week's plan can name the wrong one for today. If you only want the plates, or your plan
   has fixed weekdays, Plans alone is enough.
2. Set it as `OPENGYM_TOKEN` on the opengym-tv server and restart or redeploy it.
3. `GET /healthz` reports `"plan": "ok"` once the server has read your plan data. Other values:
   `"not read yet"` (no screen has asked since the server started), `"no token"` (not set, or
   not an `ogt_` token), `"token refused"` (revoked or expired) and `"openGym unreachable"`.

The server checks the plan's revision every 20 seconds at most and reads the plan again only
when it changes. That stays well inside openGym's limit of 120 reads a minute.

The token can't see the workout in progress (that still comes through the watch link) and can't
change anything.

## The Android TV app

Any browser on the TV works. The app in `android/` is nicer: it starts full screen from the
launcher, keeps the screen on, hides the system bars and reloads by itself after Wi-Fi drops.
It also tells the server the TV's model, which the pairing page offers as the screen's name.

**Build it** with the Android SDK (build-tools 34 and platform android-34) and a JDK. There's no
Gradle:

```bash
export ANDROID_HOME=~/Library/Android/sdk     # wherever your SDK is
TV_URL=https://tv.example.com/ android/build.sh
```

It writes `openGym-TV.apk` in the repository root. On the first build it creates a signing key
in `android/signing/`. **Keep that folder**: an update installs over the app only when it's
signed with the same key. It's in `.gitignore`, so it never ends up in the repository.

**Install it** over the network with ADB:

1. On the TV, turn on Developer options (Settings → System → About → press *Android TV OS
   build* 7 times), then **Network debugging** or **USB debugging**.
2. Then:

   ```bash
   adb connect <tv-ip>:5555        # accept the prompt on the TV the first time
   adb install -r openGym-TV.apk
   ```

The app appears on the launcher's app row as **openGym TV**. To update it, build again and run
`adb install -r` again.

## Updating

- **Docker / Compose with the ready-made image:** `docker compose pull`, then
  `docker compose up -d` (or `docker pull` and rerun the container).
- **Built from source:** `git pull`, then `docker compose up -d --build`.
- **Coolify from Git:** push, then redeploy.
- **Coolify with file storages:** paste the changed files into their storages, then redeploy.

Open screens reload by themselves when `index.html`, `tv.css` or `tv.js` changes. Pairings
survive updates as long as `/data` is a persistent volume.

## Troubleshooting

| What you see | Why, and what to do |
|---|---|
| "This screen needs HTTPS" | The page is open at a plain `http://` address, where browsers keep no pairing cookie. See [Home network only](#home-network-only-no-public-domain). |
| The TV keeps showing a new pairing code after you pair | The cookie isn't kept: the TV browser blocks cookies, or a proxy in front strips them. |
| "openGym unpaired this screen. Pair it again" | The watch link ended: it was unpaired in openGym, someone used "Sign out everywhere" or changed the password, or it went unused for 90 days. Pair again. |
| "Can't reach openGym" | The server can't reach `OPENGYM_URL`. Check the address and the network between the two. |
| `/healthz` says `"opengym": "not an openGym server…"`, or pairing says it can't find one | `OPENGYM_URL` points at something other than openGym's API (another site, or a proxy's sign-in page). Point it at your openGym server and let `/api/*` through. |
| Your phone app says "On this phone only, not connected to a server" | openGym is running only on the phone, so there's nothing for the TV to follow. Connect the app to a self-hosted openGym server first (openGym's own docs cover that). |
| The workout doesn't change on the TV | The snapshot comes from the phone app. Open openGym on the phone; sets logged on a locked phone's watch arrive when the phone wakes. |
| A timed exercise shows its time but doesn't count down | openGym doesn't tell other screens when you press Play on a hold. Turn on **Timed holds start by themselves** in openGym (Settings → Workout): a hold then always starts 3 seconds after its rest ends or is skipped, so the TV can count along. The first hold, with no rest before it, and holds in a superset still show only their time. Pausing a hold on the phone doesn't pause the TV. |
| No per-side line or week plan | `GET /healthz` should say `"plan": "ok"`. A cable, dumbbell or pin machine shows no plates unless you've set it to load per side in openGym. |
| "your plates can't make the last 1.25 lb a side" | Your plate set has nothing that small. Add small plates to your inventory in openGym if you own them. |
| The week plan names a session you've already done | The API token can't see your workouts. Make a new one with **Workouts: See** as well, set it as `OPENGYM_TOKEN` and restart or redeploy. |
| The week plan says "Rest" on a day you trained | It shows what openGym *plans*. A workout started outside the plan doesn't change it. |
