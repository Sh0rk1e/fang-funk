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
  const BASE_ASSETS_ENABLED = document.documentElement.dataset.baseAssets === 'true';

  let baseManifestPromise;
  let cnBaseManifestPromise;
  const baseFileCache = new Map();
  function getBaseManifest() {
    if (!BASE_ASSETS_ENABLED) return Promise.resolve(null);
    if (!baseManifestPromise) {
      baseManifestPromise = fetch('assets/psych-base/manifest.json')
        .then(r => r.ok ? r.json() : null).catch(() => null);
    }
    return baseManifestPromise;
  }
  async function getBaseFile(key, engine = 'psych') {
    if (!BASE_ASSETS_ENABLED) return null;
    const psych = async () => ({ manifest: await getBaseManifest(), root: 'assets/psych-base/' });
    const codename = async () => {
      if (!cnBaseManifestPromise) {
        cnBaseManifestPromise = fetch('assets/codename-base/manifest.json')
          .then(r => r.ok ? r.json() : null).catch(() => null);
      }
      return { manifest: await cnBaseManifestPromise, root: 'assets/codename-base/' };
    };
    let rel, root;
    for (const load of engine === 'codename' ? [codename, psych] : [psych, codename]) {
      const base = await load();
      rel = base.manifest?.files?.[lowerPath(key)];
      if (rel) { root = base.root; break; }
    }
    if (!rel) return null;
    const cacheKey = root + rel;
    if (!baseFileCache.has(cacheKey)) {
      baseFileCache.set(cacheKey, fetch(root + rel.split('/').map(encodeURIComponent).join('/'))
        .then(r => r.ok ? r.blob() : null)
        .then(blob => blob ? new File([blob], rel.split('/').pop()) : null)
        .catch(() => null));
    }
    return baseFileCache.get(cacheKey);
  }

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

  // Split dropped/picked files into individual mod packages!
  // Handles:
  //   1. Single mod folder:        Elevator/data/...
  //   2. Multiple dropped folders: Elevator/data/... + LemmeAsk/data/...
  //   3. Parent `mods/` folder:    mods/Elevator/data/... + mods/LemmeAsk/data/...
  const MOD_MARKERS = new Set([
    'assets', 'data', 'songs', 'characters', 'stages', 'images',
    'pack.json', 'weeks', 'custom_events', 'custom_notetypes', 'sounds',
  ]);

  function findNestedModRoot(relPath) {
    const parts = normPath(relPath).split('/').filter(Boolean);
    let best = null;
    for (let i = 0; i < parts.length - 2; i++) {
      if (parts[i].toLowerCase() !== 'mods' || !MOD_MARKERS.has(parts[i + 2].toLowerCase())) continue;
      best = parts.slice(0, i + 2).join('/');
    }
    return best;
  }

  function splitModRoots(rawFiles) {
    const files = Array.from(rawFiles || []);
    if (!files.length) return [];

    // Engine distributions often contain a mods/<pack> tree alongside assets.
    // Keep each nested pack separate from the distribution's base assets.
    const nestedPacks = new Map();
    const remaining = [];
    for (const file of files) {
      const rel = normPath(file.webkitRelativePath || file._relPath || file.name);
      const root = findNestedModRoot(rel);
      if (!root) {
        remaining.push(file);
        continue;
      }
      const key = root.toLowerCase();
      if (!nestedPacks.has(key)) nestedPacks.set(key, { root, files: [] });
      nestedPacks.get(key).files.push(file);
    }
    if (nestedPacks.size) {
      const roots = Array.from(nestedPacks.values());
      // A folder that contains another recognized pack is only a wrapper. Its
      // assets remain available to the nested pack, but it is not a separate mod.
      const packs = roots.filter((candidate) => !roots.some((other) =>
        other.root.length > candidate.root.length &&
        other.root.toLowerCase().startsWith(candidate.root.toLowerCase() + '/')
      ));
      const groups = packs.map((pack) => pack.files);
      const wrapperRoots = roots.filter((candidate) => !packs.includes(candidate)).map((item) => item.root.toLowerCase());
      const remainingByRoot = new Map();
      for (const file of remaining) {
        const rel = normPath(file.webkitRelativePath || file._relPath || file.name);
        const path = rel.toLowerCase();
        if (wrapperRoots.some((parent) => path === parent || path.startsWith(parent + '/'))) continue;

        const root = rel.split('/')[0];
        if (!remainingByRoot.has(root)) remainingByRoot.set(root, []);
        remainingByRoot.get(root).push(file);
      }
      groups.push(...remainingByRoot.values());
      return groups;
    }

    // Collect distinct top-level folder names (parts[0])
    const topFolders = new Set();
    let hasSubModMarkers = false;
    let hasDirectMarkers = false;

    for (const f of files) {
      const rel = normPath(f.webkitRelativePath || f._relPath || f.name);
      const parts = rel.split('/');
      if (parts.length >= 2) topFolders.add(parts[0]);
      const p1 = (parts[1] || '').toLowerCase();
      const p2 = (parts[2] || '').toLowerCase();
      if (MOD_MARKERS.has(p1)) hasDirectMarkers = true;
      if (parts.length >= 3 && MOD_MARKERS.has(p2)) hasSubModMarkers = true;
    }

    // Case 2: Multiple separate mod folders dragged & dropped together
    if (topFolders.size > 1) {
      const groups = new Map();
      for (const f of files) {
        const rel = normPath(f.webkitRelativePath || f._relPath || f.name);
        const top = rel.split('/')[0];
        if (!groups.has(top)) groups.set(top, []);
        groups.get(top).push(f);
      }
      return Array.from(groups.values());
    }

    // Case 3: Single parent `mods/` folder containing multiple mod subfolders
    if (!hasDirectMarkers && hasSubModMarkers) {
      const groups = new Map();
      for (const f of files) {
        const rel = normPath(f.webkitRelativePath || f._relPath || f.name);
        const parts = rel.split('/');
        if (parts.length >= 3) {
          const modKey = parts[1];
          if (!groups.has(modKey)) groups.set(modKey, []);
          groups.get(modKey).push(f);
        }
      }
      if (groups.size >= 1) return Array.from(groups.values());
    }

    // Case 1: Single mod folder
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
    constructor(rawFiles, sharedFiles = []) {
      this.entries = [];
      this.sharedEntries = [];
      this.byExactPath = new Map();
      this.textCache = new Map();
      this.imageCache = new Map();
      this.resolvedImageCache = new Map();
      this.animCache = new Map();
      this.noteAtlasCache = new Map();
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
      for (const file of sharedFiles) {
        const rel = normPath(file.webkitRelativePath || file._relPath || file.name);
        this.sharedEntries.push({ file, rel, path: rel.toLowerCase(), name: file.name.toLowerCase() });
      }
    }

    findSuffix(suffix) {
      const target = lowerPath(suffix);
      if (this.byExactPath.has(target)) return this.byExactPath.get(target);
      const slashTarget = '/' + target;
      for (const e of this.entries) {
        if (e.path === target || e.path.endsWith(slashTarget)) return e.file;
      }
      for (const e of this.sharedEntries) {
        if (e.path === target || e.path.endsWith(slashTarget)) return e.file;
      }
      return null;
    }

    findAnySuffix(candidates) {
      // Resolve every candidate in the mod before considering engine assets.
      for (const entries of [this.entries, this.sharedEntries]) {
        for (const candidate of candidates) {
          const target = lowerPath(candidate);
          const entry = entries.find((e) => e.path === target || e.path.endsWith('/' + target));
          if (entry) return entry.file;
        }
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

    getText(name, engine = 'psych') {
      if (!name) return '';
      const clean = lowerPath(name);
      const candidates = [clean, `${clean}.hx`, `${clean}.txt`, `${clean}.json`, `${clean}.xml`, `data/${clean}`, `scripts/${clean}`];
      for (const candidate of candidates) {
        const file = this.findAnySuffix([candidate]) || null;
        if (!file) continue;
        const key = file.webkitRelativePath || file._relPath || `${file.name}:${file.size}:${file.lastModified}`;
        if (this.textCache.has(key)) return this.textCache.get(key);
      }
      return '';
    }

    getCachedImage(name, engine = 'psych') {
      if (!name) return null;
      const clean = lowerPath(name).replace(IMAGE_EXT_RE, '');
      const key = `${engine}:${clean}`;
      return this.resolvedImageCache.get(key) || null;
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

    async loadImage(nameOrFile, engine = 'psych') {
      if (!nameOrFile) return null;
      if (typeof nameOrFile !== 'string') {
        if (!this.imageCache.has(nameOrFile)) {
          this.imageCache.set(nameOrFile, Promise.resolve()
            .then(() => window.FangFnf.loadImageFromFile(nameOrFile)).catch(() => null));
        }
        return this.imageCache.get(nameOrFile);
      }
      const clean = lowerPath(nameOrFile).replace(IMAGE_EXT_RE, '');
      const key = `${engine}:${clean}`;
      if (this.imageCache.has(key)) return this.imageCache.get(key);
      const candidates = [
        `images/${clean}.png`,
        `images/${clean}.webp`,
        `images/${clean}.jpg`,
        `${clean}.png`,
        `${clean}.webp`,
        `${clean}.jpg`,
      ];
      const pending = (async () => {
        const f = this.findAnySuffix(candidates) || await this.findBaseFile(candidates, engine);
        if (!f) return null;
        const image = await this.loadImage(f, engine);
        if (image) this.resolvedImageCache.set(key, image);
        return image;
      })().catch(() => null);
      this.imageCache.set(key, pending);
      return pending;
    }

    async findBaseFile(candidates, engine = 'psych') {
      for (const candidate of candidates) {
        const file = await getBaseFile(candidate, engine);
        if (file) return file;
      }
      return null;
    }

    async loadAnimatedSprite(name, engine = 'psych') {
      const clean = lowerPath(name).replace(/\.(png|xml|webp|jpg)$/i, '');
      const key = `${engine}:${clean}`;
      if (this.animCache.has(key)) return this.animCache.get(key);
      const pngNames = [`images/${clean}.png`, `images/${clean}.webp`, `${clean}.png`];
      const xmlNames = [`images/${clean}.xml`, `${clean}.xml`];
      const pending = (async () => {
        const [png, xml] = await Promise.all([
          this.findAnySuffix(pngNames) || this.findBaseFile(pngNames, engine),
          this.findAnySuffix(xmlNames) || this.findBaseFile(xmlNames, engine),
        ]);
        if (!png || !xml) return null;
        const [xmlText, img] = await Promise.all([
          this.readText(xml),
          this.loadImage(png, engine),
        ]);
        if (!xmlText || !img) return null;
        return { img, xmlText };
      })().catch(() => null);
      this.animCache.set(key, pending);
      return pending;
    }

    async loadSound(name) {
      const clean = lowerPath(name).replace(AUDIO_EXT_RE, '');
      if (!clean) return null;
      if (this.soundCache.has(clean)) return this.soundCache.get(clean);
      if (!window.FangAudio.ctx) window.FangAudio.ensureContext();
      const f = this.findAnySuffix([
        `music/${clean}.ogg`, `music/${clean}.mp3`, `music/${clean}.wav`,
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

    async loadNoteAtlas(name, engine = 'psych') {
      const clean = lowerPath(name).replace(/\.(png|xml|webp|jpg)$/i, '');
      if (!clean) return null;
      const key = `${engine}:${clean}`;
      if (this.noteAtlasCache.has(key)) return this.noteAtlasCache.get(key);
      const res = await this.loadAnimatedSprite(clean, engine);
      if (!res || !window.FangFnf?.parseNoteAtlas) {
        this.noteAtlasCache.set(key, null);
        return null;
      }
      try {
        const atlas = window.FangFnf.parseNoteAtlas(res.xmlText, res.img);
        this.noteAtlasCache.set(key, atlas);
        return atlas;
      } catch (_) {
        this.noteAtlasCache.set(key, null);
        return null;
      }
    }

    dispose() {
      this.textCache.clear();
      this.imageCache.clear();
      this.animCache.clear();
      this.noteAtlasCache.clear();
      this.soundCache.clear();
    }
  }

  // ---- Metadata Helpers ----
  function detectModName(vfs, packJson) {
    if (packJson && packJson.name) return String(packJson.name).toUpperCase();
    const first = vfs.entries[0]?.rel || '';
    if (first.includes('/')) {
      const parts = first.split('/');
      for (const p of parts) {
        if (!MOD_MARKERS.has(p.toLowerCase()) && p.toLowerCase() !== 'mods') {
          return p.replace(/[_-]+/g, ' ').toUpperCase();
        }
      }
    }
    return 'FNF MOD PACK';
  }

  function detectModKey(vfs, modName) {
    const first = vfs.entries[0]?.rel || '';
    const nested = first.match(/(?:^|\/)mods\/([^/]+)\//i);
    if (nested) return slug(nested[1]);
    const parts = first.split('/');
    if (parts.length >= 2 && parts[0].toLowerCase() === 'mods') return slug(parts[1]);
    if (parts.length >= 2 && !MOD_MARKERS.has(parts[0].toLowerCase())) return slug(parts[0]);
    return slug(modName);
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
  async function scanModFolder(rawFiles, onProgress = null, sharedFiles = []) {
    const vfs = new ModVFS(rawFiles, sharedFiles);
    const warnings = [];

    // 1. Read pack.json & pack.png if present
    const packFile = vfs.findSuffix('pack.json');
    const packJson = packFile ? await vfs.readJson(packFile) : null;
    let modName = detectModName(vfs, packJson);
    const modKey = detectModKey(vfs, modName);
    let modColor = rgbToCss(packJson?.color, '#ffde3b');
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
    const weekListFile = vfs.findSuffix('weeks/weekList.txt');
    const weekList = weekListFile
      ? String(await vfs.readText(weekListFile)).split(/\r?\n/).map(s => compactKey(s.trim())).filter(Boolean)
      : [];
    const weekInfo = await Promise.all(weekEntries.map(async e => ({
      entry: e, data: await vfs.readJson(e.file), key: compactKey(stripExt(e.name)),
    })));
    const byWeek = new Map(weekInfo.map(w => [w.key, w]));
    const orderedWeeks = [];
    const visiting = new Set();
    const visited = new Set();
    function visitWeek(w) {
      if (!w || visited.has(w.key) || visiting.has(w.key)) return;
      visiting.add(w.key);
      visitWeek(byWeek.get(compactKey(w.data?.weekBefore)));
      visiting.delete(w.key);
      visited.add(w.key);
      orderedWeeks.push(w);
    }
    const rank = key => { const i = weekList.indexOf(key); return i < 0 ? Infinity : i; };
    weekInfo.sort((a, b) => rank(a.key) - rank(b.key) ||
      a.key.localeCompare(b.key, undefined, { numeric: true }));
    weekInfo.forEach(visitWeek);
    const weekSongOrder = [];
    const weekSongColor = new Map();
    for (const { data: wj } of orderedWeeks) {
      if (!wj || !Array.isArray(wj.songs)) continue;
      for (const entry of wj.songs) {
        if (!Array.isArray(entry) || !entry[0]) continue;
        const key = compactKey(entry[0]);
        if (!weekSongOrder.includes(key)) weekSongOrder.push(key);
        if (Array.isArray(entry[2])) weekSongColor.set(key, rgbToCss(entry[2], modColor));
      }
    }
    // Codename Engine uses data/weeks/weeks.txt and week XML files.
    const cnWeekList = vfs.findSuffix('data/weeks/weeks.txt');
    const cnWeekOrder = cnWeekList
      ? String(await vfs.readText(cnWeekList)).split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#')).map(compactKey)
      : [];
    const cnWeekFiles = [...vfs.entries, ...vfs.sharedEntries]
      .filter(e => /(?:^|\/)data\/weeks\/weeks\/[^/]+\.xml$/i.test(e.path));
    const seenCnWeeks = new Set();
    cnWeekFiles.sort((a, b) => {
      const ak = compactKey(stripExt(a.name)), bk = compactKey(stripExt(b.name));
      const ai = cnWeekOrder.indexOf(ak), bi = cnWeekOrder.indexOf(bk);
      return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi) || ak.localeCompare(bk, undefined, { numeric: true });
    });
    for (const e of cnWeekFiles) {
      const key = compactKey(stripExt(e.name));
      if (seenCnWeeks.has(key)) continue;
      seenCnWeeks.add(key);
      const doc = new DOMParser().parseFromString(await vfs.readText(e.file), 'application/xml');
      for (const song of doc.querySelectorAll('week song')) {
        const songKey = compactKey(song.getAttribute('name') || song.textContent);
        if (songKey && !weekSongOrder.includes(songKey)) weekSongOrder.push(songKey);
      }
    }

    // 3. Index characters/*.json (Psych) + data/characters/*.xml (Codename) & stages/*.json (Psych) + data/stages/*.xml (Codename)
    const charJsonMap = new Map();
    const localCharJsonMap = new Map();
    const sharedMatches = (re) => vfs.sharedEntries.filter((entry) => re.test(entry.path));
    sharedMatches(/(^|\/)characters\/[^/]+\.json$/i).forEach((e) => {
      charJsonMap.set(stripExt(e.name), e.file);
    });
    vfs.match(/(^|\/)characters\/[^/]+\.json$/i).forEach((e) => {
      charJsonMap.set(stripExt(e.name).toLowerCase(), e.file);
      charJsonMap.set(slug(stripExt(e.name)), e.file);
      localCharJsonMap.set(stripExt(e.name).toLowerCase(), e.file);
      localCharJsonMap.set(slug(stripExt(e.name)), e.file);
    });

    const charXmlMap = new Map();
    const localCharXmlMap = new Map();
    sharedMatches(/(^|\/)data\/characters\/[^/]+\.xml$/i).forEach((e) => {
      charXmlMap.set(stripExt(e.name), e.file);
    });
    vfs.match(/(^|\/)data\/characters\/[^/]+\.xml$/i).forEach((e) => {
      const k = stripExt(e.name).toLowerCase();
      localCharXmlMap.set(k, e.file);
      localCharXmlMap.set(slug(k), e.file);
      // Prefer mod's own character XML over assets/ base character XML
      if (!charXmlMap.has(k) || !e.path.includes('/assets/')) {
        charXmlMap.set(k, e.file);
        charXmlMap.set(slug(k), e.file);
      }
    });

    const stageJsonMap = new Map();
    sharedMatches(/(^|\/)stages\/[^/]+\.json$/i).forEach((e) => {
      stageJsonMap.set(stripExt(e.name), e.file);
    });
    vfs.match(/(^|\/)stages\/[^/]+\.json$/i).forEach((e) => {
      stageJsonMap.set(stripExt(e.name).toLowerCase(), e.file);
      stageJsonMap.set(slug(stripExt(e.name)), e.file);
    });

    const stageXmlMap = new Map();
    sharedMatches(/(^|\/)data\/stages\/[^/]+\.xml$/i).forEach((e) => {
      stageXmlMap.set(stripExt(e.name), e.file);
    });
    vfs.match(/(^|\/)data\/stages\/[^/]+\.xml$/i).forEach((e) => {
      const k = stripExt(e.name).toLowerCase();
      if (!stageXmlMap.has(k) || !e.path.includes('/assets/')) {
        stageXmlMap.set(k, e.file);
        stageXmlMap.set(slug(k), e.file);
      }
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
    function instantiateCharacter(cached) {
      if (!cached) return null;
      const sprite = window.FangFnf.createSpriteController(cached.atlas);
      sprite.healthIconImg = cached.healthIconImg;
      return sprite;
    }

    async function resolveCharacter(charName, engine = 'psych') {
      if (!charName) return null;
      const key = String(charName).toLowerCase();
      const cacheKey = engine === 'codename' ? 'cn:' + key : key;
      if (characterCache.has(cacheKey)) return instantiateCharacter(characterCache.get(cacheKey));

      const base = await getBaseManifest();
      const baseJson = base?.characters?.[key] || base?.characters?.[slug(key)];
      const localXml = localCharXmlMap.get(key) || localCharXmlMap.get(slug(key));
      const localJson = localCharJsonMap.get(key) || localCharJsonMap.get(slug(key));
      const cnBaseXml = engine === 'codename' ? await getBaseFile(`data/characters/${key}.xml`, engine) : null;
      const preferXml = engine === 'codename' && Boolean(localXml || (!localJson && cnBaseXml));
      const jsonFile = preferXml ? null : localJson || (!localXml && !cnBaseXml &&
        (charJsonMap.get(key) || charJsonMap.get(slug(key)) || (baseJson ? await getBaseFile(baseJson) : null)));
      let charDef = jsonFile ? await vfs.readJson(jsonFile) : null;

      // Codename Engine fallback: data/characters/<name>.xml
      if (!charDef && window.FangFnf?.parseCodenameCharacterXml) {
        const cXmlFile = localXml || charXmlMap.get(key) || charXmlMap.get(slug(key)) || cnBaseXml;
        if (cXmlFile) {
          const cXmlTxt = await vfs.readText(cXmlFile);
          if (cXmlTxt) charDef = window.FangFnf.parseCodenameCharacterXml(cXmlTxt, charName);
        }
      }

      let pngFile = null;
      let xmlFile = null;

      if (charDef && charDef.image) {
        const imgPath = lowerPath(charDef.image);
        const localAnimate = vfs.entries.some(e => e.path.endsWith(`/images/${imgPath}/animation.json`) ||
          e.path === `images/${imgPath}/animation.json`);
        const pngNames = [`images/${imgPath}.png`, `images/${imgPath}.webp`];
        const xmlNames = [`images/${imgPath}.xml`];
        pngFile = localAnimate ? null : vfs.findAnySuffix(pngNames) || await vfs.findBaseFile(pngNames, engine);
        xmlFile = localAnimate ? null : vfs.findAnySuffix(xmlNames) || await vfs.findBaseFile(xmlNames, engine);
        // A bare characters/<name>.xml can also be a Codename character definition.
        // Only accept it as an atlas when it actually contains texture frames.
        if (!xmlFile && !localAnimate) {
          const candidate = vfs.findSuffix(`${imgPath}.xml`);
          if (candidate && /<SubTexture\b/i.test(await vfs.readText(candidate) || '')) xmlFile = candidate;
        }
        if (!pngFile && !localAnimate) pngFile = vfs.findSuffix(`${imgPath}.png`);
      }

      // Fuzzy fallback inside images/characters/
      if ((!pngFile || !xmlFile) && !charDef) {
        const ck = compactKey(key);
        const xmlEntry = vfs.entries.find(
          (e) => e.path.endsWith('.xml') && e.path.includes('character') && compactKey(stripExt(e.name)) === ck
        );
        if (xmlEntry) {
          xmlFile = xmlEntry.file;
          pngFile = vfs.findSuffix(xmlEntry.path.replace(/\.xml$/i, '.png'));
        }
      }

      if (!pngFile || !xmlFile) {
        // Automatic FlxAnimate (Adobe Animate) folder fallback:
        // images/characters/<name>/Animation.json + spritemap1.json + spritemap1.png
        if (window.FangFlxAnimate) {
          const baseFolder = charDef?.image ? `images/${lowerPath(charDef.image)}` : `images/characters/${key}`;
          const animNames = [`${baseFolder}/animation.json`, `images/characters/${key}/animation.json`];
          const mapNames = [`${baseFolder}/spritemap1.json`, `${baseFolder}/spritemap.json`, `images/characters/${key}/spritemap1.json`];
          const imageNames = [`${baseFolder}/spritemap1.png`, `${baseFolder}/spritemap.png`, `images/characters/${key}/spritemap1.png`];
          const animJsonFile = vfs.findAnySuffix(animNames) || await vfs.findBaseFile(animNames, engine);
          const mapJsonFile = vfs.findAnySuffix(mapNames) || await vfs.findBaseFile(mapNames, engine);
          const mapPngFile = vfs.findAnySuffix(imageNames) || await vfs.findBaseFile(imageNames, engine);
          if (animJsonFile && mapJsonFile && mapPngFile) {
            try {
              const [animJson, mapJson, mapImg] = await Promise.all([
                vfs.readJson(animJsonFile),
                vfs.readJson(mapJsonFile),
                vfs.loadImage(mapPngFile),
              ]);
              const flxAtlas = window.FangFlxAnimate.parseFlxAnimateAtlas(animJson, mapJson, mapImg, charDef);
              if (flxAtlas) {
                const ctrl = window.FangFnf.createSpriteController(flxAtlas);
                characterCache.set(cacheKey, ctrl);
                return instantiateCharacter(ctrl);
              }
            } catch (_) {}
          }
        }
        warnings.push(`Character sprite missing: ${charName}`);
        characterCache.set(cacheKey, null);
        return null;
      }

      try {
        const [xmlText, img] = await Promise.all([vfs.readText(xmlFile), vfs.loadImage(pngFile)]);
        const atlas = window.FangFnf.parseSparrowAtlas(xmlText, img, { charDef, name: charName });
        const ctrl = window.FangFnf.createSpriteController(atlas);

        // Attach 2-frame health icon if available
        const iconName = (charDef?.healthicon || charName).toLowerCase();
        const iconNames = [
          `images/icons/icon-${iconName}.png`,
          `icons/icon-${iconName}.png`,
          `images/icons/${iconName}.png`,
          `icon-${iconName}.png`,
        ];
        const iconFile = vfs.findAnySuffix(iconNames) || await vfs.findBaseFile(iconNames);
        if (iconFile) ctrl.healthIconImg = await vfs.loadImage(iconFile);

        characterCache.set(cacheKey, ctrl);
        return instantiateCharacter(ctrl);
      } catch (err) {
        warnings.push(`Character parse error (${charName}): ${err.message}`);
        characterCache.set(cacheKey, null);
        return null;
      }
    }

    async function resolveStage(stageName) {
      const key = String(stageName || 'stage').toLowerCase();
      const stageFile = stageJsonMap.get(key) || stageJsonMap.get(slug(key));
      const def = stageFile ? await vfs.readJson(stageFile) : null;

      const positionPair = (value, fallback) => Array.isArray(value)
        ? fallback.map((n, i) => value[i] != null && Number.isFinite(Number(value[i])) ? Number(value[i]) : n)
        : fallback.slice();
      const stageData = {
        name: key,
        defaultZoom: Number(def?.defaultZoom) || 0.9,
        isPixelStage: Boolean(def?.isPixelStage),
        boyfriend: positionPair(def?.boyfriend, [770, 100]),
        girlfriend: positionPair(def?.girlfriend, [400, 130]),
        opponent: positionPair(def?.opponent, [100, 100]),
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

      const songId = `mod-${modKey}-${slug(folderName)}`;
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
        modSongKey: songKey,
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
          const videoFiles = vfs.match(/\.(mp4|webm|ogv)$/i);
          const songVideoKey = compactKey(folderName);
          const songVideos = videoFiles.filter((entry) => {
            const stem = compactKey(stripExt(entry.name));
            return songVideoKey && (stem === songVideoKey || stem === `${songVideoKey}intro` ||
              stem === `${songVideoKey}end` || stem === `${songVideoKey}outro`);
          });
          songObj.introVideo = songVideos.find((entry) => !/(end|outro)\.[^.]+$/i.test(entry.name))?.file || null;
          songObj.endVideo = songVideos.find((entry) => /(end|outro)\.[^.]+$/i.test(entry.name))?.file || null;

          // Merge external events.json
          if (bucket.eventsFile) {
            const evJson = await vfs.readJson(bucket.eventsFile);
            if (evJson) {
              const eventKey = e => JSON.stringify([e.time, e.name.toLowerCase(), e.value1, e.value2]);
              const inlineKeys = new Set(parsed.events.map(eventKey));
              parsed.events.push(...parseEventsList(evJson).filter(e => !inlineKeys.has(eventKey(e))));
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
          const usedEvents = new Set(parsed.events.map(e => e.name.toLowerCase()));
          const usedNoteTypes = new Set(parsed.notes.map(n => String(n.fnfNoteType || '').toLowerCase()).filter(Boolean));
          for (const script of [...luaScripts, ...sharedLuas, ...await Promise.all(songLuaEntries.map(async e => ({ code: await vfs.readText(e.file) })))]) {
            for (const match of String(script.code || '').matchAll(/triggerEvent\s*\(\s*['"]([^'"]+)['"]/gi)) {
              usedEvents.add(match[1].toLowerCase());
            }
          }
          // Psych loads custom event and note-type scripts for the types used by the chart.
          for (const script of sharedLuas) {
            const name = stripExt(script.name).toLowerCase();
            if (usedEvents.has(name) || usedNoteTypes.has(name)) luaScripts.push(script);
          }
          for (const se of songLuaEntries) {
            luaScripts.push({ name: se.file.name, code: await vfs.readText(se.file) });
          }

          // Preload ALL mid-song characters referenced by addCharacterToList(...) or Change Character events
          const extraCharNames = new Set();
          for (const ev of parsed.events || []) {
            if (String(ev.name || '').toLowerCase() === 'change character' && ev.value2) {
              extraCharNames.add(String(ev.value2).trim());
            }
          }
          for (const sc of luaScripts) {
            const code = sc.code || '';
            // Match addCharacterToList('name', ...)
            for (const m of code.matchAll(/addCharacterToList\s*\(\s*['"]([^'"]+)['"]/gi)) {
              if (m[1]) extraCharNames.add(m[1].trim());
            }
            // Match triggerEvent('Change Character', ..., 'name')
            for (const m of code.matchAll(/triggerEvent\s*\(\s*['"]Change Character['"]\s*,\s*[^,]+,\s*['"]([^'"]+)['"]/gi)) {
              if (m[1]) extraCharNames.add(m[1].trim());
            }
          }
          const preloadedExtras = await Promise.all(
            Array.from(extraCharNames).map((n) => resolveCharacter(n))
          );

          // Load default custom note/arrow skin from song.arrowSkin or NOTE_assets if mod ships one
          let defaultArrowAtlas = null;
          if (parsed.arrowSkin) {
            defaultArrowAtlas = await vfs.loadNoteAtlas(parsed.arrowSkin);
          } else {
            defaultArrowAtlas = await vfs.loadNoteAtlas('NOTE_assets');
          }

          // Preload small mod sound effects
          await vfs.preloadSmallSounds();

          // Always assign true starting cast (so restarts reset Change Character swaps)
          songObj.playerSprite = playerSprite;
          songObj.oppSprite = oppSprite;
          songObj.gfSprite = showGf ? gfSprite : null;
          songObj.preloadedSprites = [playerSprite, oppSprite, showGf ? gfSprite : null, ...preloadedExtras].filter(Boolean);
          songObj.stageData = stageData;
          songObj.stageImage = stageData.image;
          songObj.defaultArrowAtlas = defaultArrowAtlas;
          songObj.getCachedCharacter = (name) => {
            if (!name) return null;
            return instantiateCharacter(characterCache.get(String(name).toLowerCase()));
          };
          songObj.resolveCharacter = resolveCharacter;
          songObj.modAssets = {
            luaScripts,
            loadImage: (name) => vfs.loadImage(name),
            getCachedImage: (name) => vfs.getCachedImage(name),
            getText: (name) => vfs.getText(name),
            loadAnimatedSprite: (name) => vfs.loadAnimatedSprite(name),
            loadNoteAtlas: (name) => vfs.loadNoteAtlas(name),
            loadSound: (name) => vfs.loadSound(name),
            playSound: async (name, vol = 1.0, tag = '', onEnded = null) => {
              const buf = await vfs.loadSound(name);
              if (!buf) return;
              if (tag) window.FangAudio.playTaggedSfx(String(tag), buf, Number(vol) ?? 1, 1.0, onEnded);
              else window.FangAudio.playSfxBuffer(buf, Number(vol) ?? 1);
            },
          };

          return parsed;
        },
        buildChart: () => ({ notes: [], events: [], sections: [], durationMs: 60000 }),
      };

      songs.push(songObj);
    }

    // 8b. Discover Codename Engine songs: songs/<song>/charts/*.json (+ meta.json + song/Inst+Voices)
    const cnChartEntries = vfs.match(/(^|\/)songs\/([^/]+)\/charts\/[^/]+\.json$/i);
    const cnBuckets = new Map();
    for (const e of cnChartEntries) {
      const m = e.path.match(/(?:^|\/)songs\/([^/]+)\/charts\/([^/]+)\.json$/i);
      if (!m) continue;
      const folderName = m[1];
      const diff = m[2].toLowerCase();
      if (!cnBuckets.has(folderName)) {
        cnBuckets.set(folderName, { folderName, charts: new Map(), metaFile: null, eventsFile: null, inst: null, voices: null });
      }
      cnBuckets.get(folderName).charts.set(diff, e.file);
    }
    for (const [folderName, bucket] of cnBuckets.entries()) {
      const esc = folderName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      bucket.metaFile = vfs.match(new RegExp(`(^|/)songs/${esc}/meta\\.json$`, 'i'))[0]?.file || null;
      bucket.eventsFile = vfs.match(new RegExp(`(^|/)songs/${esc}/events\\.json$`, 'i'))[0]?.file || null;
      const audioFiles = vfs.match(new RegExp(`(^|/)songs/${esc}/song/[^/]+\\.(ogg|mp3|wav|m4a|flac)$`, 'i'));
      for (const ae of audioFiles) {
        classifyAudioFileIntoBucket(bucket, ae.name, ae.file);
      }

      const meta = bucket.metaFile ? await vfs.readJson(bucket.metaFile) : null;
      const sampleFile = bucket.charts.get('normal') || bucket.charts.get('hard') || bucket.charts.get('easy') || Array.from(bucket.charts.values())[0];
      if (!sampleFile) continue;
      const sampleJson = await vfs.readJson(sampleFile);
      if (!sampleJson || !Array.isArray(sampleJson.strumLines)) continue;

      const songId = `cn-${modKey}-${slug(folderName)}`;
      const title = String(meta?.displayName || folderName).toUpperCase();
      const bpm = Number(meta?.bpm || sampleJson.bpm) || 120;
      const color = meta?.color || modColor;
      const oppLine = sampleJson.strumLines.find((s) => s.position === 'dad' || Number(s.type) === 0);
      const p2 = String(oppLine?.characters?.[0] || meta?.icon || 'dad');

      const cnSongObj = {
        id: songId,
        modSongKey: compactKey(folderName),
        title,
        opponentId: 'vex',
        opponentName: p2.toUpperCase(),
        opponentRole: `${modName} (Codename)`,
        genre: bucket.voices ? 'CODENAME DUAL-STEM' : bucket.inst ? 'CODENAME INST' : 'CODENAME CHART',
        bpm,
        color,
        stageTheme: 'arena',
        synthStyle: 'funk',
        isCustom: true,
        isModSong: true,
        modName,
        hasAudioMatch: Boolean(bucket.inst || bucket.voices),
        description: `${modName} (Codename Engine) • ${title} • ${Array.from(bucket.charts.keys()).join('/').toUpperCase()}`,
        ensureLoaded: async (diff = 'normal') => {
          const cFile = bucket.charts.get(diff) || bucket.charts.get('hard') || sampleFile;
          const cJson = await vfs.readJson(cFile);
          // Merge companion songs/<song>/events.json (Codename stores extra Camera Zoom / FX events here!)
          const extEvFile = vfs.findSuffix(`songs/${folderName.toLowerCase()}/events.json`);
          if (extEvFile && cJson) {
            const extEvJson = await vfs.readJson(extEvFile);
            if (Array.isArray(extEvJson?.events) && extEvJson.events.length) {
              cJson.events = [...(Array.isArray(cJson.events) ? cJson.events : []), ...extEvJson.events];
            }
          }
          const parsed = window.FangFnf.parseCodenameChart(cJson, meta, title);

          if ((bucket.inst || bucket.voices) && !window.FangAudio.hasStemsForSong(songId)) {
            window.FangAudio.ensureContext();
            const stems = {};
            const decode = async (f) => f ? await window.FangAudio.decodeAudioBlobOrFile(f, null) : null;
            [stems.inst, stems.voices] = await Promise.all([decode(bucket.inst), decode(bucket.voices)]);
            if (stems.inst || stems.voices) window.FangAudio.setSongStems(songId, stems);
          }

          const stageData = await resolveStage(parsed.stage);
          // Load FULL Codename stage XML (all background/foreground layers, z-order, scroll, scale, hx hints)
          const stgXmlFile = stageXmlMap.get(parsed.stage.toLowerCase()) || stageXmlMap.get(slug(parsed.stage)) ||
            await getBaseFile(`data/stages/${parsed.stage.toLowerCase()}.xml`, 'codename');
          if (stgXmlFile) {
            const stgTxt = await vfs.readText(stgXmlFile);
            const stgDoc = stgTxt ? new DOMParser().parseFromString(stgTxt, 'application/xml') : null;
            const stgEl = stgDoc?.querySelector('stage');
            if (stgEl) {
              stageData.isCodenameStage = true;
              stageData.hasStageJson = true;
              stageData.image = null; // do NOT draw fallback random stage PNG behind Codename layers!
              const z = Number(stgEl.getAttribute('zoom'));
              if (Number.isFinite(z) && z > 0) stageData.defaultZoom = z;
              const pz = Number(stgEl.getAttribute('playerZoom'));
              const oz = Number(stgEl.getAttribute('opponentZoom'));
              const gz = Number(stgEl.getAttribute('gfZoom'));
              stageData.playerZoom = Number.isFinite(pz) && pz > 0 ? pz : stageData.defaultZoom;
              stageData.opponentZoom = Number.isFinite(oz) && oz > 0 ? oz : stageData.defaultZoom;
              stageData.gfZoom = Number.isFinite(gz) && gz > 0 ? gz : stageData.defaultZoom;

              // Codename default stage anchors (PlayState defaults)
              stageData.boyfriend = [770, 100];
              stageData.girlfriend = [400, 130];
              stageData.opponent = [100, 100];

              // Stage scripts run after the XML layers are created. Their assignments
              // must be applied at runtime only, especially relative camera offsets.
              const hxHints = {
                charAlpha: { bf: 1, dad: 1, gf: 1 },
                charCamOffset: { bf: [0, 0], dad: [0, 0], gf: [0, 0] },
                sprites: {},
              };
              stageData.charAlphaDefaults = hxHints.charAlpha;
              stageData.charCamOffsets = hxHints.charCamOffset;

              // Parse exact z-order of every <sprite>, <girlfriend/>, <dad/>, <boyfriend/> node
              const numAttr = (el, attr) => {
                const raw = el.getAttribute(attr);
                if (raw === null || raw === '') return NaN;
                return Number(raw);
              };
              const folder = stgEl.getAttribute('folder') || '';
              const layers = [];
              const codenameNodes = [];
              let orderIdx = 1;
              stageData.charOrders = { gf: 6, dad: 9, bf: 10 };
              stageData.charScales = { gf: null, dad: null, bf: null };
              stageData.charCamOffsets ||= { bf: [0, 0], dad: [0, 0], gf: [0, 0] };

              // Stage layers may be nested in Codename's memory-mode groups.
              const stageNodes = [];
              const collectStageNodes = (parent) => {
                for (const child of Array.from(parent.children)) {
                  const tag = child.tagName.toLowerCase();
                  if (tag === 'high-memory') collectStageNodes(child);
                  else if (tag !== 'low-memory') stageNodes.push(child);
                }
              };
              collectStageNodes(stgEl);
              for (const node of stageNodes) {
                const tag = node.tagName.toLowerCase();
                codenameNodes.push({
                  tag,
                  name: node.getAttribute('name') || tag,
                  attrs: Object.fromEntries(Array.from(node.attributes || [], attr => [attr.name, attr.value])),
                });
                if (tag === 'girlfriend' || tag === 'gf') {
                  const gx = numAttr(node, 'x');
                  const gy = numAttr(node, 'y');
                  const gs = numAttr(node, 'scale');
                  const gcx = numAttr(node, 'camxoffset');
                  const gcy = numAttr(node, 'camyoffset');
                  if (Number.isFinite(gx)) stageData.girlfriend[0] = gx;
                  if (Number.isFinite(gy)) stageData.girlfriend[1] = gy;
                  if (Number.isFinite(gs) && gs > 0) stageData.charScales.gf = gs;
                  if (Number.isFinite(gcx)) stageData.charCamOffsets.gf[0] += gcx;
                  if (Number.isFinite(gcy)) stageData.charCamOffsets.gf[1] += gcy;
                  stageData.charOrders.gf = orderIdx++;
                } else if (tag === 'dad' || tag === 'opponent') {
                  const dx = numAttr(node, 'x');
                  const dy = numAttr(node, 'y');
                  const ds = numAttr(node, 'scale');
                  const dcx = numAttr(node, 'camxoffset');
                  const dcy = numAttr(node, 'camyoffset');
                  if (Number.isFinite(dx)) stageData.opponent[0] = dx;
                  if (Number.isFinite(dy)) stageData.opponent[1] = dy;
                  if (Number.isFinite(ds) && ds > 0) stageData.charScales.dad = ds;
                  if (Number.isFinite(dcx)) stageData.charCamOffsets.dad[0] += dcx;
                  if (Number.isFinite(dcy)) stageData.charCamOffsets.dad[1] += dcy;
                  stageData.charOrders.dad = orderIdx++;
                } else if (tag === 'boyfriend' || tag === 'bf') {
                  const bx = numAttr(node, 'x');
                  const by = numAttr(node, 'y');
                  const bs = numAttr(node, 'scale');
                  const bcx = numAttr(node, 'camxoffset');
                  const bcy = numAttr(node, 'camyoffset');
                  if (Number.isFinite(bx)) stageData.boyfriend[0] = bx;
                  if (Number.isFinite(by)) stageData.boyfriend[1] = by;
                  if (Number.isFinite(bs) && bs > 0) stageData.charScales.bf = bs;
                  if (Number.isFinite(bcx)) stageData.charCamOffsets.bf[0] += bcx;
                  if (Number.isFinite(bcy)) stageData.charCamOffsets.bf[1] += bcy;
                  stageData.charOrders.bf = orderIdx++;
                } else if (tag === 'solid') {
                  const pixel = document.createElement('canvas');
                  pixel.width = pixel.height = 1;
                  const pixelCtx = pixel.getContext('2d');
                  pixelCtx.fillStyle = '#ffffff';
                  pixelCtx.fillRect(0, 0, 1, 1);
                  const scroll = numAttr(node, 'scroll');
                  const sxRaw = numAttr(node, 'scrollx');
                  const syRaw = numAttr(node, 'scrolly');
                  const alpha = numAttr(node, 'alpha');
                  const zoom = numAttr(node, 'zoomfactor');
                  const color = node.getAttribute('color') || '#ffffff';
                  layers.push({
                    tag: node.getAttribute('name') || `solid_${orderIdx}`,
                    img: pixel,
                    x: numAttr(node, 'x') || 0,
                    y: numAttr(node, 'y') || 0,
                    scrollX: Number.isFinite(sxRaw) ? sxRaw : Number.isFinite(scroll) ? scroll : 1,
                    scrollY: Number.isFinite(syRaw) ? syRaw : Number.isFinite(scroll) ? scroll : 1,
                    scaleX: Math.max(0, numAttr(node, 'width') || 1),
                    scaleY: Math.max(0, numAttr(node, 'height') || 1),
                    zoomFactor: Number.isFinite(zoom) ? zoom : 1,
                    alpha: Number.isFinite(alpha) ? alpha : 1,
                    blendMode: 'source-over',
                    camera: 'game',
                    order: orderIdx++,
                    animated: false,
                    anims: null,
                    curAnim: null,
                    frameIdx: 0,
                    timer: 0,
                    visible: true,
                    color,
                    centerOrigin: false,
                  });
                } else if (tag === 'sprite' || tag === 'sparrow') {
                  const sprName = node.getAttribute('name') || `spr_${orderIdx}`;
                  const sprFile = node.getAttribute('sprite') || sprName;
                  // Auto-detect companion Sparrow XML atlas so animated stage sprites NEVER dump raw sheets
                  const animAsset = await vfs.loadAnimatedSprite(`${folder}${sprFile}`, 'codename');
                  const img = animAsset ? animAsset.img : await vfs.loadImage(`${folder}${sprFile}`, 'codename');
                  if (!img) { orderIdx++; continue; }

                  let animated = false;
                  let anims = null;
                  let curAnim = null;
                  if (animAsset && animAsset.xmlText) {
                    const axDoc = new DOMParser().parseFromString(animAsset.xmlText, 'application/xml');
                    const subTex = Array.from(axDoc.querySelectorAll('SubTexture')).map((st) => ({
                      name: st.getAttribute('name') || '',
                      x: Number(st.getAttribute('x')) || 0,
                      y: Number(st.getAttribute('y')) || 0,
                      w: Number(st.getAttribute('width')) || 0,
                      h: Number(st.getAttribute('height')) || 0,
                      frameX: Number(st.getAttribute('frameX')) || 0,
                      frameY: Number(st.getAttribute('frameY')) || 0,
                      rotated: st.getAttribute('rotated') === 'true',
                    }));
                    if (subTex.length > 0) {
                      animated = true;
                      anims = {};
                      const animNodes = Array.from(node.querySelectorAll('anim'));
                      if (animNodes.length > 0) {
                        for (const an of animNodes) {
                          const aName = an.getAttribute('name') || 'idle';
                          const aPrefix = (an.getAttribute('anim') || '').toLowerCase();
                          const matched = aPrefix
                            ? subTex.filter((f) => f.name.toLowerCase().startsWith(aPrefix))
                            : subTex;
                          const ordered = matched.sort((a, b) => a.name.localeCompare(b.name));
                          const indices = window.FangFnf.parseFrameIndices(an.getAttribute('indices'));
                          const selected = indices.map((idx) => ordered[idx]).filter(Boolean);
                          const frames = selected.length ? selected : ordered.length ? ordered : [subTex[0]];
                          anims[aName] = {
                            frames,
                            fps: Number(an.getAttribute('fps')) || 24,
                            loop: an.getAttribute('loop') !== 'false',
                          };
                          if (!curAnim) curAnim = aName;
                        }
                      } else {
                        // Group automatically by prefix (strip trailing digits) or play full sheet
                        const firstPrefix = subTex[0].name.replace(/\d+$/, '');
                        const matched = firstPrefix ? subTex.filter((f) => f.name.startsWith(firstPrefix)) : subTex;
                        anims.default = {
                          frames: matched.length ? matched : subTex,
                          fps: 24,
                          loop: true,
                        };
                        curAnim = 'default';
                      }
                    }
                  }

                  const scroll = numAttr(node, 'scroll');
                  const sxRaw = numAttr(node, 'scrollx');
                  const syRaw = numAttr(node, 'scrolly');
                  const sx = Number.isFinite(sxRaw) ? sxRaw : (Number.isFinite(scroll) ? scroll : 1);
                  const sy = Number.isFinite(syRaw) ? syRaw : (Number.isFinite(scroll) ? scroll : 1);
                  const sc = numAttr(node, 'scale');
                  const scXRaw = numAttr(node, 'scalex');
                  const scYRaw = numAttr(node, 'scaley');
                  const scX = Number.isFinite(scXRaw) ? scXRaw : (Number.isFinite(sc) ? sc : 1);
                  const scY = Number.isFinite(scYRaw) ? scYRaw : (Number.isFinite(sc) ? sc : 1);
                  const alphaAttr = numAttr(node, 'alpha');
                  const zfAttr = numAttr(node, 'zoomfactor');
                  const skXAttr = numAttr(node, 'skewx');
                  const skYAttr = numAttr(node, 'skewy');
                  const hint = hxHints.sprites[sprName] || {};
                  layers.push({
                    tag: sprName,
                    img,
                    x: numAttr(node, 'x') || 0,
                    y: numAttr(node, 'y') || 0,
                    scrollX: sx,
                    scrollY: sy,
                    scaleX: scX,
                    scaleY: scY,
                    skewX: Number.isFinite(skXAttr) ? skXAttr : 0,
                    skewY: Number.isFinite(skYAttr) ? skYAttr : 0,
                    zoomFactor: Number.isFinite(zfAttr) ? zfAttr : 1.0,
                    alpha: hint.alpha !== undefined ? hint.alpha : (Number.isFinite(alphaAttr) ? alphaAttr : 1),
                    blendMode: hint.blendMode || 'source-over',
                    // IMPORTANT: in Codename Engine, scroll="0" is still on camGame (fixed sky/bg)!
                    // Only sprites explicitly assigned `.camera = camHUD` in .hx belong on the HUD camera.
                    camera: hint.camera || 'game',
                    order: orderIdx++,
                    animated,
                    anims,
                    curAnim,
                    beatAnimated: (node.getAttribute('type') || '').toLowerCase() === 'onbeat',
                    beatInterval: Math.max(1, Number(node.getAttribute('beatInterval')) || 1),
                    beatAlternate: false,
                    frameIdx: 0,
                    timer: 0,
                    visible: true,
                    color: null,
                    // In Codename Engine, stage XML <sprite scale="..."> does not call updateHitbox()
                    // unless updateHitbox="true" is explicitly set, so scaling pivots around center.
                    centerOrigin: node.getAttribute('updateHitbox') !== 'true' && node.getAttribute('updatehitbox') !== 'true',
                  });
                }
              }
              stageData.codenameLayers = layers;
              stageData.codenameNodes = codenameNodes;
            }
          }

          const showGf = parsed.gfVersion && parsed.gfVersion.toLowerCase() !== 'none';
          const [playerSprite, oppSprite, gfSprite] = await Promise.all([
            resolveCharacter(parsed.player1, 'codename'),
            resolveCharacter(parsed.player2, 'codename'),
            showGf ? resolveCharacter(parsed.gfVersion, 'codename') : Promise.resolve(null),
          ]);

          // Load secondary strumLine characters (e.g., guitarjelly in soaked up)
          const extraSprites = [];
          if (Array.isArray(parsed.extraCharacters) && parsed.extraCharacters.length) {
            for (const ec of parsed.extraCharacters) {
              const spr = await resolveCharacter(ec.name, 'codename');
              if (!spr) continue;
              const pos = spr.atlas?.position || [0, 0];
              const anchor = ec.side === 'player' ? stageData.boyfriend : ec.side === 'gf' ? stageData.girlfriend : stageData.opponent;
              const baseOrder = ec.side === 'player' ? (stageData.charOrders?.bf ?? 10) : ec.side === 'gf' ? (stageData.charOrders?.gf ?? 6) : (stageData.charOrders?.dad ?? 9);
              extraSprites.push({
                name: ec.name,
                side: ec.side,
                lineIndex: ec.lineIndex,
                sprite: spr,
                x: (anchor?.[0] ?? 100) + pos[0],
                y: (anchor?.[1] ?? 100) + pos[1],
                alpha: 1,
                order: Math.max(1, baseOrder - 0.5),
                poseTimer: 0,
              });
            }
          }

          // Collect companion Codename Engine .hx scripts (stage + song + custom events)
          const hxScripts = [];
          const hxEndScripts = [];
          const stageHxPath = `data/stages/${parsed.stage.toLowerCase()}.hx`;
          const stageHxFile = vfs.findSuffix(stageHxPath) || [...vfs.byExactPath.entries()]
            .find(([path]) => path.toLowerCase().endsWith('/' + stageHxPath.toLowerCase()))?.[1];
          if (stageHxFile) {
            const code = await vfs.readText(stageHxFile);
            if (code) hxScripts.push({ name: stageHxPath, code });
          }
          const noteTypes = new Set((parsed.notes || []).map((note) => note.fnfNoteType).filter(Boolean));
          const usedEventScripts = new Set((parsed.events || [])
            .map((event) => event.codenameEvent?.name)
            .filter(Boolean)
            .map((name) => slug(name)));
          const usedCharacterScripts = new Set([
            parsed.player1, parsed.player2, parsed.gfVersion,
            ...(parsed.extraCharacters || []).map((character) => character.name),
          ].filter(Boolean).map((name) => slug(name)));
          for (const type of noteTypes) {
            const file = vfs.findSuffix(`data/notes/${String(type).toLowerCase()}.hx`);
            if (!file) continue;
            const code = await vfs.readText(file);
            if (code) hxScripts.push({ name: `note:${type}`, code });
          }
          for (const [k, f] of vfs.byExactPath.entries()) {
            if (!k.endsWith('.hx')) continue;
            if (k.includes('debug_tools')) continue;
            if (/(?:cutscene-end|end-cutscene)\.hx$/i.test(k)) {
              const songDir = /(?:^|\/)songs\/([^/]+)\/(?:cutscene-end|end-cutscene)\.hx$/i.exec(k)?.[1];
              if (songDir && slug(songDir) === slug(parsed.title)) {
                const code = await vfs.readText(f);
                if (code) hxEndScripts.push({ name: k, code });
              }
              continue;
            }
            const eventScript = /(?:^|\/)data\/events\/([^/]+)\.hx$/.exec(k);
            const isEventScript = Boolean(eventScript && usedEventScripts.has(slug(eventScript[1])));
            const isGlobalScript = /(?:^|\/)data\/scripts\/[^/]+\.hx$/.test(k);
            const characterScript = /(?:^|\/)data\/characters\/([^/]+)\.hx$/.exec(k);
            const isCharacterScript = Boolean(characterScript && usedCharacterScripts.has(slug(characterScript[1])));
            const isGlobalHookScript = /(?:^|\/)data\/global\.hx$/.test(k);
            const isSongScript = k.includes(`songs/${folderName.toLowerCase()}/`) ||
              /(?:^|\/)songs\/[^/]+\.hx$/i.test(k);
            if (isEventScript || isGlobalScript || isCharacterScript || isGlobalHookScript || isSongScript) {
              const code = await vfs.readText(f);
              if (code) hxScripts.push({ name: k, code });
            }
          }

          const pauseScriptRefs = [...new Set(hxScripts.flatMap(script =>
            Array.from(script.code.matchAll(/PauseSubState\.script\s*=\s*['"]([^'"]+)['"]/gi), match => lowerPath(match[1]).replace(/\.hx$/i, ''))))];
          const pauseScripts = [];
          const activeHxScripts = [];
          for (const script of [...hxScripts, ...pauseScripts]) {
            const scriptPath = lowerPath(script.name).replace(/\.hx$/i, '');
            const isPauseScript = pauseScriptRefs.some(ref => scriptPath === ref || scriptPath.endsWith('/' + ref));
            (isPauseScript ? pauseScripts : activeHxScripts).push(script);
          }
          hxScripts.splice(0, hxScripts.length, ...activeHxScripts);

          // HScript commonly calls loadGraphic() and immediately reads graphic.width.
          // Browser File decoding is asynchronous, so warm literal image references
          // during mod scanning and let the runtime expose those cached images at once.
          const hscriptImages = new Set();
          for (const script of hxScripts) {
            for (const match of script.code.matchAll(/(?:Paths\.(?:image|getBitmapData)\s*\(|(?:loadGraphic|fromFile)\s*\()\s*['"]([^'"]+)['"]/g)) {
              if (match[1]) hscriptImages.add(match[1]);
            }
          }
          if (hscriptImages.size) await Promise.all(Array.from(hscriptImages, name => vfs.loadImage(name, 'codename')));

          // Collect mod-bundled GLSL .frag shaders and MP4/WebM cutscenes
          const fragShaders = {};
          let introVideo = null;
          let endVideo = null;
          const songKeyLow = folderName.toLowerCase();
          for (const [k, f] of vfs.byExactPath.entries()) {
            if (k.endsWith('.frag')) {
              const sName = k.split('/').pop().replace(/\.frag$/i, '');
              const src = await vfs.readText(f);
              if (src) fragShaders[sName] = src;
            } else if ((k.endsWith('.mp4') || k.endsWith('.webm')) && k.includes(songKeyLow)) {
              if (k.includes('end') || k.includes('outro')) endVideo = f;
              else if (!introVideo) introVideo = f;
            }
          }

          cnSongObj.playerSprite = playerSprite;
          cnSongObj.oppSprite = oppSprite;
          cnSongObj.gfSprite = showGf ? gfSprite : null;
          cnSongObj.playerCharacterName = parsed.player1;
          cnSongObj.opponentCharacterName = parsed.player2;
          cnSongObj.gfCharacterName = parsed.gfVersion;
          cnSongObj.extraSprites = extraSprites;
          cnSongObj.stageData = stageData;
          cnSongObj.stageImage = stageData.image;
          cnSongObj.hxScripts = hxScripts;
          cnSongObj.hxEndScripts = hxEndScripts;
          cnSongObj.pauseScripts = pauseScripts;
          cnSongObj.fragShaders = fragShaders;
          cnSongObj.modAssets = {
            loadImage: (name) => vfs.loadImage(name, 'codename'),
            getCachedImage: (name) => vfs.getCachedImage(name, 'codename'),
            getText: (name) => vfs.getText(name, 'codename'),
            loadSound: (name) => vfs.loadSound(name),
            loadAnimatedSprite: (name) => vfs.loadAnimatedSprite(name, 'codename'),
            loadNoteAtlas: (name) => vfs.loadNoteAtlas(name, 'codename'),
            playSound: async (name, vol = 1) => {
              const buffer = await vfs.loadSound(name);
              if (buffer) window.FangAudio.playSfxBuffer(buffer, vol);
            },
          };
          cnSongObj.introVideo = introVideo;
          cnSongObj.endVideo = endVideo;
          cnSongObj.defaultArrowAtlas = await vfs.loadNoteAtlas('NOTE_assets', 'codename');
          cnSongObj.preloadedSprites = [playerSprite, oppSprite, showGf ? gfSprite : null, ...extraSprites.map((e) => e.sprite)].filter(Boolean);
          cnSongObj.getCachedCharacter = (name) => instantiateCharacter(characterCache.get('cn:' + String(name || '').toLowerCase()));
          cnSongObj.resolveCharacter = (name) => resolveCharacter(name, 'codename');
          return parsed;
        },
        buildChart: () => ({ notes: [], events: [], sections: [], durationMs: 60000 }),
      };

      songs.push(cnSongObj);
    }

    // Sort songs by official weeks/*.json order when available
    if (weekSongOrder.length > 0) {
      songs.sort((a, b) => {
        const orderIndex = song => {
          const titleIndex = weekSongOrder.indexOf(compactKey(song.title));
          return titleIndex >= 0 ? titleIndex : weekSongOrder.indexOf(song.modSongKey);
        };
        const ia = orderIndex(a);
        const ib = orderIndex(b);
        if (ia === -1 && ib === -1) return a.title.localeCompare(b.title);
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      });
    }

    // Auto-discover custom main menu, result screen, countdown, and HUD sprites for ANY mod
    const createdObjUrls = [];
    const makeAssetUrl = (file) => {
      if (!file) return null;
      const u = URL.createObjectURL(file);
      createdObjUrls.push(u);
      return u;
    };

    const customAssets = {
      logoUrl: null,
      menuBgUrl: null,
      menuMusicFile: null,
      results: {},
      countdown: {},
      healthBar: { frameUrl: null, fillUrl: null },
      eventScriptCount: 0,
    };

    // Read Codename data/config/modpack.ini if pack.json wasn't present
    let modpackIniDesc = '';
    const modpackIniFile = vfs.findSuffix('data/config/modpack.ini');
    if (modpackIniFile) {
      const iniTxt = (await vfs.readText(modpackIniFile)) || '';
      const nm = iniTxt.match(/^\s*name\s*=\s*"?([^"\r\n]+)"?/mi);
      const ds = iniTxt.match(/^\s*description\s*=\s*"?([^"\r\n]+)"?/mi);
      const col = iniTxt.match(/^\s*color\s*=\s*"?(#[0-9a-f]{6})"?/mi);
      if (!packJson && nm && nm[1].trim()) modName = nm[1].trim();
      if (ds && ds[1].trim()) modpackIniDesc = ds[1].trim();
      if (col && col[1]) modColor = col[1];
    }

    for (const [k, f] of vfs.byExactPath.entries()) {
      if (k.endsWith('.hx') && k.includes('data/events/')) customAssets.eventScriptCount++;
      if (k.endsWith('.png') || k.endsWith('.webp') || k.endsWith('.jpg')) {
        if (!customAssets.logoUrl && (k.includes('titlescreen') && k.includes('logo') || /\/logo\.png$/i.test(k))) {
          customAssets.logoUrl = makeAssetUrl(f);
        } else if (!customAssets.menuBgUrl && (k.includes('menubg') || k.includes('menudesat') || k.includes('titlescreen/bg'))) {
          customAssets.menuBgUrl = makeAssetUrl(f);
        } else if (k.includes('results/') || k.includes('result/')) {
          const base = stripExt(k.split('/').pop()).toLowerCase();
          if (/perfect|excellent|good|bad|meh|shit/.test(base) && !customAssets.results[base]) {
            customAssets.results[base] = makeAssetUrl(f);
          }
        } else if (k.includes('countdown/')) {
          const base = stripExt(k.split('/').pop()).toLowerCase();
          customAssets.countdown[base] = makeAssetUrl(f);
        } else if (k.includes('healthbar/')) {
          if (k.includes('white') || k.includes('fill')) customAssets.healthBar.fillUrl = makeAssetUrl(f);
          else customAssets.healthBar.frameUrl = makeAssetUrl(f);
        }
      } else if ((k.endsWith('.ogg') || k.endsWith('.mp3')) && k.includes('/music/')) {
        if (k.includes('freakymenu') || !customAssets.menuMusicFile) customAssets.menuMusicFile = f;
      }
    }

    // Attach customAssets to every discovered song in this pack
    songs.forEach((s) => { s.modCustomAssets = customAssets; });

    return {
      id: 'modpack-' + modKey + '-' + Date.now(),
      modKey,
      modName,
      description: packJson?.description || modpackIniDesc || '',
      accentColor: modColor,
      packIconDataUrl,
      customAssets,
      songs,
      characterCount: charJsonMap.size + charXmlMap.size,
      stageCount: stageJsonMap.size + stageXmlMap.size,
      luaScriptCount: totalLuaCount + customAssets.eventScriptCount,
      audioFolderCount: audioBuckets.size,
      warnings,
      dispose: () => {
        songs.forEach((s) => {
          window.FangAudio.stemMap.delete(s.id);
          window.FangAudio.bufferMap.delete(s.id);
        });
        createdObjUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (_) {} });
        vfs.dispose();
      },
    };
  }

  async function scanModsFromFiles(rawFiles, onProgress = null) {
    const groups = splitModRoots(rawFiles);
    const allFiles = Array.from(rawFiles || []);
    const packs = [];
    for (const group of groups) {
      const firstPath = normPath(group[0]?.webkitRelativePath || group[0]?._relPath || group[0]?.name);
      const nestedRoot = findNestedModRoot(firstPath);
      const wrapperRoots = nestedRoot ? allFiles.map((file) => findNestedModRoot(file.webkitRelativePath || file._relPath || file.name))
        .filter((root, index, roots) => root && root.toLowerCase() !== nestedRoot.toLowerCase() &&
          nestedRoot.toLowerCase().startsWith(root.toLowerCase() + '/') && roots.indexOf(root) === index) : [];
      const shared = wrapperRoots.length ? allFiles.filter((file) => {
        const path = normPath(file.webkitRelativePath || file._relPath || file.name).toLowerCase();
        return wrapperRoots.some((root) => path.startsWith(`${root.toLowerCase()}/assets/`));
      }) : [];
      const pack = await scanModFolder(group, onProgress, shared);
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
