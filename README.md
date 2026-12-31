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
  - Sandboxed Lua 5.1-compatible scripts (`onCountdownTick`, `onPause`/`onResume`, `keyboardJustPressed`, tagged SFX pause/resume/fade/query, instant note/camera tweens) and a browser HScript compatibility runtime for Codename mods (including nested generics, shift operators, local typed functions, shadowed vars, and `switch` expressions)
  - Codename XML stages and characters, FlxAnimate sprite atlases, and script-driven cutscenes
  - Browser compatibility is best-effort; native `.dll` plugins, compiled engine code, custom game states, and unsupported engine APIs cannot run in the browser.
- **Tablet & Touch Friendly** — multi-touch chord & slide lane pads, tappable Fever meter, safe-area insets, `touch-action: none`, and standalone PWA manifest.
- **Chart Editor** — edit sections, place Normal / Golden Fever / Hazard Mine notes, undo (`Ctrl+Z`), test-play instantly, and export PsychEngine `.json`.
- **Modifiers & Polish** — live song speed (`0.5×`–`2.0×`), Mirror, Random, No Fail, 1-Miss, Metronome, note skins, custom keybinds, Early/Late ms indicator, and 8 unlockable trophies.

## Controls
- **Desktop**: `D F J K` (remappable in Settings), `← ↓ ↑ →`, or `Z X , .`
- **Fever Mode**: `SPACE` (or tap the **FEVER** meter)
- **Song Speed**: `[` / `-` (slower), `]` / `=` (faster), or HUD **`−` / `+`** buttons
- **Pause**: `ESC` or `P`
- **Tablet / Mobile**: Multi-touch arrow pads appear automatically (also toggleable in **Settings → Touch Controls**).

The optional PsychEngine/Codename base asset bundles are not included. Base-asset fallback is disabled by default; mods should include the characters and stage assets they use. To enable fallback when you have licensed copies in `assets/psych-base/` and `assets/codename-base/`, add `data-base-assets="true"` to the root `<html>` element.

## License
MIT — see [LICENSE](LICENSE).
