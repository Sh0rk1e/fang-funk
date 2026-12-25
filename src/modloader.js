/* ==========================================================================
   FANG & FUNK — PsychEngine Mod Loader v4.0 (Built from Scratch)
   Features:
     • ModVFS: case-insensitive virtual filesystem with mod-root detection
     • Reads pack.json (name, description, accent color) & weeks/*.json order
     • Full discovery of data/<song>/*.json (all difficulties + events.json)
     • Smart audio matching: Inst + Voices + split Voices-Player / Voices-Opp
     • Full character JSON + Sparrow XML/PNG + 2-frame health icon resolution
     • Stage JSON + background image matching + hide_girlfriend support
     • Loads stages/*.lua, custom_events/*.lua, custom_notetypes/*.lua, data/<song>/*.lua
     • Preloads SFX & caches images/atlases for zero-stutter gameplay
     • Non-mutating lazy loader so song restarts always restore original cast
   ========================================================================== */

(function () {
  const AUDIO_EXT_RE = /\.(ogg|mp3|wav|m4a|flac)$/i;
  const IMAGE_EXT_RE = /\.(png|jpg|jpeg|webp)$/i;
  const IGNORED_DATA_JSON_RE = /^(dialogue|events|script|credits?|weeks?|preload|freeplay).*\.json$/i;

  function normPath(p) {
    return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  }

  function lowerPath(p) {
    return normPath(p).toLowerCase();
  }

  function slug(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function compactKey(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function stripExt(name) {
    return String(name || '').replace(/\.[^/.]+$/, '');
  }

  function rgbToCss(arr, fallback = '#ffde3b') {
    if (!Array.isArray(arr) || arr.length < 3) return fallback;
    const r = Math.max(0, Math.min(255, Number(arr[0]) || 0));
    const g = Math.max(0, Math.min(255, Number(arr[1]) || 0));
    const b = Math.max(0, Math.min(255, Number(arr[2]) || 0));
    return `rgb(${r}, ${g}, ${b})`;
  }

  // ---- Native File System Access API (showDirectoryPicker) ----
  async function readDirectoryHandle(dirHandle, prefix = '') {
    const out = [];
    for await (const entry of dirHandle.values()) {
      if (entry.kind === 'file') {
        try {
          const file = await entry.getFile();
          file._relPath = prefix + entry.name;
          out.push(file);
        } catch (_) {}
      } else if (entry.kind === 'directory') {
        const sub = await readDirectoryHandle(entry, prefix + entry.name + '/');
        out.push(...sub);
      }
    }
    return out;
  }

  async function pickDirectoryNative() {
    if (typeof window.showDirectoryPicker !== 'function') {
      return { supported: false, files: null };
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: 'read' });
      const files = await readDirectoryHandle(handle, handle.name + '/');
      return { supported: true, files };
    } catch (err) {
      if (err && err.name === 'AbortError') return { supported: true, canceled: true, files: [] };
      return { supported: false, files: null };
    }
  }

  // Split a dropped/picked folder into individual mod packages if user selected a parent `mods/` folder
  function splitModRoots(rawFiles) {
    const files = Array.from(rawFiles || []);
    if (!files.length) return [];

    // Check if files look like <root>/<modName>/(data|songs|pack.json|characters)/...
    const modGroups = new Map();
    let hasRootData = false;

    for (const f of files) {
      const rel = normPath(f.webkitRelativePath || f._relPath || f.name);
      const parts = rel.split('/');
      const top2 = (parts[1] || '').toLowerCase();
      if (['data', 'songs', 'characters', 'stages', 'images', 'pack.json', 'weeks'].includes(top2)) {
        hasRootData = true;
      }
      if (parts.length >= 3 && ['data', 'songs', 'characters', 'stages', 'images', 'pack.json', 'weeks', 'custom_events'].includes((parts[2] || '').toLowerCase())) {
        const modKey = parts[1];
        if (!modGroups.has(modKey)) modGroups.set(modKey, []);
        modGroups.get(modKey).push(f);
      }
    }

    if (!hasRootData && modGroups.size >= 1) {
      return Array.from(modGroups.values());
    }
    return [files];
  }

  // ---- Recursive Drag-and-Drop Directory Reader ----
  async function readEntryFiles(entry, prefix = '') {
    if (!entry) return [];
    if (entry.isFile) {
      return await new Promise((resolve) => {
        entry.file(
          (file) => {
            file._relPath = prefix + file.name;
            resolve([file]);
          },
          () => resolve([])
        );
      });
    }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      const children = [];
      while (true) {
        const batch = await new Promise((resolve) => {
          reader.readEntries((res) => resolve(res || []), () => resolve([]));
        });
        if (!batch.length) break;
        children.push(...batch);
      }
      const nested = await Promise.all(
        children.map((child) => readEntryFiles(child, prefix + entry.name + '/'))
      );
      return nested.flat();
    }
    return [];
  }

  async function extractFilesFromDropEvent(e) {
    const items = Array.from(e.dataTransfer?.items || []);
    if (items.length && typeof items[0].webkitGetAsEntry === 'function') {
      const batches = await Promise.all(
        items.map((item) => {
          const entry = item.webkitGetAsEntry();
          return entry ? readEntryFiles(entry, '') : Promise.resolve([]);
        })
      );
      return batches.flat();
    }
    return Array.from(e.dataTransfer?.files || []);
  }

  // ---- ModVFS: Case-Insensitive Virtual Filesystem ----
  class ModVFS {
    constructor(rawFiles) {
      this.entries = [];
      this.byExactPath = new Map();
      this.textCache = new Map();
      this.imageCache = new Map();
      this.animCache = new Map();
      this.soundCache = new Map();

      for (const file of Array.from(rawFiles || [])) {
        const raw = file.webkitRelativePath || file._relPath || file.name;
        const rel = normPath(raw);
        const low = rel.toLowerCase();
        const name = file.name.toLowerCase();
        const entry = { file, rel, path: low, name };
        this.entries.push(entry);
        this.byExactPath.set(low, file);
      }
    }

    findSuffix(suffix) {
      const target = lowerPath(suffix);
      if (this.byExactPath.has(target)) return this.byExactPath.get(target);
      const slashTarget = '/' + target;
      for (const e of this.entries) {
        if (e.path === target || e.path.endsWith(slashTarget)) return e.file;
      }
      return null;
    }

    findAnySuffix(candidates) {
      for (const c of candidates) {
        const f = this.findSuffix(c);
        if (f) return f;
      }
      return null;
    }

    match(regex) {
      return this.entries.filter((e) => regex.test(e.path));
    }

    async readText(file) {
      if (!file) return null;
      const key = file.webkitRelativePath || file._relPath || `${file.name}:${file.size}:${file.lastModified}`;
      if (this.textCache.has(key)) return this.textCache.get(key);
      const txt = await file.text();
      this.textCache.set(key, txt);
      return txt;
    }

    async readJson(file) {
      const txt = await this.readText(file);
      if (!txt) return null;
      try {
        return JSON.parse(txt);
      } catch (_) {
        return null;
      }
    }

    async loadImage(nameOrFile) {
      if (!nameOrFile) return null;
      if (typeof nameOrFile !== 'string') {
        const key = '__file:' + (nameOrFile.webkitRelativePath || nameOrFile._relPath || nameOrFile.name);
        if (this.imageCache.has(key)) return this.imageCache.get(key);
        try {
          const img = await window.FangFnf.loadImageFromFile(nameOrFile);
          this.imageCache.set(key, img);
          return img;
        } catch (_) {
          this.imageCache.set(key, null);
          return null;
        }
      }
      const clean = lowerPath(nameOrFile).replace(IMAGE_EXT_RE, '');
      if (this.imageCache.has(clean)) return this.imageCache.get(clean);
      const f = this.findAnySuffix([
        `images/${clean}.png`,
        `images/${clean}.webp`,
        `images/${clean}.jpg`,
        `${clean}.png`,
        `${clean}.webp`,
        `${clean}.jpg`,
      ]);
      if (!f) {
        this.imageCache.set(clean, null);
        return null;
      }
      try {
        const img = await window.FangFnf.loadImageFromFile(f);
        this.imageCache.set(clean, img);
        return img;
      } catch (_) {
        this.imageCache.set(clean, null);
        return null;
      }
    }

    async loadAnimatedSprite(name) {
      const clean = lowerPath(name).replace(/\.(png|xml|webp|jpg)$/i, '');
      if (this.animCache.has(clean)) return this.animCache.get(clean);
      const png = this.findAnySuffix([`images/${clean}.png`, `images/${clean}.webp`, `${clean}.png`]);
      const xml = this.findAnySuffix([`images/${clean}.xml`, `${clean}.xml`]);
      if (!png || !xml) {
        this.animCache.set(clean, null);
        return null;
      }
      try {
        const [xmlText, img] = await Promise.all([
          this.readText(xml),
          this.loadImage(png),
        ]);
        if (!xmlText || !img) return null;
        const res = { img, xmlText };
        this.animCache.set(clean, res);
        return res;
      } catch (_) {
        this.animCache.set(clean, null);
        return null;
      }
    }

    async loadSound(name) {
      const clean = lowerPath(name).replace(AUDIO_EXT_RE, '');
      if (!clean) return null;
      if (this.soundCache.has(clean)) return this.soundCache.get(clean);
      if (!window.FangAudio.ctx) window.FangAudio.ensureContext();
      const f = this.findAnySuffix([
        `sounds/${clean}.ogg`,
        `sounds/${clean}.mp3`,
        `sounds/${clean}.wav`,
        `sounds/${clean}.m4a`,
        `${clean}.ogg`,
        `${clean}.mp3`,
        `${clean}.wav`,
      ]);
      if (!f) return null;
      try {
        const buf = await window.FangAudio.ctx.decodeAudioData(await f.arrayBuffer());
        this.soundCache.set(clean, buf);
        return buf;
      } catch (_) {
        return null;
      }
    }

    async preloadSmallSounds(maxBytes = 1500000) {
      if (!window.FangAudio.ctx) return 0;
      const files = this.match(/(^|\/)sounds\/[^/]+\.(ogg|mp3|wav|m4a)$/i);
      let loaded = 0;
      for (const e of files) {
        if (e.file.size > maxBytes) continue;
        const key = lowerPath(stripExt(e.name));
        if (this.soundCache.has(key)) continue;
        try {
          const buf = await window.FangAudio.ctx.decodeAudioData(await e.file.arrayBuffer());
          this.soundCache.set(key, buf);
          loaded++;
        } catch (_) {}
      }
      return loaded;
    }

    dispose() {
      this.textCache.clear();
      this.imageCache.clear();
      this.animCache.clear();
      this.soundCache.clear();
    }
  }

  // ---- Metadata Helpers ----
  function detectModName(vfs, packJson) {
    if (packJson && packJson.name) return String(packJson.name).toUpperCase();
    const first = vfs.entries[0]?.rel || '';
    if (first.includes('/')) {
      const top = first.split('/')[0];
      if (!['data', 'songs', 'images', 'characters', 'stages'].includes(top.toLowerCase())) {
        return top.replace(/[_-]+/g, ' ').toUpperCase();
      }
    }
    return 'FNF MOD PACK';
  }

  function parseEventsList(rawJson) {
    const out = [];
    const blocks = (rawJson?.song && Array.isArray(rawJson.song.events))
      ? rawJson.song.events
      : (Array.isArray(rawJson?.events) ? rawJson.events : []);
    for (const block of blocks) {
      if (!Array.isArray(block) || block.length < 2) continue;
      const time = Number(block[0]);
      const list = Array.isArray(block[1]) ? block[1] : [];
      for (const ev of list) {
        if (!Array.isArray(ev) || !ev[0]) continue;
        out.push({
          time: Math.round(time),
          name: String(ev[0]),
          value1: String(ev[1] ?? ''),
          value2: String(ev[2] ?? ''),
          fired: false,
        });
      }
    }
    return out;
  }

  function classifyAudioFileIntoBucket(bucket, fname, file) {
    const low = fname.toLowerCase();
    if (low.includes('inst')) bucket.inst = file;
    else if (/voices[-_](player|bf)/i.test(low)) bucket.voicesPlayer = file;
    else if (/voices[-_](opponent|dad|opp)/i.test(low)) bucket.voicesOpp = file;
    else if (low.includes('voice')) bucket.voices = file;
  }

  // ---- Main Scanner ----
  async function scanModFolder(rawFiles, onProgress = null) {
    const vfs = new ModVFS(rawFiles);
    const warnings = [];

    // 1. Read pack.json & pack.png if present
    const packFile = vfs.findSuffix('pack.json');
    const packJson = packFile ? await vfs.readJson(packFile) : null;
    const modName = detectModName(vfs, packJson);
    const modColor = rgbToCss(packJson?.color, '#ffde3b');
    let packIconDataUrl = null;
    const packPng = vfs.findSuffix('pack.png');
    if (packPng) {
      const iconImg = await vfs.loadImage(packPng);
      if (iconImg) {
        try {
          const c = document.createElement('canvas');
          c.width = iconImg.width;
          c.height = iconImg.height;
          c.getContext('2d').drawImage(iconImg, 0, 0);
          packIconDataUrl = c.toDataURL('image/png');
        } catch (_) {}
      }
    }

    // 2. Read weeks/*.json for official song order & colors
    const weekEntries = vfs.match(/(^|\/)weeks\/[^/]+\.json$/i);
    const weekSongOrder = [];
    const weekSongColor = new Map();
    for (const we of weekEntries) {
      const wj = await vfs.readJson(we.file);
      if (!wj || !Array.isArray(wj.songs)) continue;
      for (const entry of wj.songs) {
        if (!Array.isArray(entry) || !entry[0]) continue;
        const key = compactKey(entry[0]);
        if (!weekSongOrder.includes(key)) weekSongOrder.push(key);
        if (Array.isArray(entry[2])) weekSongColor.set(key, rgbToCss(entry[2], modColor));
      }
    }

    // 3. Index characters/*.json & stages/*.json
    const charJsonMap = new Map();
    vfs.match(/(^|\/)characters\/[^/]+\.json$/i).forEach((e) => {
      charJsonMap.set(stripExt(e.name).toLowerCase(), e.file);
      charJsonMap.set(slug(stripExt(e.name)), e.file);
    });

    const stageJsonMap = new Map();
    vfs.match(/(^|\/)stages\/[^/]+\.json$/i).forEach((e) => {
      stageJsonMap.set(stripExt(e.name).toLowerCase(), e.file);
      stageJsonMap.set(slug(stripExt(e.name)), e.file);
    });

    // 4. Index stage image candidates
    const stageImageEntries = vfs
      .match(/(^|\/)images\/(?!characters\/|icons\/|notes\/).*\.(png|jpg|jpeg|webp)$/i)
      .filter((e) => /(stage|bg|back|street|sky|wall|floor|room|alley|week|city|hall|elevator)/i.test(e.name));

    // 5. Index all audio stems in songs/<song>/
    const audioBuckets = new Map();
    vfs.match(/(^|\/)songs\/([^/]+)\/[^/]+\.(ogg|mp3|wav|m4a|flac)$/i).forEach((e) => {
      const m = e.path.match(/(?:^|\/)songs\/([^/]+)\/([^/]+)$/);
      if (!m) return;
      const folderKey = compactKey(m[1]);
      if (!audioBuckets.has(folderKey)) {
        audioBuckets.set(folderKey, { inst: null, voices: null, voicesPlayer: null, voicesOpp: null });
      }
      classifyAudioFileIntoBucket(audioBuckets.get(folderKey), m[2], e.file);
    });

    // 6. Index shared Lua scripts (custom_events & custom_notetypes)
    const customEventLuas = vfs.match(/(^|\/)custom_events\/[^/]+\.lua$/i);
    const customNoteLuas = vfs.match(/(^|\/)custom_notetypes\/[^/]+\.lua$/i);
    const sharedLuas = [];
    for (const e of [...customEventLuas, ...customNoteLuas]) {
      sharedLuas.push({ name: e.file.name, code: await vfs.readText(e.file) });
    }

    // 7. Discover all song folders inside data/<song>/
    const dataJsons = vfs.match(/(^|\/)data\/([^/]+)\/[^/]+\.json$/i);
    const songBuckets = new Map();
    for (const e of dataJsons) {
      if (IGNORED_DATA_JSON_RE.test(e.name)) continue;
      const m = e.path.match(/(?:^|\/)data\/([^/]+)\/([^/]+)\.json$/);
      if (!m) continue;
      const folderName = m[1];
      const base = m[2];
      let diff = 'normal';
      if (base.endsWith('-easy')) diff = 'easy';
      else if (base.endsWith('-hard')) diff = 'hard';
      else if (base.endsWith('-normal')) diff = 'normal';
      else if (base !== folderName && base.includes('-')) diff = base.split('-').pop();

      if (!songBuckets.has(folderName)) {
        songBuckets.set(folderName, { folderName, charts: new Map(), eventsFile: null });
      }
      songBuckets.get(folderName).charts.set(diff, e.file);
    }

    // Attach events.json files per song
    vfs.match(/(^|\/)data\/([^/]+)\/events\.json$/i).forEach((e) => {
      const m = e.path.match(/(?:^|\/)data\/([^/]+)\/events\.json$/);
      if (m && songBuckets.has(m[1])) {
        songBuckets.get(m[1]).eventsFile = e.file;
      }
    });

    // Character sprite cache (per mod)
    const characterCache = new Map();

    async function resolveCharacter(charName) {
      if (!charName) return null;
      const key = String(charName).toLowerCase();
      if (characterCache.has(key)) return characterCache.get(key);

      const jsonFile = charJsonMap.get(key) || charJsonMap.get(slug(key));
      const charDef = jsonFile ? await vfs.readJson(jsonFile) : null;

      let pngFile = null;
      let xmlFile = null;

      if (charDef && charDef.image) {
        const imgPath = lowerPath(charDef.image);
        pngFile = vfs.findAnySuffix([`images/${imgPath}.png`, `${imgPath}.png`, `images/${imgPath}.webp`]);
        xmlFile = vfs.findAnySuffix([`images/${imgPath}.xml`, `${imgPath}.xml`]);
      }

      // Fuzzy fallback inside images/characters/
      if (!pngFile || !xmlFile) {
        const ck = compactKey(key);
        const xmlEntry = vfs.entries.find(
          (e) => e.path.endsWith('.xml') && e.path.includes('character') && compactKey(stripExt(e.name)).includes(ck)
        );
        if (xmlEntry) {
          xmlFile = xmlEntry.file;
          pngFile = vfs.findSuffix(xmlEntry.path.replace(/\.xml$/i, '.png'));
        }
      }

      if (!pngFile || !xmlFile) {
        warnings.push(`Character sprite missing: ${charName}`);
        characterCache.set(key, null);
        return null;
      }

      try {
        const [xmlText, img] = await Promise.all([vfs.readText(xmlFile), vfs.loadImage(pngFile)]);
        const atlas = window.FangFnf.parseSparrowAtlas(xmlText, img, { charDef, name: charName });
        const ctrl = window.FangFnf.createSpriteController(atlas);

        // Attach 2-frame health icon if available
        const iconName = (charDef?.healthicon || charName).toLowerCase();
        const iconFile = vfs.findAnySuffix([
          `images/icons/icon-${iconName}.png`,
          `icons/icon-${iconName}.png`,
          `images/icons/${iconName}.png`,
          `icon-${iconName}.png`,
        ]);
        if (iconFile) ctrl.healthIconImg = await vfs.loadImage(iconFile);

        characterCache.set(key, ctrl);
        return ctrl;
      } catch (err) {
        warnings.push(`Character parse error (${charName}): ${err.message}`);
        characterCache.set(key, null);
        return null;
      }
    }

    async function resolveStage(stageName) {
      const key = String(stageName || 'stage').toLowerCase();
      const stageFile = stageJsonMap.get(key) || stageJsonMap.get(slug(key));
      const def = stageFile ? await vfs.readJson(stageFile) : null;

      const stageData = {
        name: key,
        defaultZoom: Number(def?.defaultZoom) || 0.9,
        isPixelStage: Boolean(def?.isPixelStage),
        boyfriend: Array.isArray(def?.boyfriend) ? [Number(def.boyfriend[0]) || 770, Number(def.boyfriend[1]) || 100] : [770, 100],
        girlfriend: Array.isArray(def?.girlfriend) ? [Number(def.girlfriend[0]) || 400, Number(def.girlfriend[1]) || 130] : [400, 130],
        opponent: Array.isArray(def?.opponent) ? [Number(def.opponent[0]) || 100, Number(def.opponent[1]) || 100] : [100, 100],
        hideGirlfriend: Boolean(def?.hide_girlfriend),
        cameraBoyfriend: Array.isArray(def?.camera_boyfriend) ? [Number(def.camera_boyfriend[0]) || 0, Number(def.camera_boyfriend[1]) || 0] : [0, 0],
        cameraOpponent: Array.isArray(def?.camera_opponent) ? [Number(def.camera_opponent[0]) || 0, Number(def.camera_opponent[1]) || 0] : [0, 0],
        cameraGirlfriend: Array.isArray(def?.camera_girlfriend) ? [Number(def.camera_girlfriend[0]) || 0, Number(def.camera_girlfriend[1]) || 0] : [0, 0],
        cameraSpeed: Number(def?.camera_speed) || 1.0,
        hasStageJson: Boolean(def),
        image: null,
      };

      const ck = compactKey(key);
      const best =
        stageImageEntries.find((e) => ck && compactKey(e.name).includes(ck)) ||
        stageImageEntries[0] ||
        null;
      if (best) stageData.image = await vfs.loadImage(best.file);
      return stageData;
    }

    // 8. Build lazy song objects
    const songs = [];
    let count = 0;
    let totalLuaCount = sharedLuas.length;

    for (const [folderName, bucket] of songBuckets.entries()) {
      count++;
      if (onProgress) onProgress(`Scanning (${count}/${songBuckets.size}): ${folderName}`);

      const sampleFile =
        bucket.charts.get('normal') ||
        bucket.charts.get('hard') ||
        bucket.charts.get('easy') ||
        Array.from(bucket.charts.values())[0];
      if (!sampleFile) continue;

      const rawJson = await vfs.readJson(sampleFile);
      const header = rawJson?.song || rawJson;
      if (!header || !Array.isArray(header.notes)) continue;

      const songKey = compactKey(folderName);
      const audioBucket =
        audioBuckets.get(songKey) ||
        audioBuckets.get(compactKey(header.song)) ||
        null;

      const songId = `mod-${slug(modName)}-${slug(folderName)}`;
      const title = String(header.song || folderName).toUpperCase();
      const bpm = Number(header.bpm) || 120;
      const p1 = String(header.player1 || 'bf');
      const p2 = String(header.player2 || 'dad');
      const color = weekSongColor.get(compactKey(title)) || weekSongColor.get(songKey) || modColor;

      const chartFiles = {
        easy: bucket.charts.get('easy') || sampleFile,
        normal: bucket.charts.get('normal') || sampleFile,
        hard: bucket.charts.get('hard') || sampleFile,
      };

      const songLuaEntries = vfs.match(
        new RegExp(`(^|/)data/${folderName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^/]+\\.lua$`, 'i')
      );
      totalLuaCount += songLuaEntries.length;

      const songObj = {
        id: songId,
        title,
        opponentId: 'vex',
        opponentName: p2.toUpperCase(),
        opponentRole: modName,
        genre: audioBucket?.voices || audioBucket?.voicesPlayer ? 'MOD DUAL-STEM' : audioBucket?.inst ? 'MOD INST' : 'MOD CHART',
        bpm,
        color,
        stageTheme: 'arena',
        synthStyle: 'funk',
        isCustom: true,
        isModSong: true,
        modName,
        hasAudioMatch: Boolean(audioBucket && (audioBucket.inst || audioBucket.voices || audioBucket.voicesPlayer)),
        description: `${modName} • ${p1} vs. ${p2} • Stage: ${header.stage || 'stage'} • ${Array.from(bucket.charts.keys()).join('/').toUpperCase()}`,
        ensureLoaded: async (diff = 'normal') => {
          const cFile = chartFiles[diff] || chartFiles.normal;
          const parsed = window.FangFnf.parsePsychChartFull(await vfs.readJson(cFile), title);

          // Merge external events.json
          if (bucket.eventsFile) {
            const evJson = await vfs.readJson(bucket.eventsFile);
            if (evJson) {
              parsed.events.push(...parseEventsList(evJson));
              parsed.events.sort((a, b) => a.time - b.time);
            }
          }

          // Decode audio stems once & cache in FangAudio
          if (audioBucket && !window.FangAudio.hasStemsForSong(songId)) {
            window.FangAudio.ensureContext();
            const stems = {};
            const decode = async (file) => file ? await window.FangAudio.decodeAudioBlobOrFile(file, null) : null;
            [stems.inst, stems.voices, stems.voicesPlayer, stems.voicesOpp] = await Promise.all([
              decode(audioBucket.inst),
              decode(audioBucket.voices),
              decode(audioBucket.voicesPlayer),
              decode(audioBucket.voicesOpp),
            ]);
            if (stems.inst || stems.voices || stems.voicesPlayer || stems.voicesOpp) {
              window.FangAudio.setSongStems(songId, stems);
            }
          }

          // Load stage + characters + icons in parallel
          const stageName = parsed.stage || header.stage || 'stage';
          const stageData = await resolveStage(stageName);
          const gfName = parsed.gfVersion || String(header.gfVersion || header.player3 || 'gf');
          const showGf = !stageData.hideGirlfriend && gfName && gfName.toLowerCase() !== 'none';

          const [playerSprite, oppSprite, gfSprite] = await Promise.all([
            resolveCharacter(parsed.player1 || p1),
            resolveCharacter(parsed.player2 || p2),
            showGf ? resolveCharacter(gfName) : Promise.resolve(null),
          ]);

          // Gather Lua scripts: stage -> custom_events/notetypes -> song scripts
          const luaScripts = [];
          const stageLua = vfs.findSuffix(`stages/${stageName.toLowerCase()}.lua`);
          if (stageLua) luaScripts.push({ name: stageLua.name, code: await vfs.readText(stageLua) });
          luaScripts.push(...sharedLuas);
          for (const se of songLuaEntries) {
            luaScripts.push({ name: se.file.name, code: await vfs.readText(se.file) });
          }

          // Preload small mod sound effects
          await vfs.preloadSmallSounds();

          // Always assign true starting cast (so restarts reset Change Character swaps)
          songObj.playerSprite = playerSprite;
          songObj.oppSprite = oppSprite;
          songObj.gfSprite = showGf ? gfSprite : null;
          songObj.stageData = stageData;
          songObj.stageImage = stageData.image;
          songObj.resolveCharacter = resolveCharacter;
          songObj.modAssets = {
            luaScripts,
            loadImage: (name) => vfs.loadImage(name),
            loadAnimatedSprite: (name) => vfs.loadAnimatedSprite(name),
            playSound: async (name, vol = 1.0) => {
              const buf = await vfs.loadSound(name);
              if (buf) window.FangAudio.playSfxBuffer(buf, Number(vol) || 1);
            },
          };

          return parsed;
        },
        buildChart: () => ({ notes: [], events: [], sections: [], durationMs: 60000 }),
      };

      songs.push(songObj);
    }

    // Sort songs by official weeks/*.json order when available
    if (weekSongOrder.length > 0) {
      songs.sort((a, b) => {
        const ia = weekSongOrder.indexOf(compactKey(a.title));
        const ib = weekSongOrder.indexOf(compactKey(b.title));
        if (ia === -1 && ib === -1) return a.title.localeCompare(b.title);
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      });
    }

    return {
      id: 'modpack-' + slug(modName) + '-' + Date.now(),
      modName,
      description: packJson?.description || '',
      accentColor: modColor,
      packIconDataUrl,
      songs,
      characterCount: charJsonMap.size,
      stageCount: stageJsonMap.size,
      luaScriptCount: totalLuaCount,
      audioFolderCount: audioBuckets.size,
      warnings,
      dispose: () => {
        songs.forEach((s) => {
          window.FangAudio.stemMap.delete(s.id);
          window.FangAudio.bufferMap.delete(s.id);
        });
        vfs.dispose();
      },
    };
  }

  async function scanModsFromFiles(rawFiles, onProgress = null) {
    const groups = splitModRoots(rawFiles);
    const packs = [];
    for (const group of groups) {
      const pack = await scanModFolder(group, onProgress);
      if (pack.songs.length > 0) packs.push(pack);
    }
    return packs;
  }

  window.FangModLoader = {
    pickDirectoryNative,
    extractFilesFromDropEvent,
    scanModFolder,
    scanModsFromFiles,
    ModVFS,
  };
})();
