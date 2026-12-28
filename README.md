# FANG & FUNK

A browser-based rhythm battle game inspired by **Friday Night Funkin' / PsychEngine** and **Beast Beat**, built with pure HTML5 Canvas and the Web Audio API — no build step required.

## Features
- **4 Original Tracks** across Easy / Normal / Hard (`NEON FANG`, `BASS GRAVEYARD`, `OVERDRIVE CROWN`, and the 172 BPM boss battle `MIDNIGHT FANG`).
- **Own Song Import Studio** — drag & drop any MP3/WAV/OGG/M4A for automatic BPM detection, onset-peak charting, waveform preview, and IndexedDB library saving.
- **PsychEngine and Codename Engine Mod Support** — load single mod folders or an entire `mods/` directory via **📁 MODS**:
  - `pack.json`, `pack.png`, and `weeks/*.json` song order & colors
  - Dual-stem audio (`Inst` + `Voices`, plus split `Voices-Player` / `Voices-Opponent`)
  - Sparrow `.xml` + `.png` character & GF sprites with exact `position`, `camera_position`, `scale`, `flip_x`, `offsets`, `fps`, `indices`, and rotated frames
  - `stages/*.json`, 2-frame health bar icons, and `healthbar_colors`
  - Sandboxed Lua 5.1-compatible scripts and a browser HScript compatibility runtime for Codename mods
  - Codename XML stages and characters, FlxAnimate sprite atlases, and script-driven cutscenes
- **Tablet & Touch Friendly** — multi-touch chord & slide lane pads, tappable Fever meter, safe-area insets, `touch-action: none`, and standalone PWA manifest.
- **Chart Editor** — edit sections, place Normal / Golden Fever / Hazard Mine notes, undo (`Ctrl+Z`), test-play instantly, and export PsychEngine `.json`.
- **Modifiers & Polish** — live song speed (`0.5×`–`2.0×`), Mirror, Random, No Fail, 1-Miss, Metronome, note skins, custom keybinds, Early/Late ms indicator, and 8 unlockable trophies.

## Controls
- **Desktop**: `D F J K` (remappable in Settings), `← ↓ ↑ →`, or `Z X , .`
- **Fever Mode**: `SPACE` (or tap the **FEVER** meter)
- **Song Speed**: `[` / `-` (slower), `]` / `=` (faster), or HUD **`−` / `+`** buttons
- **Pause**: `ESC` or `P`
- **Tablet / Mobile**: Multi-touch arrow pads appear automatically (also toggleable in **Settings → Touch Controls**).

## Run Locally
```bash
python -m http.server 8080
```
Then open `http://127.0.0.1:8080`.

## Publish to GitHub Pages
1. Create a new GitHub repository and push this folder to the `main` branch:
   ```bash
   git init
   git add .
   git commit -m "Initial commit: FANG & FUNK"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
2. On GitHub, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. The included [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) automatically publishes the site to `https://<your-username>.github.io/<your-repo>/`.

## License
MIT — see [LICENSE](LICENSE).
