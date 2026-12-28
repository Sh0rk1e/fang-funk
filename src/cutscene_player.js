/* FANG & FUNK — MP4 / WebM Video Cutscene Overlay Player
 * Plays mod-bundled video cutscenes synced to song start/end events,
 * with skip-on-key/click support and clean URL lifecycle management.
 */
(function () {
  'use strict';

  class CutscenePlayer {
    constructor() {
      this.el = null;
      this.currentUrl = null;
      this.playing = false;
      this._resolve = null;
      this._onKeyDown = (event) => {
        if (!this.playing || event.code !== 'Enter') return;
        event.preventDefault();
        event.stopPropagation();
        this.stop();
      };
      window.addEventListener('keydown', this._onKeyDown);
    }

    _ensureElement() {
      if (this.el) return this.el;
      const wrap = document.createElement('div');
      wrap.className = 'cutscene-overlay';
      wrap.style.cssText = 'position:fixed;inset:0;z-index:999;background:#000;display:none;align-items:center;justify-content:center;cursor:pointer;';
      const video = document.createElement('video');
      video.playsInline = true;
      video.style.cssText = 'width:100%;height:100%;object-fit:contain;background:#000;';
      const hint = document.createElement('div');
      hint.textContent = 'PRESS ENTER / CLICK TO SKIP';
      hint.style.cssText = 'position:absolute;bottom:20px;right:24px;color:rgba(255,255,255,0.7);font:700 13px "Chakra Petch",sans-serif;letter-spacing:1px;pointer-events:none;';
      wrap.appendChild(video);
      wrap.appendChild(hint);
      wrap.addEventListener('click', () => this.stop());
      document.body.appendChild(wrap);
      this.el = wrap;
      this.video = video;
      return wrap;
    }

    playFile(file) {
      if (!file) return Promise.resolve(false);
      this.stop();
      this._ensureElement();
      const url = URL.createObjectURL(file);
      this.currentUrl = url;
      this.playing = true;
      this.el.style.display = 'flex';
      this.video.src = url;
      this.video.currentTime = 0;

      return new Promise((resolve) => {
        this._resolve = resolve;
        const finish = (ok) => {
          this.stop(ok);
        };
        this.video.onended = () => finish(true);
        this.video.onerror = () => finish(false);
        this.video.play().catch(() => finish(false));
      });
    }

    stop(result = true) {
      if (this.video) {
        this.video.onended = null;
        this.video.onerror = null;
        try { this.video.pause(); } catch (_) {}
        this.video.removeAttribute('src');
      }
      if (this.el) this.el.style.display = 'none';
      if (this.currentUrl) {
        URL.revokeObjectURL(this.currentUrl);
        this.currentUrl = null;
      }
      this.playing = false;
      if (this._resolve) {
        const fn = this._resolve;
        this._resolve = null;
        fn(result);
      }
    }
  }

  window.FangCutscenes = new CutscenePlayer();
})();
