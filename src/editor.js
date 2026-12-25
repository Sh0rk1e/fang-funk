/* ==========================================================================
   FANG & FUNK — Built-in PsychEngine-style Chart Editor v2.0
   Supports Normal / Golden Fever / Hazard Mine note brushes, Undo, BPM,
   sustain length, PsychEngine JSON export, and instant test-play.
   ========================================================================== */

(function () {
  const ARROWS = ['◀', '▼', '▲', '▶'];

  class ChartEditor {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.song = null;
      this.diff = 'normal';
      this.chart = null;
      this.sectionIndex = 0;
      this.undoStack = [];

      this.gridEl = document.getElementById('editorGrid');
      this.songSel = document.getElementById('edSongSelect');
      this.diffSel = document.getElementById('edDiffSelect');
      this.secLabel = document.getElementById('edSecLabel');
      this.bpmInput = document.getElementById('edBpmInput');
      this.sustainInput = document.getElementById('edSustainInput');
      this.noteTypeSel = document.getElementById('edNoteType');
      this.mustHitSel = document.getElementById('edMustHit');

      this._bindEvents();
    }

    _bindEvents() {
      this.songSel.addEventListener('change', () => {
        const list = this.cb.getSongs ? this.cb.getSongs() : window.FangSongs.list;
        const found = list.find((s) => s.id === this.songSel.value);
        if (found) this.loadSong(found, this.diffSel.value);
      });

      this.diffSel.addEventListener('change', () => {
        if (this.song) this.loadSong(this.song, this.diffSel.value);
      });

      document.getElementById('edBtnPrevSec').addEventListener('click', () => {
        if (this.sectionIndex > 0) {
          this.sectionIndex--;
          this.renderGrid();
        }
      });

      document.getElementById('edBtnNextSec').addEventListener('click', () => {
        this.sectionIndex++;
        this._ensureSection(this.sectionIndex);
        this.renderGrid();
      });

      document.getElementById('edBtnClearSec').addEventListener('click', () => {
        this._pushUndo();
        const sec = this._ensureSection(this.sectionIndex);
        sec.notes = [];
        this._rebuildTimedNotes();
        this.renderGrid();
        if (this.cb.toast) this.cb.toast(`Section ${this.sectionIndex + 1} cleared`);
      });

      const undoBtn = document.getElementById('edBtnUndo');
      if (undoBtn) {
        undoBtn.addEventListener('click', () => this.undo());
      }

      this.bpmInput.addEventListener('change', () => {
        if (!this.song) return;
        const val = Math.max(60, Math.min(240, Number(this.bpmInput.value) || 120));
        this.bpmInput.value = val;
        this.song.bpm = val;
        this._rebuildTimedNotes();
      });

      this.mustHitSel.addEventListener('change', () => {
        const sec = this._ensureSection(this.sectionIndex);
        sec.mustHit = this.mustHitSel.value === '1';
      });

      document.getElementById('edBtnExport').addEventListener('click', () => this.exportJson());
      document.getElementById('edBtnPlayTest').addEventListener('click', () => {
        this._rebuildTimedNotes();
        if (this.cb.onPlayTest) this.cb.onPlayTest(this.song, this.diff, this.chart);
      });
    }

    _pushUndo() {
      const snap = JSON.stringify(this.chart.sections);
      this.undoStack.push(snap);
      if (this.undoStack.length > 25) this.undoStack.shift();
    }

    undo() {
      if (this.undoStack.length === 0) return;
      this.chart.sections = JSON.parse(this.undoStack.pop());
      this._rebuildTimedNotes();
      this.renderGrid();
      if (this.cb.toast) this.cb.toast('Undid last edit');
    }

    open(songs, activeSong, diff) {
      this.songSel.innerHTML = '';
      songs.forEach((s) => {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.title;
        this.songSel.appendChild(opt);
      });
      this.songSel.value = activeSong.id;
      this.diffSel.value = diff;
      this.loadSong(activeSong, diff);
    }

    async loadSong(song, diff) {
      this.song = { ...song };
      this.diff = diff;
      this.sectionIndex = 0;
      this.undoStack = [];
      let built;
      if (song.isModSong && typeof song.ensureLoaded === 'function') {
        if (this.cb.toast) this.cb.toast(`Loading ${song.title} chart...`);
        try {
          built = await song.ensureLoaded(diff);
        } catch (err) {
          if (this.cb.toast) this.cb.toast(`Chart load error: ${err.message}`);
          built = song.buildChart(diff);
        }
      } else {
        built = song.buildChart(diff);
      }
      this.chart = {
        durationMs: built.durationMs,
        notes: built.notes.map((n) => ({ ...n })),
        sections: (built.sections || []).map((s) => ({
          mustHit: s.mustHit,
          notes: (s.notes || []).map((n) => [...n]),
        })),
      };
      this._ensureSection(0);
      this.bpmInput.value = this.song.bpm;
      this.renderGrid();
    }

    _ensureSection(idx) {
      while (this.chart.sections.length <= idx) {
        this.chart.sections.push({ mustHit: true, notes: [] });
      }
      return this.chart.sections[idx];
    }

    _rebuildTimedNotes() {
      const stepMs = (60000 / this.song.bpm) / 4;
      const notes = [];
      this.chart.sections.forEach((sec, secIdx) => {
        const baseMs = secIdx * 16 * stepMs;
        sec.notes.forEach(([step, lane, sustainSteps, side, noteType = 'normal']) => {
          notes.push({
            time: Math.round(baseMs + step * stepMs),
            lane,
            side,
            sustain: Math.round((sustainSteps || 0) * stepMs),
            noteType: noteType || 'normal',
            pitch: null,
            hit: false,
            missed: false,
            sustainHeld: false,
            sustainComplete: false,
          });
        });
      });
      notes.sort((a, b) => a.time - b.time);
      this.chart.notes = notes;
      this.chart.durationMs = Math.max(12000, Math.round((this.chart.sections.length * 16 + 4) * stepMs));
    }

    toggleNote(step, lane, side, forceRemove = false) {
      this._pushUndo();
      const sec = this._ensureSection(this.sectionIndex);
      const idx = sec.notes.findIndex((n) => n[0] === step && n[1] === lane && n[3] === side);
      if (idx >= 0) {
        sec.notes.splice(idx, 1);
      } else if (!forceRemove) {
        const sustain = Math.max(0, Math.min(16, Number(this.sustainInput.value) || 0));
        const noteType = this.noteTypeSel ? this.noteTypeSel.value : 'normal';
        sec.notes.push([step, lane, noteType === 'mine' ? 0 : sustain, side, noteType]);
        window.FangAudio.playUiClick(side === 'player');
      }
      this._rebuildTimedNotes();
      this.renderGrid();
    }

    renderGrid() {
      const sec = this._ensureSection(this.sectionIndex);
      this.secLabel.textContent = `SEC ${this.sectionIndex + 1} / ${this.chart.sections.length}`;
      this.mustHitSel.value = sec.mustHit ? '1' : '0';

      this.gridEl.innerHTML = '';
      for (let step = 0; step < 16; step++) {
        const row = document.createElement('div');
        row.className = 'ed-row' + (step % 4 === 0 ? ' beat-start' : '');

        const num = document.createElement('div');
        num.className = 'ed-step-num';
        num.textContent = String(step).padStart(2, '0');
        row.appendChild(num);

        for (let lane = 0; lane < 4; lane++) {
          row.appendChild(this._makeCell(sec, step, lane, 'opp'));
        }
        row.appendChild(document.createElement('div'));
        for (let lane = 0; lane < 4; lane++) {
          row.appendChild(this._makeCell(sec, step, lane, 'player'));
        }

        this.gridEl.appendChild(row);
      }
    }

    _makeCell(sec, step, lane, side) {
      const cell = document.createElement('button');
      cell.type = 'button';
      const found = sec.notes.find((n) => n[0] === step && n[1] === lane && n[3] === side);
      const nType = found ? (found[4] || 'normal') : 'normal';
      let cls = `ed-cell lane-${lane}`;
      if (found) {
        cls += ' active';
        if (nType === 'mine') cls += ' note-mine';
        else if (nType === 'gold') cls += ' note-gold';
      }
      cell.className = cls;
      if (found) {
        if (nType === 'mine') cell.textContent = '✖';
        else if (nType === 'gold') cell.textContent = '★';
        else cell.textContent = found[2] > 0 ? `${ARROWS[lane]}${found[2]}` : ARROWS[lane];
      }
      cell.addEventListener('click', (e) => {
        this.toggleNote(step, lane, side, e.shiftKey);
      });
      cell.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.toggleNote(step, lane, side, true);
      });
      return cell;
    }

    exportJson() {
      this._rebuildTimedNotes();
      const jsonStr = window.FangSongs.exportToPsychEngineJson(this.song, this.chart);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${this.song.id}-${this.diff}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      if (this.cb.toast) this.cb.toast(`Exported ${this.song.id}-${this.diff}.json`);
    }
  }

  window.FangEditor = ChartEditor;
})();
