# HD videos for the TV screen

## How to name them

Name each file after the **openGym exercise id**, a number such as `0289` (see "Finding an id" below):

```
media/
  clip/
    0289.mp4      ← dumbbell bench press
    1760.mp4      ← dumbbell goblet squat
  still/          (optional: a picture shown while the video loads)
    0289.jpg
```

- **Where:** in the server's `/data` volume, under `media/clip/` (and `media/still/`).
- **Formats:** `.mp4` (H.264, best on Android TV), `.webm`, animated `.webp` or `.gif`.
  If there are several, the TV picks them in that order.
- **Size:** anything. 1080p is plenty; the TV scales it to fit.
- **Length:** a short loop of one or two reps is ideal. The TV loops it with no sound.
- **Missing a file?** The TV falls back to openGym's own 180 px animation, so you can add
  HD videos one at a time.

### Files with other names: `map.json`

If you'd rather keep your own file names, put a `map.json` next to the `clip` folder:

```json
{
  "0289": "dumbbell-bench-press-1080p.mp4",
  "1760": "goblet-squat.mp4"
}
```

Paths in it are relative to the `media` folder. An entry in `map.json` wins over a file
named by id.

### Finding an id

Search openGym's exercise library: the id is the number in the exercise's address.

### Rights

Use videos you're allowed to use: your own recordings, or footage whose licence covers
personal use. openGym's own HD animations (the HD app and the 720/1080 px packs) are licensed
only for use inside the openGym apps, so don't copy those out.
