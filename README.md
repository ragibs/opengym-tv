# openGym TV

A companion tool for [openGym](https://github.com/DuarteSantos8/openGym) that puts your workout
on a TV, projector or any big screen while you train. Start a workout on your phone or watch and
the big screen follows along by itself: the current exercise with its animation, the set,
weight × reps, the rest countdown and what's next. You never touch a remote.

> **Not part of openGym.** openGym TV is an independent, unofficial companion project. It isn't
> made, endorsed or supported by the openGym project. It works only with a **self-hosted openGym
> server**, and it only shows what that server already has. All credit for openGym (the app, the
> server, the watch relay, the exercise library and its media) goes to the
> [openGym project](https://github.com/DuarteSantos8/openGym) and its authors. See
> [Credits](#credits).

![The idle screen: a large clock, the date and the week's plan](docs/idle.png)

| During a workout | |
|---|---|
| ![Dumbbell Romanian deadlift: exercise 1 of 6, all four sets done, 40 lb × 10, with last time's sets](docs/screenshots/workout-rdl.png) | ![Cable pull through with rope: exercise 4 of 6, all three sets done, 25 lb × 15](docs/screenshots/workout-pull-through.png) |

Screenshots from a projector. The exercise animation (left) comes from your own openGym server;
it's covered here because openGym's artwork isn't ours to republish.

## What it shows

- **During a workout:** the exercise and its looping animation (from your own openGym server),
  "Set 2 of 4", the target (`185 lb × 5`), left/right side for single-side sets, the rest
  countdown with the next set, a "Paused" chip, what's up next, elapsed time and overall
  progress.
- **During a timed hold:** "Get ready" and the hold's countdown, when openGym's **Timed holds
  start by themselves** is on (Settings → Workout). See
  [docs/DEPLOY.md](docs/DEPLOY.md#troubleshooting).
- **How to load the bar** (optional, needs an API token): `70 lb per side` with the plates to put
  on each side, drawn as round plates. It uses openGym's own rules: your plate set, your bar
  weights and whether the exercise loads per side or as one stack.
- **Between workouts:** a large clock, the date and the week's plan from openGym
  (`Today Rest · Sun Push A`).

## What you need

- **A self-hosted openGym server**, with your phone app connected to it. openGym TV doesn't work
  with the openGym phone app on its own ("On this phone only, not connected to a server"): in
  that mode everything stays on the phone, and there's no server for a TV to follow. That's
  the same reason openGym's own Zepp OS watch app needs a server.
- **HTTPS** for the TV page (see [docs/DEPLOY.md](docs/DEPLOY.md)).
- **A TV or projector with a browser**, or an Android TV device for the app in `android/`.

## How it works

The openGym app leaves a snapshot of the running workout in a mailbox on your openGym server for
paired watches (the "watch relay"). openGym TV pairs with your server the way a watch does, reads
that snapshot every 2 seconds and never writes anything back.

```
iPhone / Apple Watch ──► your openGym server ──► opengym-tv ──► TV browser or the Android TV app
                         (watch mailbox,          (this repo)
                          plan via API token)
```

- **Read-only.** The watch link can only read the mailbox, and the optional API token is
  view-only. Nothing here can change a workout or a plan.
- **Nothing to change in openGym.** The screen appears under Settings → Zepp OS watch under the
  name you give it. Unpairing it there, "Sign out everywhere" or a new password cuts it off.
- **About 2–3 s behind your phone.** Sets logged on the watch while the phone is locked reach the
  TV when the phone wakes, because the snapshot comes from the phone app.
- **No dependencies.** One Node 22 server and plain HTML, CSS and JavaScript.

## Quick start

```bash
docker run -d --name opengym-tv -p 3000:3000 \
  -e OPENGYM_URL=https://gym.example.com \
  -v opengym-tv-data:/data \
  ghcr.io/ragibs/opengym-tv:latest
```

The image runs on PCs and servers (amd64) and Raspberry Pi (arm64 and arm/v7).

Put it behind HTTPS (a TV pairing cookie is `Secure`), open it on the TV, and pair it from your
phone. [docs/DEPLOY.md](docs/DEPLOY.md) covers Docker Compose, running next to openGym on the
same Docker host, home networks without a public domain, Coolify, the API token, updates and
troubleshooting.

## Pairing a screen

1. Open openGym TV on the TV: the Android TV app, or your opengym-tv address in a TV browser. It
   shows a 6-character code and a QR code.
2. In openGym, open **Settings → Zepp OS watch → Pair a watch**. It shows a 12-character code
   that lasts 10 minutes.
3. Scan the TV's QR code with your phone. The pairing page opens with the TV's code already
   filled in. Type openGym's code, name the screen ("Living room projector") and tap **Pair TV**.

The TV switches over by itself. Pair more screens the same way. openGym keeps up to 5 watch
links per profile.

## Configuration

| Variable | Required | Default | What it does |
|---|---|---|---|
| `OPENGYM_URL` | yes | | Your self-hosted openGym server, e.g. `https://gym.example.com`. Checked at start: `/healthz` reports `"opengym": "ok"` once it answers as openGym |
| `OPENGYM_TOKEN` | no | | A view-only openGym API token. Turns on per-side loading, plates and the week's plan. See [docs/DEPLOY.md](docs/DEPLOY.md#the-api-token-optional) |
| `PORT` | no | `3000` | The port the server listens on |
| `DATA_DIR` | no | `/data` | Where the pairing state lives. Keep it on a volume |

## The Android TV app

`android/` is a small launcher app: it opens your opengym-tv page full screen, keeps the screen
on and reconnects after Wi-Fi drops. It's built with the Android SDK's own tools, without
Gradle:

```bash
TV_URL=https://tv.example.com/ android/build.sh
adb connect <tv-ip>:5555
adb install -r openGym-TV.apk
```

[docs/DEPLOY.md](docs/DEPLOY.md#the-android-tv-app) has the details. Any TV browser works too.

## Files

| Path | What |
|---|---|
| `server.js` | Pairing, reading openGym's mailbox, serving the pages and passing through your openGym server's exercise animations |
| `plan.js` | With an API token: plate loading and the week's plan, following openGym's own rules |
| `public/` | The TV page (`index.html`, `tv.css`, `tv.js`) and the phone's pairing page (`pair.*`) |
| `Dockerfile` | The image, published as `ghcr.io/ragibs/opengym-tv` |
| `.github/workflows/image.yml` | Builds and publishes that image on every change to `main` |
| `Dockerfile.coolify` | For Coolify without Git: the files are mounted as file storages |
| `docker-compose.yml` | An example for Docker Compose |
| `docker-compose.with-opengym.yml` | Runs next to openGym's own Compose stack, on its network |
| `android/` | The Android TV app and `build.sh` |
| `docs/` | Deployment guide and screenshots |

`GET /healthz` reports a fingerprint of each source file and the token status, so you can check
that a deployment runs what you expect.

## Credits

openGym TV exists because of [openGym](https://github.com/DuarteSantos8/openGym), and all credit
for openGym belongs to its project and authors. That includes the app, the server, the watch
relay this screen reads, the exercise library and every exercise animation and image.

- **Media:** the exercise animations on the screen come from your own openGym server, under
  openGym's media licence. openGym TV stores and ships no media of its own, and the screenshots
  here cover the animations rather than republish them.
- **Code:** `plan.js` follows openGym's plate-loading and scheduling code so the screen agrees
  with the app, and its exercise-equipment table comes from openGym's catalogue.
- **Names:** "openGym" is the openGym project's name, used here only to say what this tool
  works with.

openGym TV is not affiliated with or endorsed by the openGym project. Please don't report
openGym TV problems to openGym; open an issue here instead.

## Licence

AGPL-3.0-or-later, the same as openGym.
