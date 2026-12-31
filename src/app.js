/* ==========================================================================
   FANG & FUNK — App Controller v2.0
   Own Song Import Studio (IndexedDB), Battle Set, Modifiers, Keybinds,
   Note Skins, Trophies/Achievements & Drag-and-Drop Audio Import.
   ========================================================================== */

(function () {
  const STORAGE_KEY_SETTINGS = 'fang_funk_settings_v2';
  const STORAGE_KEY_SCORES = 'fang_funk_scores_v1';
  const STORAGE_KEY_KEYS = 'fang_funk_keybinds_v1';
  const STORAGE_KEY_TROPHIES = 'fang_funk_trophies_v1';

  const IS_TOUCH_DEVICE = Boolean(
    window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0
  );

  const DEFAULT_SETTINGS = {
    touchControls: IS_TOUCH_DEVICE,
    downscroll: false,
    ghostTap: true,
    botplay: false,
    hitSound: false,
    showTiming: true,
    lowQuality: false,
    flashingLights: true,
    noteSkin: 'neon',
    scrollSpeed: 1.8,
    offsetMs: 0,
    volume: 0.8,
  };

  const DEFAULT_KEYBINDS = ['KeyD', 'KeyF', 'KeyJ', 'KeyK'];

  const TROPHIES = [
    { id: 'first_clear',  icon: '🎵', title: 'First Encore',   desc: 'Clear any song.' },
    { id: 'fever_pop',    icon: '🔥', title: 'Fever Surge',    desc: 'Activate FEVER ×2 mode.' },
    { id: 'combo_50',     icon: '⚡', title: 'Unstoppable',    desc: 'Reach a 50+ combo.' },
    { id: 'full_combo',   icon: '👑', title: 'Full Combo',     desc: 'Clear a song with 0 misses.' },
    { id: 's_plus',       icon: '💎', title: 'S+ Legend',      desc: 'Earn an S+ rank.' },
    { id: 'boss_slayer',  icon: '🐺', title: 'Boss Slayer',    desc: 'Defeat Sable in MIDNIGHT FANG.' },
    { id: 'dj_import',    icon: '🎧', title: 'DJ Importer',    desc: 'Import & analyze your own audio song.' },
    { id: 'speed_demon',  icon: '🚀', title: 'Speed Demon',    desc: 'Clear a song at 1.25× or 1.5× speed.' },
  ];

  // Load persisted state
  let settings = { ...DEFAULT_SETTINGS };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_SETTINGS) || 'null');
    if (saved) settings = { ...DEFAULT_SETTINGS, ...saved };
  } catch (_) {}

  let keybinds = [...DEFAULT_KEYBINDS];
  try {
    const sk = JSON.parse(localStorage.getItem(STORAGE_KEY_KEYS) || 'null');
    if (Array.isArray(sk) && sk.length === 4) keybinds = sk;
  } catch (_) {}

  let highScores = {};
  try {
    highScores = JSON.parse(localStorage.getItem(STORAGE_KEY_SCORES) || '{}') || {};
  } catch (_) {}

  let unlockedTrophies = {};
  try {
    unlockedTrophies = JSON.parse(localStorage.getItem(STORAGE_KEY_TROPHIES) || '{}') || {};
  } catch (_) {}

  let modifiers = {
    playbackRate: 1.0,
    mirror: false,
    randomizer: false,
    noFail: false,
    suddenDeath: false,
    metronome: false,
  };

  let songs = [...window.FangSongs.list];
  let loadedMods = [];
  let selectedSong = songs[0];
  let selectedDiff = 'normal';
  let lastSettingsReturn = 'title';
  let rebindingLane = null;

  // Battle Set state (play all built-in songs back-to-back)
  let battleSetQueue = [];
  let battleSetIndex = 0;

  // Pending Import Studio state
  let pendingFile = null;
  let pendingAnalysis = null;
  let pendingAudioBuffer = null;

  const screens = {
    title: document.getElementById('screenTitle'),
    select: document.getElementById('screenSelect'),
    import: document.getElementById('screenImport'),
    fnf: document.getElementById('screenFnf'),
    mods: document.getElementById('screenMods'),
    trophies: document.getElementById('screenTrophies'),
    pause: document.getElementById('screenPause'),
    results: document.getElementById('screenResults'),
    settings: document.getElementById('screenSettings'),
    editor: document.getElementById('screenEditor'),
  };
  const hudTop = document.getElementById('hudTop');
  const hudBottom = document.getElementById('hudBottom');
  const toastEl = document.getElementById('toast');
  let toastTimer = null;

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2900);
  }

  function showScreen(name) {
    Object.values(screens).forEach((el) => el.classList.add('hidden'));
    if (name && screens[name]) screens[name].classList.remove('hidden');
  }

  function setHudVisible(visible) {
    hudTop.classList.toggle('hidden', !visible);
    hudBottom.classList.toggle('hidden', !visible);
  }

  function unlockTrophy(id) {
    if (unlockedTrophies[id]) return;
    const t = TROPHIES.find((x) => x.id === id);
    if (!t) return;
    unlockedTrophies[id] = Date.now();
    try { localStorage.setItem(STORAGE_KEY_TROPHIES, JSON.stringify(unlockedTrophies)); } catch (_) {}
    showToast(`🏆 TROPHY: ${t.title}!`);
  }

  function prettyKey(code) {
    if (!code) return '?';
    return code.replace(/^Key/, '').replace(/^Digit/, '').replace('Comma', ',').replace('Period', '.');
  }

  // Instantiate game engine
  const canvas = document.getElementById('gameCanvas');
  const game = new window.FangGame(canvas, {
    onHudUpdate: updateHudDom,
    onResults: showResultsScreen,
    onFever: () => unlockTrophy('fever_pop'),
    onCharacterChange: (song) => applyHealthBarFromSong(song),
    onCodenamePauseOption: (option) => {
      const choice = String(option || '').toLowerCase();
      if (choice === 'resume') {
        game.resume();
        showScreen(null);
      } else if (choice === 'restart') {
        launchSong(selectedSong, selectedDiff);
      } else if (choice === 'exit to menu') {
        battleSetQueue = [];
        game.stopToMenu();
        setHudVisible(false);
        renderTrackSelect();
        showScreen('select');
      }
    },
  });
  game.applySettings(settings);
  game.applyModifiers(modifiers);

  // Instantiate chart editor
  const editor = new window.FangEditor({
    toast: showToast,
    getSongs: () => songs,
    onPlayTest: (song, diff, chart) => {
      battleSetQueue = [];
      showScreen(null);
      setHudVisible(true);
      configureHudBadges(song, diff);
      const hasAudio = window.FangAudio.selectSongBuffer(song.id);
      game.startSong(song, diff, chart, Boolean(song.isCustom && hasAudio));
    },
  });

  function applyHealthBarFromSong(song) {
    const oppEl = document.getElementById('iconOpp');
    const plyEl = document.getElementById('iconPlayer');
    const oppFill = document.getElementById('healthFillOpp');
    const plyFill = document.getElementById('healthFillPlayer');

    // Apply exact mod healthbar_colors if present
    if (song.oppSprite?.healthBarColor) {
      oppFill.style.background = song.oppSprite.healthBarColor;
    } else {
      oppFill.style.background = 'linear-gradient(90deg, #ff2e5f, #ff7043)';
    }
    if (song.playerSprite?.healthBarColor) {
      plyFill.style.background = song.playerSprite.healthBarColor;
    } else {
      plyFill.style.background = 'linear-gradient(90deg, #52ff4f, #00e5ff)';
    }

    // Apply real 2-frame PsychEngine health icons if loaded (via canvas dataURL so revoked blob URLs never break)
    const setIcon = (el, sprite, fallbackText) => {
      if (sprite && sprite.healthIconImg) {
        if (!sprite._iconDataUrl) {
          try {
            const img = sprite.healthIconImg;
            const c = document.createElement('canvas');
            c.width = img.width;
            c.height = img.height;
            c.getContext('2d').drawImage(img, 0, 0);
            sprite._iconDataUrl = c.toDataURL('image/png');
          } catch (_) {
            sprite._iconDataUrl = null;
          }
        }
        if (sprite._iconDataUrl) {
          el.textContent = '';
          el.style.background = `url("${sprite._iconDataUrl}") left center / 200% 100% no-repeat`;
          el.style.borderRadius = '8px';
          el.dataset.hasSpriteIcon = '1';
          return;
        }
      }
      el.textContent = fallbackText;
      el.style.background = '';
      el.style.borderRadius = '';
      el.dataset.hasSpriteIcon = '';
    };
    setIcon(oppEl, song.oppSprite, song.opponentName.slice(0, 2));
    setIcon(plyEl, song.playerSprite, 'PI');
  }

  function configureHudBadges(song, diff) {
    document.getElementById('hudTrackName').textContent = song.title;
    document.getElementById('hudDiffBadge').textContent = diff.toUpperCase();
    document.getElementById('hudBotBadge').classList.toggle('hidden', !settings.botplay);
    const rateBadge = document.getElementById('hudRateBadge');
    rateBadge.classList.toggle('hidden', modifiers.playbackRate === 1.0);
    rateBadge.textContent = `${modifiers.playbackRate}×`;
    const speedVal = document.getElementById('hudSpeedVal');
    if (speedVal) speedVal.textContent = `${modifiers.playbackRate}×`;
    const setBadge = document.getElementById('hudSetBadge');
    setBadge.classList.toggle('hidden', battleSetQueue.length === 0);
    if (battleSetQueue.length > 0) {
      setBadge.textContent = `SET ${battleSetIndex + 1}/${battleSetQueue.length}`;
    }
    applyHealthBarFromSong(song);
  }

  function updateHudDom(h) {
    document.getElementById('statScore').textContent = h.score.toLocaleString();
    document.getElementById('statMiss').textContent = String(h.misses);
    document.getElementById('statAcc').textContent = `${h.accuracy.toFixed(1)}%`;
    document.getElementById('statRank').textContent = h.rank;
    document.getElementById('statCombo').textContent = String(h.combo);

    const oppPct = Math.round((1 - h.health) * 100);
    const plyPct = 100 - oppPct;
    document.getElementById('healthFillOpp').style.width = `${oppPct}%`;
    document.getElementById('healthFillPlayer').style.width = `${plyPct}%`;
    document.getElementById('healthDivider').style.left = `${oppPct}%`;

    const iconPly = document.getElementById('iconPlayer');
    const iconOpp = document.getElementById('iconOpp');
    iconPly.style.transform = h.health < 0.25 ? 'scale(0.88)' : h.health > 0.78 ? 'scale(1.12)' : 'scale(1)';
    iconOpp.style.transform = h.health > 0.75 ? 'scale(0.88)' : h.health < 0.25 ? 'scale(1.12)' : 'scale(1)';
    // Flip 2-frame PsychEngine health icon to losing frame when health drops below 20%
    if (iconPly.dataset.hasSpriteIcon === '1') {
      iconPly.style.backgroundPosition = h.health < 0.22 ? 'right center' : 'left center';
    }
    if (iconOpp.dataset.hasSpriteIcon === '1') {
      iconOpp.style.backgroundPosition = h.health > 0.78 ? 'right center' : 'left center';
    }

    document.getElementById('songProgressFill').style.width = `${(h.progress * 100).toFixed(1)}%`;
    document.getElementById('feverBarFill').style.width = `${h.feverCharge}%`;
    const feverPill = document.getElementById('hudFeverPill');
    const ready = !h.feverActive && h.feverCharge >= 100;
    feverPill.classList.toggle('ready', ready || h.feverActive);
    document.getElementById('feverKeyHint').classList.toggle('hidden', !ready);
  }

  function scoreKey(songId, diff) {
    return `${songId}::${diff}`;
  }

  function saveHighScore(songId, diff, score, rank) {
    const k = scoreKey(songId, diff);
    const prev = highScores[k];
    if (!prev || score > prev.score) {
      highScores[k] = { score, rank };
      try { localStorage.setItem(STORAGE_KEY_SCORES, JSON.stringify(highScores)); } catch (_) {}
      return true;
    }
    return false;
  }

  function buildSongObjectFromRecord(rec) {
    const oppNames = { kairo: ['KAIRO', 'Cyber-Fox DJ'], bram: ['BRAM', 'Bassist Werewolf'], vex: ['VEX', 'Arcade Dragon Idol'], sable: ['SABLE', 'Neon Cyber-Wolf BOSS'] };
    const [oppName, oppRole] = oppNames[rec.opponentId] || oppNames.vex;
    return {
      id: rec.id,
      title: rec.title,
      opponentId: rec.opponentId || 'kairo',
      opponentName: oppName,
      opponentRole: oppRole,
      genre: 'OWN AUDIO',
      bpm: rec.bpm,
      color: '#76ff33',
      stageTheme: rec.opponentId === 'sable' ? 'boss' : rec.opponentId === 'bram' ? 'alley' : rec.opponentId === 'vex' ? 'arena' : 'rooftop',
      synthStyle: 'funk',
      isCustom: true,
      hasSavedAudio: Boolean(rec.audioBlob),
      description: `Imported audio track (${rec.bpm} BPM, auto-charted from beat & onset analysis).`,
      buildChart: (diff) => window.FangAnalyzer.generateChartFromAnalysis(rec.analysis, diff, rec.chartOptions || { bpm: rec.bpm }),
    };
  }

  // Restore saved custom songs from IndexedDB on load
  async function loadSavedLibrary() {
    const records = await window.FangAnalyzer.loadAllCustomSongRecords();
    for (const rec of records) {
      const sObj = buildSongObjectFromRecord(rec);
      if (rec.audioBlob) {
        try {
          await window.FangAudio.decodeAudioBlobOrFile(rec.audioBlob, rec.id);
        } catch (_) {}
      }
      songs.unshift(sObj);
    }
    renderTrackSelect();
  }

  // ---- Track Select UI ----
  function renderTrackSelect() {
    const listEl = document.getElementById('trackList');
    listEl.innerHTML = '';

    songs.forEach((s) => {
      const card = document.createElement('div');
      card.className = 'track-card' + (s.id === selectedSong.id ? ' selected' : '');
      const rec = highScores[scoreKey(s.id, selectedDiff)];

      const swatch = document.createElement('div');
      swatch.className = 'track-card-swatch';
      swatch.style.background = s.color;

      const info = document.createElement('div');
      info.className = 'track-card-info';

      const titleEl = document.createElement('div');
      titleEl.className = 'track-card-title';
      titleEl.textContent = s.title;
      if (s.isCustom) {
        const tag = document.createElement('small');
        tag.style.cssText = 'color:#76ff33;font-size:0.68rem;margin-left:6px;';
        tag.textContent = 'CUSTOM';
        titleEl.appendChild(tag);
      }
      if (s.isBoss) {
        const tag = document.createElement('small');
        tag.style.cssText = 'color:#ff2e5f;font-size:0.68rem;margin-left:6px;';
        tag.textContent = 'BOSS';
        titleEl.appendChild(tag);
      }

      const meta = document.createElement('div');
      meta.className = 'track-card-meta';
      meta.textContent = `${s.genre} • ${s.bpm} BPM • vs. ${s.opponentName}`;

      info.appendChild(titleEl);
      info.appendChild(meta);

      const rankEl = document.createElement('div');
      rankEl.className = 'track-card-rank';
      rankEl.textContent = rec ? rec.rank : '—';

      card.appendChild(swatch);
      card.appendChild(info);
      card.appendChild(rankEl);

      card.addEventListener('click', () => {
        selectedSong = s;
        window.FangAudio.playUiClick(true);
        game.song = s;
        renderTrackSelect();
      });
      listEl.appendChild(card);
    });

    const rec = highScores[scoreKey(selectedSong.id, selectedDiff)];
    const previewChart = selectedSong.isModSong ? null : selectedSong.buildChart(selectedDiff);
    const playerNotes = previewChart
      ? previewChart.notes.filter((n) => n.side === 'player' && n.noteType !== 'mine').length
      : 'AUTO';

    document.getElementById('detailGenre').textContent = selectedSong.genre;
    document.getElementById('detailBpm').textContent = `${selectedSong.bpm} BPM`;
    document.getElementById('detailBossChip').classList.toggle('hidden', !selectedSong.isBoss);
    document.getElementById('detailTitle').textContent = selectedSong.title;
    document.getElementById('detailOpponent').textContent = `vs. ${selectedSong.opponentName} (${selectedSong.opponentRole})`;
    document.getElementById('detailDesc').textContent = selectedSong.description;
    document.getElementById('detailBestScore').textContent = rec ? rec.score.toLocaleString() : '—';
    document.getElementById('detailBestRank').textContent = rec ? rec.rank : '—';
    document.getElementById('detailNotes').textContent = String(playerNotes);
    document.getElementById('btnDeleteCustom').classList.toggle('hidden', !selectedSong.isCustom);

    const hasBuf = selectedSong.isModSong ? selectedSong.hasAudioMatch : window.FangAudio.hasBufferForSong(selectedSong.id);
    document.getElementById('customAudioBar').classList.toggle('hidden', !selectedSong.isCustom || hasBuf);

    document.querySelectorAll('.diff-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.diff === selectedDiff);
    });
  }

  async function launchSong(song, diff) {
    window.FangAudio.ensureContext();
    window.FangAudio.playUiClick(true);
    selectedSong = song;

    let chartOverride = null;
    if (song.isModSong && typeof song.ensureLoaded === 'function') {
      showToast(`Loading ${song.title} (audio + sprites)...`);
      try {
        const parsed = await song.ensureLoaded(diff);
        chartOverride = {
          notes: parsed.notes,
          events: parsed.events || [],
          sections: parsed.sections,
          bpmChanges: parsed.bpmChanges,
          sectionFocus: parsed.sectionFocus,
          durationMs: parsed.durationMs,
        };
      } catch (err) {
        showToast(`Failed to load mod song: ${err.message}`);
        return;
      }
    }

    if (song.introVideo && window.FangCutscenes) {
      await window.FangCutscenes.playFile(song.introVideo);
    }
    showScreen(null);
    setHudVisible(true);
    configureHudBadges(song, diff);
    const hasAudio = window.FangAudio.selectSongBuffer(song.id);
    game.startSong(song, diff, chartOverride, Boolean(song.isCustom && hasAudio));
  }

  async function showResultsScreen(res) {
    if (res.cleared && res.song.endVideo && window.FangCutscenes) {
      await window.FangCutscenes.playFile(res.song.endVideo);
    }
    setHudVisible(false);
    const isNew = res.cleared && !settings.botplay && saveHighScore(res.song.id, res.difficulty, res.score, res.rank);

    if (res.cleared && !settings.botplay) {
      unlockTrophy('first_clear');
      if (res.maxCombo >= 50) unlockTrophy('combo_50');
      if (res.counts.miss === 0) unlockTrophy('full_combo');
      if (res.rank === 'S+') unlockTrophy('s_plus');
      if (res.song.id === 'midnight-fang') unlockTrophy('boss_slayer');
      if (res.playbackRate >= 1.25) unlockTrophy('speed_demon');
    }

    const statusEl = document.getElementById('resStatus');
    statusEl.textContent = res.cleared ? 'STAGE CLEARED!' : 'OUT-SUNG — GAME OVER';
    statusEl.classList.toggle('failed', !res.cleared);

    document.getElementById('resTrackName').textContent = res.song.title;
    document.getElementById('resDiff').textContent = res.difficulty.toUpperCase();
    const rankEl = document.getElementById('resRankBig');
    const customRes = res.song.modCustomAssets?.results || null;
    const oldRankImg = document.getElementById('resRankCustomImg');
    if (oldRankImg) oldRankImg.remove();
    const rankMap = {
      'S+': ['perfect-gold', 'perfect'],
      'S': ['perfect', 'excellent'],
      'A': ['excellent', 'good'],
      'B': ['good', 'meh'],
      'C': ['meh', 'bad'],
      'D': ['bad', 'shit'],
      'F': ['shit', 'bad'],
    };
    let rankSpriteUrl = null;
    if (customRes) {
      const candidates = rankMap[res.rank] || ['good'];
      for (const c of candidates) {
        if (customRes[c]) { rankSpriteUrl = customRes[c]; break; }
      }
    }
    if (rankSpriteUrl) {
      const img = document.createElement('img');
      img.id = 'resRankCustomImg';
      img.src = rankSpriteUrl;
      img.alt = res.rank;
      img.style.cssText = 'max-height:110px;max-width:220px;object-fit:contain;display:block;margin:0 auto 6px;filter:drop-shadow(0 4px 12px rgba(0,0,0,0.6));';
      rankEl.parentElement.insertBefore(img, rankEl);
      rankEl.textContent = res.rank;
      rankEl.style.fontSize = '22px';
    } else {
      rankEl.textContent = res.rank;
      rankEl.style.fontSize = '';
    }
    document.getElementById('resScore').textContent = res.score.toLocaleString();
    document.getElementById('resAcc').textContent = `${res.accuracy.toFixed(1)}%`;
    document.getElementById('resMaxCombo').textContent = String(res.maxCombo);
    document.getElementById('resSick').textContent = String(res.counts.sick);
    document.getElementById('resGood').textContent = String(res.counts.good);
    document.getElementById('resBad').textContent = String(res.counts.bad);
    document.getElementById('resShit').textContent = String(res.counts.shit);
    document.getElementById('resMiss').textContent = String(res.counts.miss);
    document.getElementById('resNewRecord').classList.toggle('hidden', !isNew);

    const nextBtn = document.getElementById('btnResSelect');
    if (res.cleared && battleSetQueue.length > 0 && battleSetIndex < battleSetQueue.length - 1) {
      nextBtn.textContent = `NEXT (${battleSetIndex + 2}/${battleSetQueue.length}) ▶`;
    } else {
      nextBtn.textContent = 'TRACK SELECT';
    }

    showScreen('results');
  }

  // ---- Import Own Song Studio ----
  function drawWaveform(peaks) {
    const c = document.getElementById('waveformCanvas');
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    if (!peaks || !peaks.length) return;
    const barW = c.width / peaks.length;
    peaks.forEach((v, i) => {
      const bh = Math.max(4, v * (c.height - 12));
      ctx.fillStyle = i % 2 === 0 ? '#00e5ff' : '#ff4fd8';
      ctx.fillRect(i * barW + 1, (c.height - bh) / 2, Math.max(1, barW - 2), bh);
    });
  }

  async function processAudioFileForImport(file) {
    if (!file) return;
    pendingFile = file;
    document.getElementById('importFileTitle').textContent = file.name;
    document.getElementById('importStatus').textContent = 'Decoding & analyzing beats and onsets...';
    document.getElementById('btnConfirmImport').disabled = true;

    const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim().toUpperCase();
    document.getElementById('impTitle').value = cleanName.slice(0, 28) || 'MY TRACK';

    try {
      const decoded = await window.FangAudio.decodeAudioBlobOrFile(file, null);
      pendingAudioBuffer = decoded;
      pendingAnalysis = window.FangAnalyzer.analyzeAudioBuffer(decoded);
      document.getElementById('impBpm').value = pendingAnalysis.estimatedBpm;
      document.getElementById('impBpmHint').textContent = `detected ${pendingAnalysis.estimatedBpm}`;
      document.getElementById('importFileSub').textContent =
        `${(decoded.duration / 60).toFixed(1)} min • ${pendingAnalysis.peaks.length} rhythmic peaks detected`;
      document.getElementById('importStatus').textContent = 'Ready! Adjust BPM/density if desired, then click ADD & PLAY.';
      drawWaveform(pendingAnalysis.waveform);
      document.getElementById('btnConfirmImport').disabled = false;
    } catch (err) {
      document.getElementById('importStatus').textContent = `Could not decode audio: ${err.message}`;
    }
  }

  function openImportStudio(preloadedFile = null) {
    showScreen('import');
    if (preloadedFile) processAudioFileForImport(preloadedFile);
  }

  document.getElementById('importSongFile').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) processAudioFileForImport(f);
    e.target.value = '';
  });

  document.getElementById('impSens').addEventListener('input', (e) => {
    document.getElementById('impSensLbl').textContent = `${Number(e.target.value).toFixed(1)}×`;
  });

  document.getElementById('btnConfirmImport').addEventListener('click', async () => {
    if (!pendingAnalysis || !pendingFile) return;
    const id = 'own-' + Date.now();
    const title = (document.getElementById('impTitle').value || 'MY TRACK').trim().toUpperCase();
    const bpm = Math.max(60, Math.min(240, Number(document.getElementById('impBpm').value) || pendingAnalysis.estimatedBpm));
    const sensitivity = parseFloat(document.getElementById('impSens').value) || 1.0;
    const opponentId = document.getElementById('impOpp').value || 'kairo';
    const callResponse = document.getElementById('impCallResp').checked;
    const includeGold = document.getElementById('impGold').checked;
    const includeMines = document.getElementById('impMines').checked;
    const saveLib = document.getElementById('impSaveLib').checked;

    // Cache decoded AudioBuffer under song ID
    if (pendingAudioBuffer) window.FangAudio.bufferMap.set(id, pendingAudioBuffer);

    const record = {
      id,
      title,
      bpm,
      opponentId,
      analysis: pendingAnalysis,
      chartOptions: { bpm, sensitivity, callResponse, includeGold, includeMines },
      audioBlob: saveLib ? pendingFile : null,
    };

    if (saveLib) {
      await window.FangAnalyzer.saveCustomSongRecord(record);
    }

    const newSong = buildSongObjectFromRecord(record);
    songs.unshift(newSong);
    unlockTrophy('dj_import');
    battleSetQueue = [];
    renderTrackSelect();
    showToast(`Added "${title}"!`);
    launchSong(newSong, selectedDiff);
  });

  // ---- FNF / PsychEngine Full Bundle Loader Studio ----
  const fnfState = {
    chartFile: null,
    instFile: null,
    voicesFile: null,
    voicesPlayerFile: null,
    voicesOppFile: null,
    playerPng: null,
    playerXml: null,
    oppPng: null,
    oppXml: null,
    gfPng: null,
    gfXml: null,
    stageFile: null,
  };

  function updateFnfSlotsUi() {
    const setSlot = (id, text, ready) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      el.parentElement.classList.toggle('ready', Boolean(ready));
    };
    setSlot('fnfSlotChart', fnfState.chartFile ? fnfState.chartFile.name : 'Not selected', fnfState.chartFile);
    setSlot('fnfSlotInst', fnfState.instFile ? fnfState.instFile.name : 'Not selected', fnfState.instFile);
    setSlot('fnfSlotVoices', fnfState.voicesFile ? fnfState.voicesFile.name : 'Optional', fnfState.voicesFile);
    setSlot(
      'fnfSlotSplit',
      (fnfState.voicesPlayerFile || fnfState.voicesOppFile)
        ? `${fnfState.voicesPlayerFile ? fnfState.voicesPlayerFile.name : '-'} / ${fnfState.voicesOppFile ? fnfState.voicesOppFile.name : '-'}`
        : 'Player + Opp',
      fnfState.voicesPlayerFile || fnfState.voicesOppFile
    );
    setSlot(
      'fnfSlotPlayer',
      fnfState.playerPng && fnfState.playerXml ? `${fnfState.playerPng.name} + XML` : (fnfState.playerPng || fnfState.playerXml ? 'Need both PNG & XML!' : 'Default: Pip'),
      fnfState.playerPng && fnfState.playerXml
    );
    setSlot(
      'fnfSlotOpp',
      fnfState.oppPng && fnfState.oppXml ? `${fnfState.oppPng.name} + XML` : (fnfState.oppPng || fnfState.oppXml ? 'Need both PNG & XML!' : 'Default: Beast'),
      fnfState.oppPng && fnfState.oppXml
    );
    setSlot(
      'fnfSlotGf',
      fnfState.gfPng && fnfState.gfXml ? `${fnfState.gfPng.name} + XML` : (fnfState.gfPng || fnfState.gfXml ? 'Need both PNG & XML!' : 'Optional (on demand)'),
      fnfState.gfPng && fnfState.gfXml
    );
    setSlot('fnfSlotStage', fnfState.stageFile ? fnfState.stageFile.name : 'Optional (animated stage)', fnfState.stageFile);

    const canLaunch = Boolean(fnfState.chartFile && (fnfState.instFile || fnfState.voicesFile || fnfState.voicesPlayerFile));
    document.getElementById('btnLaunchFnf').disabled = !canLaunch;
  }

  function applyBulkFnfFiles(files) {
    const b = window.FangFnf.classifyFnfBundle(files);
    if (b.charts.length > 0) fnfState.chartFile = b.charts[0];
    if (b.inst) fnfState.instFile = b.inst;
    if (b.voices) fnfState.voicesFile = b.voices;
    if (b.voicesPlayer) fnfState.voicesPlayerFile = b.voicesPlayer;
    if (b.voicesOpp) fnfState.voicesOppFile = b.voicesOpp;
    if (b.stageBg) fnfState.stageFile = b.stageBg;

    // Auto-assign paired Sparrow spritesheets (bf -> player, gf -> middle, else -> opponent)
    b.spritePairs.forEach((pair) => {
      const n = pair.name.toLowerCase();
      if (/(gf|girlfriend|speaker)/.test(n) && !fnfState.gfPng) {
        fnfState.gfPng = pair.png;
        fnfState.gfXml = pair.xml;
      } else if (/(bf|boyfriend|player|pico)/.test(n) && !fnfState.playerPng) {
        fnfState.playerPng = pair.png;
        fnfState.playerXml = pair.xml;
      } else if (!fnfState.oppPng) {
        fnfState.oppPng = pair.png;
        fnfState.oppXml = pair.xml;
      } else if (!fnfState.playerPng) {
        fnfState.playerPng = pair.png;
        fnfState.playerXml = pair.xml;
      }
    });

    updateFnfSlotsUi();
    document.getElementById('fnfStatus').textContent =
      `Matched: ${fnfState.chartFile ? 'Chart ✓' : 'Chart ✗'} • ${fnfState.instFile ? 'Inst ✓' : 'Inst ✗'} • ${fnfState.voicesFile ? 'Voices ✓' : (fnfState.voicesPlayerFile ? 'Split Voices ✓' : 'No Voices')} • ${b.spritePairs.length} sprite pair(s)`;
  }

  function openFnfStudio(preloadedFiles = null) {
    showScreen('fnf');
    updateFnfSlotsUi();
    if (preloadedFiles) applyBulkFnfFiles(preloadedFiles);
  }

  document.getElementById('btnTitleFnf').addEventListener('click', () => openFnfStudio());
  document.getElementById('btnOpenFnfStudio').addEventListener('click', () => openFnfStudio());
  document.getElementById('btnCloseFnf').addEventListener('click', () => showScreen('title'));
  document.getElementById('btnCancelFnf').addEventListener('click', () => showScreen('select'));

  document.getElementById('fnfBulkFiles').addEventListener('change', (e) => {
    if (e.target.files?.length) applyBulkFnfFiles(e.target.files);
    e.target.value = '';
  });
  document.getElementById('fnfInputChart').addEventListener('change', (e) => {
    if (e.target.files?.[0]) fnfState.chartFile = e.target.files[0];
    updateFnfSlotsUi();
  });
  document.getElementById('fnfInputInst').addEventListener('change', (e) => {
    if (e.target.files?.[0]) fnfState.instFile = e.target.files[0];
    updateFnfSlotsUi();
  });
  document.getElementById('fnfInputVoices').addEventListener('change', (e) => {
    if (e.target.files?.[0]) fnfState.voicesFile = e.target.files[0];
    updateFnfSlotsUi();
  });
  document.getElementById('fnfInputVoicesPlayer').addEventListener('change', (e) => {
    if (e.target.files?.[0]) fnfState.voicesPlayerFile = e.target.files[0];
    updateFnfSlotsUi();
  });
  document.getElementById('fnfInputPlayerSprite').addEventListener('change', (e) => {
    Array.from(e.target.files || []).forEach((f) => {
      if (f.name.toLowerCase().endsWith('.xml')) fnfState.playerXml = f;
      else if (/\.(png|webp|jpg)$/.test(f.name.toLowerCase())) fnfState.playerPng = f;
    });
    updateFnfSlotsUi();
  });
  document.getElementById('fnfInputOppSprite').addEventListener('change', (e) => {
    Array.from(e.target.files || []).forEach((f) => {
      if (f.name.toLowerCase().endsWith('.xml')) fnfState.oppXml = f;
      else if (/\.(png|webp|jpg)$/.test(f.name.toLowerCase())) fnfState.oppPng = f;
    });
    updateFnfSlotsUi();
  });
  document.getElementById('fnfInputGfSprite').addEventListener('change', (e) => {
    Array.from(e.target.files || []).forEach((f) => {
      if (f.name.toLowerCase().endsWith('.xml')) fnfState.gfXml = f;
      else if (/\.(png|webp|jpg)$/.test(f.name.toLowerCase())) fnfState.gfPng = f;
    });
    updateFnfSlotsUi();
  });
  document.getElementById('fnfInputStage').addEventListener('change', (e) => {
    if (e.target.files?.[0]) fnfState.stageFile = e.target.files[0];
    updateFnfSlotsUi();
  });

  document.getElementById('btnLaunchFnf').addEventListener('click', async () => {
    const statusEl = document.getElementById('fnfStatus');
    try {
      statusEl.textContent = 'Parsing chart, decoding Inst + Voices & loading sprites...';
      const jsonText = await fnfState.chartFile.text();
      const parsedChart = window.FangFnf.parsePsychChartFull(JSON.parse(jsonText), fnfState.chartFile.name.replace(/\.json$/i, ''));

      const songId = 'fnf-' + Date.now();
      const stems = {};
      if (fnfState.instFile) stems.inst = await window.FangAudio.decodeAudioBlobOrFile(fnfState.instFile, null);
      if (fnfState.voicesFile) stems.voices = await window.FangAudio.decodeAudioBlobOrFile(fnfState.voicesFile, null);
      if (fnfState.voicesPlayerFile) stems.voicesPlayer = await window.FangAudio.decodeAudioBlobOrFile(fnfState.voicesPlayerFile, null);
      if (fnfState.voicesOppFile) stems.voicesOpp = await window.FangAudio.decodeAudioBlobOrFile(fnfState.voicesOppFile, null);
      window.FangAudio.setSongStems(songId, stems);

      let playerSprite = null;
      let oppSprite = null;
      let gfSprite = null;
      let stageImage = null;

      if (fnfState.playerPng && fnfState.playerXml) {
        playerSprite = await window.FangFnf.loadCharacterFromFiles(fnfState.playerPng, fnfState.playerXml, {
          flipX: document.getElementById('fnfFlipPlayer').checked,
        });
      }
      if (fnfState.oppPng && fnfState.oppXml) {
        oppSprite = await window.FangFnf.loadCharacterFromFiles(fnfState.oppPng, fnfState.oppXml, {
          flipX: document.getElementById('fnfFlipOpp').checked,
        });
      }
      if (fnfState.gfPng && fnfState.gfXml) {
        gfSprite = await window.FangFnf.loadCharacterFromFiles(fnfState.gfPng, fnfState.gfXml);
      }
      if (fnfState.stageFile) {
        stageImage = await window.FangFnf.loadImageFromFile(fnfState.stageFile);
      }

      if (document.getElementById('fnfUseChartSpeed').checked && parsedChart.speed) {
        settings.scrollSpeed = Math.max(1.0, Math.min(3.2, Number(parsedChart.speed.toFixed(1))));
        game.applySettings(settings);
        syncSettingsInputs();
      }

      const fnfSong = {
        id: songId,
        title: parsedChart.title,
        opponentId: 'vex',
        opponentName: parsedChart.player2.toUpperCase(),
        opponentRole: 'FNF Loaded Track',
        genre: stems.voices || stems.voicesPlayer ? 'FNF DUAL-STEM' : 'FNF INST',
        bpm: parsedChart.bpm,
        color: '#ffde3b',
        stageTheme: 'arena',
        synthStyle: 'funk',
        isCustom: true,
        playerSprite,
        oppSprite,
        gfSprite,
        stageImage,
        description: `FNF song: ${parsedChart.notes.length} notes, ${(parsedChart.events || []).length} event(s), ${parsedChart.bpmChanges.length} BPM segment(s).${playerSprite ? ' Player sprite!' : ''}${oppSprite ? ' Opp sprite!' : ''}${gfSprite ? ' GF sprite!' : ''}`,
        buildChart: () => ({
          notes: parsedChart.notes.map((n) => ({ ...n, hit: false, missed: false, sustainHeld: false, sustainComplete: false })),
          events: (parsedChart.events || []).map((ev) => ({ ...ev, fired: false })),
          sections: parsedChart.sections,
          bpmChanges: parsedChart.bpmChanges,
          sectionFocus: parsedChart.sectionFocus,
          durationMs: parsedChart.durationMs,
        }),
      };

      songs.unshift(fnfSong);
      selectedSong = fnfSong;
      unlockTrophy('dj_import');
      battleSetQueue = [];
      renderTrackSelect();
      showToast(`Loaded FNF song "${fnfSong.title}"!`);
      launchSong(fnfSong, selectedDiff);
    } catch (err) {
      statusEl.textContent = `Load error: ${err.message}`;
    }
  });

  // Global drag-and-drop audio anywhere in the window
  const dropOverlay = document.getElementById('dropOverlay');
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    dragDepth++;
    dropOverlay.classList.remove('hidden');
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.add('hidden');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  // ---- Mod Manager (From-Scratch Native + Drag-and-Drop Pipeline) ----
  function renderModManager() {
    const listEl = document.getElementById('modsLoadedList');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (loadedMods.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mods-empty';
      empty.textContent = 'No mods loaded yet. Pick or drop any PsychEngine mod folder above!';
      listEl.appendChild(empty);
      return;
    }

    loadedMods.forEach((pack) => {
      const card = document.createElement('div');
      card.className = 'mod-pack-card';
      card.style.borderColor = pack.accentColor || '#ffde3b';

      let iconEl;
      if (pack.packIconDataUrl) {
        iconEl = document.createElement('img');
        iconEl.className = 'mod-pack-icon';
        iconEl.src = pack.packIconDataUrl;
        iconEl.alt = pack.modName;
      } else {
        iconEl = document.createElement('div');
        iconEl.className = 'mod-pack-icon';
        iconEl.textContent = pack.modName.slice(0, 2);
      }

      const info = document.createElement('div');
      info.className = 'mod-pack-info';

      const title = document.createElement('div');
      title.className = 'mod-pack-title';
      title.textContent = pack.modName;

      const meta = document.createElement('div');
      meta.className = 'mod-pack-meta';
      meta.textContent = `${pack.songs.length} song(s) • ${pack.characterCount} chars • ${pack.stageCount} stages • ${pack.luaScriptCount} Lua scripts`;

      const desc = document.createElement('div');
      desc.className = 'mod-pack-desc';
      desc.textContent = pack.description || `${pack.audioFolderCount} audio stem folder(s) matched`;

      info.appendChild(title);
      info.appendChild(meta);
      info.appendChild(desc);

      const actions = document.createElement('div');
      actions.className = 'mod-pack-actions';

      const playBtn = document.createElement('button');
      playBtn.className = 'btn btn-primary btn-sm';
      playBtn.textContent = 'PLAY ▶';
      playBtn.addEventListener('click', () => {
        selectedSong = pack.songs[0];
        renderTrackSelect();
        showScreen('select');
      });

      const unloadBtn = document.createElement('button');
      unloadBtn.className = 'btn btn-ghost btn-sm';
      unloadBtn.textContent = 'UNLOAD';
      unloadBtn.addEventListener('click', () => {
        pack.dispose();
        loadedMods = loadedMods.filter((m) => m.id !== pack.id);
        songs = songs.filter((s) => s.modPackId !== pack.id);
        applyModTheme(loadedMods[0] || null);
        if (!songs.includes(selectedSong)) selectedSong = songs[0];
        updateModBanner();
        renderModManager();
        renderTrackSelect();
        showToast(`Unloaded ${pack.modName}`);
      });

      actions.appendChild(playBtn);
      actions.appendChild(unloadBtn);

      card.appendChild(iconEl);
      card.appendChild(info);
      card.appendChild(actions);
      listEl.appendChild(card);
    });
  }

  function updateModBanner() {
    const banner = document.getElementById('modBanner');
    if (!banner) return;
    if (loadedMods.length === 0) {
      banner.classList.add('hidden');
      banner.textContent = '';
      return;
    }
    const totalSongs = loadedMods.reduce((acc, m) => acc + m.songs.length, 0);
    banner.textContent = `${loadedMods.length} MOD(S) LOADED • ${totalSongs} mod song(s) ready`;
    banner.classList.remove('hidden');
  }

  async function processModFiles(fileList, autoOpenSelect = false) {
    if (!fileList || !fileList.length) return;
    const statusEl = document.getElementById('modsScanStatus');
    if (statusEl) {
      statusEl.classList.remove('hidden');
      statusEl.textContent = `Scanning ${fileList.length} files...`;
    }
    try {
      const packs = await window.FangModLoader.scanModsFromFiles(fileList, (msg) => {
        if (statusEl) statusEl.textContent = msg;
      });
      if (!packs.length) {
        if (statusEl) statusEl.textContent = 'No FNF mods found (expected data/<song>/*.json).';
        showToast('No FNF songs found in that folder');
        return;
      }

      for (const pack of packs) {
        // Replace ONLY the exact same mod folder (by modKey), never colliding generic names
        const existing = loadedMods.find((m) => m.modKey && pack.modKey && m.modKey === pack.modKey);
        if (existing) {
          existing.dispose();
          loadedMods = loadedMods.filter((m) => m.id !== existing.id);
          songs = songs.filter((s) => s.modPackId !== existing.id);
        }
        pack.songs.forEach((s) => { s.modPackId = pack.id; });
        loadedMods.unshift(pack);
        songs = [...pack.songs, ...songs];
      }

      selectedSong = packs[0].songs[0];
      unlockTrophy('dj_import');
      applyModTheme(packs[0]);
      updateModBanner();
      renderModManager();
      renderTrackSelect();
      if (statusEl) statusEl.classList.add('hidden');
      showToast(`Loaded ${packs.length} mod(s) (${packs.reduce((a, p) => a + p.songs.length, 0)} songs)!`);
      if (autoOpenSelect) showScreen('select');
    } catch (err) {
      if (statusEl) statusEl.textContent = `Error: ${err.message}`;
      showToast(`Mod load error: ${err.message}`);
    }
  }

  function applyModTheme(pack) {
    const titleScreen = document.getElementById('screenTitle');
    if (!titleScreen) return;
    const oldLogo = document.getElementById('modTitleLogo');
    if (oldLogo) oldLogo.remove();
    const assets = pack?.customAssets || null;
    if (assets?.menuBgUrl) {
      titleScreen.style.backgroundImage = `linear-gradient(rgba(10,7,28,0.58), rgba(10,7,28,0.72)), url("${assets.menuBgUrl}")`;
      titleScreen.style.backgroundSize = 'cover';
      titleScreen.style.backgroundPosition = 'center';
    } else {
      titleScreen.style.backgroundImage = '';
    }
    if (assets?.logoUrl) {
      const logo = document.createElement('img');
      logo.id = 'modTitleLogo';
      logo.src = assets.logoUrl;
      logo.alt = pack.modName || 'Mod Logo';
      logo.style.cssText = 'max-height:92px;max-width:340px;object-fit:contain;margin:0 auto 10px;display:block;filter:drop-shadow(0 6px 18px rgba(0,0,0,0.65));';
      const inner = titleScreen.querySelector('.title-inner') || titleScreen.firstElementChild || titleScreen;
      inner.insertBefore(logo, inner.firstChild);
    }
  }

  let modsReturnScreen = 'title';
  function openModManager(from = 'title') {
    modsReturnScreen = from;
    renderModManager();
    showScreen('mods');
  }

  document.getElementById('btnOpenModsTitle').addEventListener('click', () => openModManager('title'));
  document.getElementById('btnOpenModsSelect').addEventListener('click', () => openModManager('select'));
  document.getElementById('btnCloseMods').addEventListener('click', () => {
    renderTrackSelect();
    showScreen(modsReturnScreen);
  });
  document.getElementById('btnDoneMods').addEventListener('click', () => {
    renderTrackSelect();
    showScreen(modsReturnScreen);
  });

  document.getElementById('inputModFallback').addEventListener('change', (e) => {
    const files = e.target.files;
    if (files && files.length) {
      processModFiles(files, false);
    } else {
      showToast('No files selected');
    }
    e.target.value = '';
  });

  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.add('hidden');
    const files = await window.FangModLoader.extractFilesFromDropEvent(e);
    if (!files.length) return;

    const looksLikeModFolder = files.some((f) => {
      const p = (f.webkitRelativePath || f._relPath || '').replace(/\\/g, '/').toLowerCase();
      return p.includes('/data/') || p.includes('/songs/') || p.includes('/characters/') || p.includes('/stages/') || p.endsWith('/pack.json');
    });

    if (looksLikeModFolder) {
      openModManager('select');
      await processModFiles(files, false);
    } else if (files.length > 1 || files.some((f) => f.name.toLowerCase().endsWith('.xml') || f.name.toLowerCase().endsWith('.json'))) {
      openFnfStudio(files);
    } else if (files[0] && files[0].type.startsWith('audio/')) {
      openImportStudio(files[0]);
    }
  });

  // ---- Trophies Modal ----
  function renderTrophies() {
    const grid = document.getElementById('trophiesGrid');
    grid.innerHTML = '';
    let count = 0;
    TROPHIES.forEach((t) => {
      const ok = Boolean(unlockedTrophies[t.id]);
      if (ok) count++;
      const el = document.createElement('div');
      el.className = 'trophy-item' + (ok ? ' unlocked' : '');
      el.innerHTML = `
        <div class="trophy-icon">${ok ? t.icon : '🔒'}</div>
        <div class="trophy-info"><strong>${t.title}</strong><span>${t.desc}</span></div>
      `;
      grid.appendChild(el);
    });
    document.getElementById('trophiesSummary').textContent = `${count} / ${TROPHIES.length} Unlocked`;
  }

  // ---- Modifiers Strip ----
  function syncModifierButtons() {
    document.querySelectorAll('.rate-btn').forEach((b) => {
      b.classList.toggle('active', parseFloat(b.dataset.rate) === modifiers.playbackRate);
    });
    const speedVal = document.getElementById('hudSpeedVal');
    if (speedVal) speedVal.textContent = `${modifiers.playbackRate}×`;
    const rateBadge = document.getElementById('hudRateBadge');
    if (rateBadge) {
      rateBadge.classList.toggle('hidden', modifiers.playbackRate === 1.0);
      rateBadge.textContent = `${modifiers.playbackRate}×`;
    }
    document.getElementById('modMirror').classList.toggle('active', modifiers.mirror);
    document.getElementById('modRandom').classList.toggle('active', modifiers.randomizer);
    document.getElementById('modNoFail').classList.toggle('active', modifiers.noFail);
    document.getElementById('modSudden').classList.toggle('active', modifiers.suddenDeath);
    document.getElementById('modMetro').classList.toggle('active', modifiers.metronome);
    game.applyModifiers(modifiers);
  }

  function stepPlaybackSpeed(delta) {
    const next = Math.round(Math.max(0.5, Math.min(2.0, modifiers.playbackRate + delta)) * 100) / 100;
    modifiers.playbackRate = game.setPlaybackRate(next);
    syncModifierButtons();
    showToast(`Speed: ${modifiers.playbackRate}×`);
  }

  document.getElementById('btnSpeedDown').addEventListener('click', () => stepPlaybackSpeed(-0.25));
  document.getElementById('btnSpeedUp').addEventListener('click', () => stepPlaybackSpeed(0.25));

  document.querySelectorAll('.rate-btn').forEach((b) => {
    b.addEventListener('click', () => {
      modifiers.playbackRate = parseFloat(b.dataset.rate);
      syncModifierButtons();
    });
  });
  document.getElementById('modMirror').addEventListener('click', () => { modifiers.mirror = !modifiers.mirror; syncModifierButtons(); });
  document.getElementById('modRandom').addEventListener('click', () => { modifiers.randomizer = !modifiers.randomizer; syncModifierButtons(); });
  document.getElementById('modNoFail').addEventListener('click', () => {
    modifiers.noFail = !modifiers.noFail;
    if (modifiers.noFail) modifiers.suddenDeath = false;
    syncModifierButtons();
  });
  document.getElementById('modSudden').addEventListener('click', () => {
    modifiers.suddenDeath = !modifiers.suddenDeath;
    if (modifiers.suddenDeath) modifiers.noFail = false;
    syncModifierButtons();
  });
  document.getElementById('modMetro').addEventListener('click', () => { modifiers.metronome = !modifiers.metronome; syncModifierButtons(); });

  // ---- Settings & Keybind Remapper ----
  function renderKeybinds() {
    document.querySelectorAll('.kb-btn').forEach((btn) => {
      const lane = parseInt(btn.dataset.lane, 10);
      const span = btn.querySelector('span');
      if (span) span.textContent = rebindingLane === lane ? '...' : prettyKey(keybinds[lane]);
      btn.classList.toggle('listening', rebindingLane === lane);
    });
  }

  document.querySelectorAll('.kb-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      rebindingLane = parseInt(btn.dataset.lane, 10);
      renderKeybinds();
    });
  });

  function syncSettingsInputs() {
    document.getElementById('optTouchControls').checked = Boolean(settings.touchControls);
    document.body.classList.toggle('force-touch', Boolean(settings.touchControls));
    document.getElementById('optDownscroll').checked = settings.downscroll;
    document.getElementById('optGhostTap').checked = settings.ghostTap;
    document.getElementById('optShowTiming').checked = settings.showTiming;
    document.getElementById('optBotplay').checked = settings.botplay;
    document.getElementById('optHitSound').checked = settings.hitSound;
    document.getElementById('optLowQuality').checked = Boolean(settings.lowQuality);
    document.getElementById('optFlashingLights').checked = settings.flashingLights !== false;
    document.getElementById('optNoteSkin').value = settings.noteSkin;
    document.getElementById('optScrollSpeed').value = settings.scrollSpeed;
    document.getElementById('optOffset').value = settings.offsetMs;
    document.getElementById('optVolume').value = Math.round(settings.volume * 100);
    document.getElementById('lblScrollSpeed').textContent = `${Number(settings.scrollSpeed).toFixed(1)}×`;
    document.getElementById('lblOffset').textContent = `${settings.offsetMs} ms`;
    document.getElementById('lblVolume').textContent = `${Math.round(settings.volume * 100)}%`;
    renderKeybinds();
  }

  function readSettingsInputs() {
    settings.touchControls = document.getElementById('optTouchControls').checked;
    document.body.classList.toggle('force-touch', Boolean(settings.touchControls));
    settings.downscroll = document.getElementById('optDownscroll').checked;
    settings.ghostTap = document.getElementById('optGhostTap').checked;
    settings.showTiming = document.getElementById('optShowTiming').checked;
    settings.botplay = document.getElementById('optBotplay').checked;
    settings.hitSound = document.getElementById('optHitSound').checked;
    settings.lowQuality = document.getElementById('optLowQuality').checked;
    settings.flashingLights = document.getElementById('optFlashingLights').checked;
    settings.noteSkin = document.getElementById('optNoteSkin').value;
    settings.scrollSpeed = parseFloat(document.getElementById('optScrollSpeed').value);
    settings.offsetMs = parseInt(document.getElementById('optOffset').value, 10);
    settings.volume = parseInt(document.getElementById('optVolume').value, 10) / 100;
    syncSettingsInputs();
    game.applySettings(settings);
    try { localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings)); } catch (_) {}
  }

  // ---- Buttons ----
  document.getElementById('btnPlayMenu').addEventListener('click', () => {
    window.FangAudio.playUiClick(true);
    renderTrackSelect();
    showScreen('select');
  });
  document.getElementById('btnTitleImport').addEventListener('click', () => openImportStudio());
  document.getElementById('btnOpenImportStudio').addEventListener('click', () => openImportStudio());
  document.getElementById('btnCloseImport').addEventListener('click', () => showScreen(selectedSong ? 'select' : 'title'));
  document.getElementById('btnCancelImport').addEventListener('click', () => showScreen('select'));

  document.getElementById('btnOpenTrophies').addEventListener('click', () => {
    renderTrophies();
    showScreen('trophies');
  });
  document.getElementById('btnCloseTrophies').addEventListener('click', () => showScreen('title'));
  document.getElementById('btnDoneTrophies').addEventListener('click', () => showScreen('title'));

  document.getElementById('btnBackTitle').addEventListener('click', () => {
    window.FangAudio.playUiClick(false);
    showScreen('title');
  });

  document.querySelectorAll('.diff-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedDiff = btn.dataset.diff;
      window.FangAudio.playUiClick(true);
      renderTrackSelect();
    });
  });

  document.getElementById('btnStartSong').addEventListener('click', () => {
    battleSetQueue = [];
    launchSong(selectedSong, selectedDiff);
  });

  document.getElementById('btnStartBattleSet').addEventListener('click', () => {
    battleSetQueue = [...window.FangSongs.list];
    battleSetIndex = 0;
    launchSong(battleSetQueue[0], selectedDiff);
  });

  document.getElementById('btnDeleteCustom').addEventListener('click', async () => {
    if (!selectedSong.isCustom) return;
    await window.FangAnalyzer.deleteCustomSongRecord(selectedSong.id);
    window.FangAudio.bufferMap.delete(selectedSong.id);
    window.FangAudio.stemMap.delete(selectedSong.id);
    songs = songs.filter((s) => s.id !== selectedSong.id);
    selectedSong = songs[0];
    renderTrackSelect();
    showToast('Removed custom song');
  });

  document.getElementById('btnOpenEditor').addEventListener('click', () => {
    window.FangAudio.playUiClick(true);
    editor.open(songs, selectedSong, selectedDiff);
    showScreen('editor');
  });
  document.getElementById('btnCloseEditor').addEventListener('click', () => {
    window.FangAudio.playUiClick(false);
    renderTrackSelect();
    showScreen('select');
  });

  document.getElementById('btnOpenSettings').addEventListener('click', () => {
    lastSettingsReturn = 'title';
    syncSettingsInputs();
    showScreen('settings');
  });
  document.getElementById('btnPauseSettings').addEventListener('click', () => {
    lastSettingsReturn = 'pause';
    syncSettingsInputs();
    showScreen('settings');
  });
  const closeSettings = () => {
    rebindingLane = null;
    readSettingsInputs();
    document.getElementById('hudBotBadge').classList.toggle('hidden', !settings.botplay);
    showScreen(lastSettingsReturn === 'pause' ? 'pause' : 'title');
  };
  document.getElementById('btnCloseSettings').addEventListener('click', closeSettings);
  document.getElementById('btnSaveSettings').addEventListener('click', closeSettings);
  document.getElementById('btnResetSettings').addEventListener('click', () => {
    settings = { ...DEFAULT_SETTINGS };
    keybinds = [...DEFAULT_KEYBINDS];
    try { localStorage.setItem(STORAGE_KEY_KEYS, JSON.stringify(keybinds)); } catch (_) {}
    syncSettingsInputs();
    game.applySettings(settings);
    showToast('Settings & keybinds reset');
  });

  ['optTouchControls', 'optDownscroll', 'optGhostTap', 'optShowTiming', 'optBotplay', 'optHitSound', 'optLowQuality', 'optFlashingLights', 'optNoteSkin', 'optScrollSpeed', 'optOffset', 'optVolume'].forEach((id) => {
    document.getElementById(id).addEventListener('input', readSettingsInputs);
  });

  const togglePause = () => {
    if (game.mode === 'playing') { game.pause(); showScreen(game.hasCustomPause ? null : 'pause'); }
    else if (game.mode === 'paused') { game.resume(); showScreen(null); }
  };
  document.getElementById('btnPause').addEventListener('click', togglePause);
  document.getElementById('btnResume').addEventListener('click', togglePause);
  document.getElementById('btnRestart').addEventListener('click', () => launchSong(selectedSong, selectedDiff));
  document.getElementById('btnQuitToMenu').addEventListener('click', () => {
    battleSetQueue = [];
    game.stopToMenu();
    setHudVisible(false);
    renderTrackSelect();
    showScreen('select');
  });

  document.getElementById('btnResRetry').addEventListener('click', () => launchSong(selectedSong, selectedDiff));
  document.getElementById('btnResSelect').addEventListener('click', () => {
    if (battleSetQueue.length > 0 && battleSetIndex < battleSetQueue.length - 1) {
      battleSetIndex++;
      launchSong(battleSetQueue[battleSetIndex], selectedDiff);
    } else {
      battleSetQueue = [];
      renderTrackSelect();
      showScreen('select');
    }
  });

  async function importPsychJsonFile(file) {
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const customSong = window.FangSongs.parsePsychEngineChart(json, file.name.replace(/\.json$/i, ''));
      songs.unshift(customSong);
      selectedSong = customSong;
      renderTrackSelect();
      showScreen('select');
      showToast(`Imported "${customSong.title}"!`);
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
  }

  const inpChart = document.getElementById('inputImportChart');
  if (inpChart) {
    inpChart.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) importPsychJsonFile(f);
      e.target.value = '';
    });
  }

  document.getElementById('inputImportAudio').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await window.FangAudio.loadCustomAudioFile(file, selectedSong.id);
      renderTrackSelect();
      showToast('Custom audio attached!');
    } catch (_) {
      showToast('Could not decode audio file');
    }
    e.target.value = '';
  });

  // ---- Keyboard Routing ----
  function resolveLaneFromCode(code) {
    const idx = keybinds.indexOf(code);
    if (idx !== -1) return idx;
    const fallbacks = {
      ArrowLeft: 0, ArrowDown: 1, ArrowUp: 2, ArrowRight: 3,
      KeyZ: 0, KeyX: 1, Comma: 2, Period: 3,
    };
    return fallbacks[code];
  }

  const btnExportModDebug = document.getElementById('btnExportModDebug');
  if (btnExportModDebug) {
    btnExportModDebug.addEventListener('click', () => {
      const report = typeof game.getModDebugReport === 'function' ? game.getModDebugReport() : { error: 'unavailable' };
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'fang-funk-debug-report.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('Exported fang-funk-debug-report.json');
    });
  }

  window.addEventListener('keydown', (e) => {
    if (rebindingLane !== null) {
      e.preventDefault();
      if (e.code !== 'Escape') {
        keybinds[rebindingLane] = e.code;
        try { localStorage.setItem(STORAGE_KEY_KEYS, JSON.stringify(keybinds)); } catch (_) {}
      }
      rebindingLane = null;
      renderKeybinds();
      return;
    }

    if (!screens.editor.classList.contains('hidden') && (e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault();
      editor.undo();
      return;
    }

    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;

    if (!e.repeat && typeof game.handleRawKeyDown === 'function') {
      game.handleRawKeyDown(e.key);
    }

    if (e.code === 'F3') {
      e.preventDefault();
      if (typeof game.toggleDebugOverlay === 'function') {
        const on = game.toggleDebugOverlay();
        showToast(on ? 'Debug overlay ON (F3)' : 'Debug overlay OFF');
      }
      return;
    }

    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (game.mode === 'playing' || game.mode === 'paused') {
        e.preventDefault();
        togglePause();
      }
      return;
    }

    if (e.code === 'Space' && game.mode === 'playing') {
      e.preventDefault();
      game.activateFever();
      return;
    }

    if (game.mode === 'paused' && game.hasCustomPause && game.handlePauseControl(e.code)) {
      e.preventDefault();
      return;
    }

    if ((e.code === 'BracketLeft' || e.code === 'Minus') && (game.mode === 'playing' || game.mode === 'paused')) {
      e.preventDefault();
      stepPlaybackSpeed(-0.25);
      return;
    }

    if ((e.code === 'BracketRight' || e.code === 'Equal') && (game.mode === 'playing' || game.mode === 'paused')) {
      e.preventDefault();
      stepPlaybackSpeed(0.25);
      return;
    }

    const lane = resolveLaneFromCode(e.code);
    if (lane !== undefined && !e.repeat) {
      if (['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight'].includes(e.code)) e.preventDefault();
      game.handleLanePress(lane);
    }
  });

  window.addEventListener('keyup', (e) => {
    if (typeof game.handleRawKeyUp === 'function') {
      game.handleRawKeyUp(e.key);
    }
    const lane = resolveLaneFromCode(e.code);
    if (lane !== undefined) game.handleLaneRelease(lane);
  });

  // Tap Fever pill on tablets/phones to trigger Fever Mode!
  const feverPillBtn = document.getElementById('hudFeverPill');
  if (feverPillBtn) {
    feverPillBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (game.mode === 'playing') game.activateFever();
    });
  }

  // Multi-touch chord & slide support for tablets and phones
  const touchButtons = Array.from(document.querySelectorAll('.touch-lane'));
  const activePointerLane = new Map(); // pointerId -> lane
  const laneTouchCount = [0, 0, 0, 0];

  function updateTouchLaneVisual(lane) {
    const btn = touchButtons[lane];
    if (btn) btn.classList.toggle('pressed', laneTouchCount[lane] > 0);
  }

  function pressTouchLane(pointerId, lane) {
    const prev = activePointerLane.get(pointerId);
    if (prev === lane) return;
    if (prev !== undefined) releaseTouchLane(pointerId);
    activePointerLane.set(pointerId, lane);
    laneTouchCount[lane]++;
    updateTouchLaneVisual(lane);
    if (laneTouchCount[lane] === 1) {
      game.handleLanePress(lane);
    }
  }

  function releaseTouchLane(pointerId) {
    const lane = activePointerLane.get(pointerId);
    if (lane === undefined) return;
    activePointerLane.delete(pointerId);
    laneTouchCount[lane] = Math.max(0, laneTouchCount[lane] - 1);
    updateTouchLaneVisual(lane);
    if (laneTouchCount[lane] === 0) {
      game.handleLaneRelease(lane);
    }
  }

  const touchBar = document.getElementById('touchControls');
  if (touchBar) {
    const laneAtPoint = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const btn = el && el.closest?.('.touch-lane');
      return btn ? parseInt(btn.dataset.lane, 10) : undefined;
    };
    touchBar.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const lane = laneAtPoint(e.clientX, e.clientY);
      if (lane !== undefined) {
        try { touchBar.setPointerCapture(e.pointerId); } catch (_) {}
        pressTouchLane(e.pointerId, lane);
      }
    });
    touchBar.addEventListener('pointermove', (e) => {
      if (!activePointerLane.has(e.pointerId)) return;
      const lane = laneAtPoint(e.clientX, e.clientY);
      if (lane !== undefined) pressTouchLane(e.pointerId, lane);
    });
    touchBar.addEventListener('pointerup', (e) => releaseTouchLane(e.pointerId));
    touchBar.addEventListener('pointercancel', (e) => releaseTouchLane(e.pointerId));
  }

  // Init
  syncSettingsInputs();
  syncModifierButtons();
  renderTrackSelect();
  showScreen('title');
  loadSavedLibrary();
})();
