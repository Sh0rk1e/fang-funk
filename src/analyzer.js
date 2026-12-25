/* ==========================================================================
   FANG & FUNK — Own Song Analyzer, Auto-Charter & IndexedDB Library
   Analyzes any MP3/WAV/OGG/M4A via Web Audio API:
   - Estimates BPM via onset energy autocorrelation
   - Extracts rhythmic peaks (onsets) across the track
   - Generates musical Easy/Normal/Hard call-and-response charts
   - Saves imported tracks persistently in IndexedDB
   ========================================================================== */

(function () {
  const DB_NAME = 'fang_funk_library_v1';
  const STORE_NAME = 'custom_songs';

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveCustomSongRecord(record) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      return false;
    }
  }

  async function loadAllCustomSongRecords() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return [];
    }
  }

  async function deleteCustomSongRecord(id) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      return false;
    }
  }

  // Compute short-time RMS energy envelope + positive flux for onset detection
  function analyzeAudioBuffer(audioBuffer) {
    const sampleRate = audioBuffer.sampleRate;
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
    const totalSamples = ch0.length;

    const frameSize = Math.floor(sampleRate * 0.02); // 20ms frame
    const hopSize = Math.floor(sampleRate * 0.01); // 10ms hop (100 fps)
    const numFrames = Math.max(1, Math.floor((totalSamples - frameSize) / hopSize));

    const energy = new Float32Array(numFrames);
    const flux = new Float32Array(numFrames);
    const waveform = new Float32Array(180); // for preview drawing
    const wfStep = Math.max(1, Math.floor(numFrames / waveform.length));

    let maxEnergy = 0.0001;
    for (let f = 0; f < numFrames; f++) {
      const start = f * hopSize;
      let sum = 0;
      for (let i = 0; i < frameSize; i++) {
        const s = ch1 ? 0.5 * (ch0[start + i] + ch1[start + i]) : ch0[start + i];
        sum += s * s;
      }
      const rms = Math.sqrt(sum / frameSize);
      energy[f] = rms;
      if (rms > maxEnergy) maxEnergy = rms;
      const wfIdx = Math.min(waveform.length - 1, Math.floor(f / wfStep));
      if (rms > waveform[wfIdx]) waveform[wfIdx] = rms;
    }

    // Normalize energy & waveform
    for (let f = 0; f < numFrames; f++) {
      energy[f] /= maxEnergy;
      if (f > 0) {
        const d = energy[f] - energy[f - 1];
        flux[f] = d > 0 ? d : 0;
      }
    }
    for (let i = 0; i < waveform.length; i++) {
      waveform[i] /= maxEnergy;
    }

    // Estimate BPM via autocorrelation on flux (lags corresponding to 85..185 BPM)
    const framesPerSec = 100;
    const minLag = Math.floor((60 / 185) * framesPerSec);
    const maxLag = Math.floor((60 / 85) * framesPerSec);
    let bestLag = Math.floor((60 / 120) * framesPerSec);
    let bestScore = -1;

    // Use middle portion (up to 60s) for fast stable BPM detection
    const startF = Math.min(numFrames - 1, Math.floor(numFrames * 0.08));
    const endF = Math.min(numFrames, startF + 6000);

    for (let lag = minLag; lag <= maxLag; lag++) {
      let score = 0;
      for (let f = startF; f < endF - lag; f += 2) {
        score += flux[f] * flux[f + lag];
      }
      // Gentle bias toward 110–145 BPM sweet spot
      const candBpm = (60 * framesPerSec) / lag;
      const bias = candBpm >= 108 && candBpm <= 152 ? 1.08 : 1.0;
      if (score * bias > bestScore) {
        bestScore = score * bias;
        bestLag = lag;
      }
    }

    const estimatedBpm = Math.round((60 * framesPerSec) / bestLag);

    // Extract onset peaks with adaptive local threshold
    const peaks = [];
    const win = 16; // +/- 160ms local average
    for (let f = 2; f < numFrames - 2; f++) {
      const val = flux[f];
      if (val < 0.04) continue;
      if (val < flux[f - 1] || val < flux[f + 1]) continue;

      let localSum = 0;
      let count = 0;
      const a = Math.max(0, f - win);
      const b = Math.min(numFrames - 1, f + win);
      for (let k = a; k <= b; k++) {
        localSum += flux[k];
        count++;
      }
      const localAvg = localSum / Math.max(1, count);
      const strength = val / Math.max(0.015, localAvg);
      if (strength >= 1.75) {
        const timeMs = Math.round((f * hopSize / sampleRate) * 1000);
        // Deduplicate very close peaks
        if (peaks.length === 0 || timeMs - peaks[peaks.length - 1].time >= 105) {
          peaks.push({
            time: timeMs,
            energy: energy[f],
            strength: Math.min(5, strength),
          });
        }
      }
    }

    return {
      durationMs: Math.round(audioBuffer.duration * 1000),
      estimatedBpm: Math.max(70, Math.min(210, estimatedBpm)),
      peaks,
      waveform: Array.from(waveform),
    };
  }

  // Generate a fun, playable call-and-response rhythm chart from detected peaks
  function generateChartFromAnalysis(analysis, diff = 'normal', options = {}) {
    const bpm = options.bpm || analysis.estimatedBpm || 120;
    const sensitivity = options.sensitivity || 1.0; // 0.6..1.5
    const includeMines = Boolean(options.includeMines);
    const includeGold = options.includeGold !== false;
    const callResponse = options.callResponse !== false;

    const beatMs = 60000 / bpm;
    const stepMs = beatMs / 4;
    const secMs = beatMs * 16;

    const minGapMs = diff === 'easy'
      ? Math.max(300, beatMs * 0.85) / sensitivity
      : diff === 'normal'
      ? Math.max(185, beatMs * 0.46) / sensitivity
      : Math.max(120, beatMs * 0.28) / sensitivity;

    const notes = [];
    let lastTime = -999;
    let lastLane = 0;
    let phraseCounter = 0;

    // Seeded pseudo-pattern feel so charts feel musical, not noisy
    const motifs = [
      [0, 1, 2, 3],
      [3, 2, 1, 0],
      [0, 2, 1, 3],
      [1, 3, 2, 0],
      [0, 1, 0, 2],
      [3, 1, 2, 0],
    ];

    analysis.peaks.forEach((pk, idx) => {
      if (pk.time < 650 || pk.time > analysis.durationMs - 650) return;
      if (pk.time - lastTime < minGapMs) return;

      // Quantize gently to nearest 16th-note step for tight rhythm feel
      const qTime = Math.round(pk.time / stepMs) * stepMs;
      if (qTime - lastTime < minGapMs * 0.82) return;

      const secIdx = Math.floor(qTime / secMs);
      let side = 'player';
      if (callResponse) {
        // Classic FNF alternating 4-bar sections, with both singing on intense choruses
        side = secIdx % 2 === 0 ? 'opp' : 'player';
      }

      // Pick musical lane
      const motif = motifs[secIdx % motifs.length];
      let lane = motif[phraseCounter % motif.length];
      if (lane === lastLane && pk.strength < 2.8) {
        lane = (lane + (idx % 2 === 0 ? 1 : 3)) % 4;
      }

      // Determine note type
      let noteType = 'normal';
      if (includeGold && side === 'player' && pk.strength >= 3.2 && phraseCounter % 9 === 0) {
        noteType = 'gold';
      }

      // Sustain hold when energy is high and next peak is far enough away
      const nextPk = analysis.peaks[idx + 1];
      let sustain = 0;
      if (pk.energy > 0.58 && nextPk && nextPk.time - qTime > beatMs * 1.15 && phraseCounter % 4 === 2) {
        sustain = Math.min(Math.round(beatMs * 1.5), Math.round((nextPk.time - qTime) * 0.6));
      }

      notes.push({
        time: Math.round(qTime),
        lane,
        side,
        sustain,
        noteType,
        pitch: null,
        hit: false,
        missed: false,
        sustainHeld: false,
        sustainComplete: false,
      });

      // On Hard mode with high energy, occasionally add a chord double!
      if (diff === 'hard' && pk.energy > 0.72 && pk.strength > 2.6 && phraseCounter % 7 === 3 && sustain === 0) {
        const chordLane = (lane + 2) % 4;
        notes.push({
          time: Math.round(qTime),
          lane: chordLane,
          side,
          sustain: 0,
          noteType: 'normal',
          pitch: null,
          hit: false,
          missed: false,
          sustainHeld: false,
          sustainComplete: false,
        });
      }

      // Optional Hazard Mine on player sections (placed on an unused lane!)
      if (includeMines && side === 'player' && diff !== 'easy' && phraseCounter % 11 === 5 && sustain === 0) {
        const mineLane = (lane + 2) % 4;
        notes.push({
          time: Math.round(qTime + stepMs * 2),
          lane: mineLane,
          side: 'player',
          sustain: 0,
          noteType: 'mine',
          pitch: null,
          hit: false,
          missed: false,
          sustainHeld: false,
          sustainComplete: false,
        });
      }

      lastTime = qTime;
      lastLane = lane;
      phraseCounter++;
    });

    // Fallback if a very quiet track yielded too few peaks: generate steady beat chart
    if (notes.length < 16) {
      const totalBeats = Math.floor((analysis.durationMs - 1000) / beatMs);
      for (let b = 2; b < totalBeats; b++) {
        const side = callResponse ? (Math.floor(b / 8) % 2 === 0 ? 'opp' : 'player') : 'player';
        notes.push({
          time: Math.round(b * beatMs),
          lane: b % 4,
          side,
          sustain: 0,
          noteType: includeGold && b % 12 === 0 ? 'gold' : 'normal',
          pitch: null,
          hit: false,
          missed: false,
          sustainHeld: false,
          sustainComplete: false,
        });
      }
    }

    notes.sort((a, b) => a.time - b.time);

    // Build sections array for the Chart Editor
    const totalSec = Math.max(1, Math.ceil(analysis.durationMs / secMs));
    const sections = [];
    for (let i = 0; i < totalSec; i++) {
      sections.push({ mustHit: i % 2 === 1, notes: [] });
    }
    notes.forEach((n) => {
      const sIdx = Math.max(0, Math.min(totalSec - 1, Math.floor(n.time / secMs)));
      const relStep = Math.max(0, Math.min(15, Math.round((n.time - sIdx * secMs) / stepMs)));
      sections[sIdx].notes.push([relStep, n.lane, Math.round((n.sustain || 0) / stepMs), n.side, n.noteType || 'normal']);
    });

    return {
      notes,
      sections,
      durationMs: analysis.durationMs,
    };
  }

  window.FangAnalyzer = {
    analyzeAudioBuffer,
    generateChartFromAnalysis,
    saveCustomSongRecord,
    loadAllCustomSongRecords,
    deleteCustomSongRecord,
  };
})();
