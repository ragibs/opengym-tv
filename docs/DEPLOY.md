# Deploying openGym TV

openGym TV is one small Node 22 server with no dependencies. Whichever way you run it, you need:

- **Your openGym server's address** (`OPENGYM_URL`). The openGym TV server must be able to reach
  it.
- **HTTPS in front of openGym TV.** The TV keeps its pairing in a `Secure` cookie, and browsers
  only store those over HTTPS (or on `localhost`). Any reverse proxy works: Caddy, Traefik,
  nginx, Cloudflare Tunnel.
- **A persistent `/data` volume.** It holds the pairing state (`tv.json`) and your HD
  animations (`media/`). Without it, every restart means pairing the screens again.

Contents:

- [Docker](#docker)
- [Docker Compose](#docker-compose)
- [Coolify](#coolify)
- [Running without Docker](#running-without-docker)
- [The API token (optional)](#the-api-token-optional)
- [HD animations](#hd-animations)
- [The Android TV app](#the-android-tv-app)
- [Updating](#updating)
- [Troubleshooting](#troubleshooting)

## Docker

```bash
git clone https://github.com/<you>/opengym-tv.git
cd opengym-tv
docker build -t opengym-tv .
docker run -d --name opengym-tv --restart unless-stopped \
  -p 3000:3000 \
  -e OPENGYM_URL=https://gym.example.com \
  -v opengym-tv-data:/data \
  opengym-tv
```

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

`docker-compose.yml` in this repository:

```bash
cp .env.example .env      # then set OPENGYM_URL (and OPENGYM_TOKEN if you use one)
docker compose up -d --build
```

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
   **Plans & routines: See** and every other category **Off**.
2. Set it as `OPENGYM_TOKEN` on the opengym-tv server and restart or redeploy it.
3. `GET /healthz` reports `"plan": "ok"` once the server has read your plan data. Other values:
   `"not read yet"` (no screen has asked since the server started), `"no token"` (not set, or
   not an `ogt_` token), `"token refused"` (revoked or expired) and `"openGym unreachable"`.

The server checks the plan's revision every 20 seconds at most and reads the plan again only
when it changes. That stays well inside openGym's limit of 120 reads a minute.

The token can't see the workout in progress (that still comes through the watch link) and can't
change anything.

## HD animations

See [HD-VIDEOS.md](HD-VIDEOS.md). Put the files in the `/data` volume under `media/clip/`, for
example:

```bash
docker cp 0289.mp4 opengym-tv:/data/media/clip/
```

New files show on the next exercise change, with no restart.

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

- **Docker / Compose:** `git pull`, then `docker compose up -d --build` (or rebuild and rerun the
  container).
- **Coolify from Git:** push, then redeploy.
- **Coolify with file storages:** paste the changed files into their storages, then redeploy.

Open screens reload by themselves when `index.html`, `tv.css` or `tv.js` changes. Pairings
survive updates as long as `/data` is a persistent volume.

## Troubleshooting

| What you see | Why, and what to do |
|---|---|
| The TV keeps showing a new pairing code after you pair | The cookie isn't kept: the page isn't served over HTTPS, or the TV browser blocks cookies. |
| "openGym unpaired this screen. Pair it again" | The watch link ended: it was unpaired in openGym, someone used "Sign out everywhere" or changed the password, or it went unused for 90 days. Pair again. |
| "Can't reach openGym" | The server can't reach `OPENGYM_URL`. Check the address and the network between the two. |
| The workout doesn't change on the TV | The snapshot comes from the phone app. Open openGym on the phone; sets logged on a locked phone's watch arrive when the phone wakes. |
| No per-side line or week plan | `GET /healthz` should say `"plan": "ok"`. A cable, dumbbell or pin machine shows no plates unless you've set it to load per side in openGym. |
| "your plates can't make the last 1.25 lb a side" | Your plate set has nothing that small. Add small plates to your inventory in openGym if you own them. |
| The week plan says "Rest" on a day you trained | It shows what openGym *plans*. A workout started outside the plan doesn't change it. |
