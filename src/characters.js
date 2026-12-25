/* ==========================================================================
   FANG & FUNK — Animated Stage, FFT Spectrum, Boombox & Beast Characters
   ========================================================================== */

(function () {
  const INK = '#070412';

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawStageBackground(ctx, w, h, theme, beatPulse, feverActive, timeSec, fftBins) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    if (theme === 'rooftop') {
      grad.addColorStop(0, feverActive ? '#3d1066' : '#1b1140');
      grad.addColorStop(0.55, feverActive ? '#ff2f8e' : '#4a1b6e');
      grad.addColorStop(1, '#120b28');
    } else if (theme === 'alley') {
      grad.addColorStop(0, '#0a1628');
      grad.addColorStop(0.55, feverActive ? '#007ea8' : '#133154');
      grad.addColorStop(1, '#0d0c1d');
    } else if (theme === 'boss') {
      grad.addColorStop(0, feverActive ? '#52061c' : '#180512');
      grad.addColorStop(0.52, feverActive ? '#ff2e5f' : '#570d2f');
      grad.addColorStop(1, '#0b040c');
    } else {
      grad.addColorStop(0, feverActive ? '#4a0d38' : '#1a0c2e');
      grad.addColorStop(0.5, feverActive ? '#d9480f' : '#3a154d');
      grad.addColorStop(1, '#0d071b');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Beat-reactive spotlights
    const spotAlpha = (feverActive ? 0.25 : 0.13) + beatPulse * 0.13;
    const rays = [
      { x: w * 0.22, color: theme === 'boss' ? '#ff2e5f' : theme === 'alley' ? '#00e5ff' : '#ff4fd8', angle: -0.22 + Math.sin(timeSec * 0.9) * 0.08 },
      { x: w * 0.5,  color: '#ffde3b', angle: Math.sin(timeSec * 0.65) * 0.12 },
      { x: w * 0.78, color: theme === 'boss' ? '#ff944d' : theme === 'rooftop' ? '#00e5ff' : '#76ff33', angle: 0.22 + Math.cos(timeSec * 0.85) * 0.08 },
    ];
    rays.forEach((r) => {
      ctx.save();
      ctx.translate(r.x, -20);
      ctx.rotate(r.angle);
      ctx.globalAlpha = spotAlpha;
      const rg = ctx.createLinearGradient(0, 0, 0, h * 0.9);
      rg.addColorStop(0, r.color);
      rg.addColorStop(1, 'transparent');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(-24, 0);
      ctx.lineTo(24, 0);
      ctx.lineTo(150, h * 0.9);
      ctx.lineTo(-150, h * 0.9);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    });

    const floorY = h * 0.76;

    // Theme-specific backdrop art
    if (theme === 'rooftop') {
      const moonR = Math.min(w, h) * 0.13 * (1 + beatPulse * 0.05);
      const mg = ctx.createLinearGradient(w * 0.5, floorY - moonR * 2.5, w * 0.5, floorY - moonR * 0.4);
      mg.addColorStop(0, '#ffde3b');
      mg.addColorStop(1, '#ff4fd8');
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(w * 0.5, floorY - h * 0.26, moonR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#120a2e';
      const buildings = [0, 0.08, 0.15, 0.24, 0.34, 0.62, 0.71, 0.80, 0.89];
      const heights = [0.22, 0.34, 0.26, 0.30, 0.18, 0.22, 0.32, 0.25, 0.36];
      buildings.forEach((bx, i) => {
        const bw = w * 0.095;
        const bh = h * heights[i];
        ctx.fillRect(bx * w, floorY - bh, bw, bh);
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 222, 59, 0.35)' : 'rgba(0, 229, 255, 0.32)';
        for (let wy = floorY - bh + 18; wy < floorY - 24; wy += 24) {
          for (let wx = bx * w + 12; wx < bx * w + bw - 16; wx += 18) {
            if (((wx + wy) | 0) % 3 !== 0) ctx.fillRect(wx, wy, 7, 10);
          }
        }
        ctx.fillStyle = '#120a2e';
      });
    } else if (theme === 'alley') {
      ctx.fillStyle = '#d9f8ff';
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.24, Math.min(w, h) * 0.09 * (1 + beatPulse * 0.04), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#101d36';
      ctx.fillRect(0, floorY - h * 0.45, w * 0.16, h * 0.45);
      ctx.fillRect(w * 0.84, floorY - h * 0.45, w * 0.16, h * 0.45);
      ctx.fillStyle = feverActive ? '#ffde3b' : '#00e5ff';
      ctx.fillRect(w * 0.155, floorY - h * 0.38, 6, h * 0.3);
      ctx.fillStyle = '#ff4fd8';
      ctx.fillRect(w * 0.84, floorY - h * 0.38, 6, h * 0.3);
    } else if (theme === 'boss') {
      // Glowing crimson eclipse sun
      ctx.save();
      const sunR = Math.min(w, h) * 0.17 * (1 + beatPulse * 0.08);
      ctx.strokeStyle = feverActive ? '#ffde3b' : '#ff2e5f';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.34, sunR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#16040f';
      ctx.fill();
      // Rotating laser spikes
      ctx.translate(w * 0.5, h * 0.34);
      ctx.rotate(timeSec * 0.35);
      ctx.strokeStyle = 'rgba(255,46,95,0.4)';
      ctx.lineWidth = 4;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (sunR + 8), Math.sin(a) * (sunR + 8));
        ctx.lineTo(Math.cos(a) * (sunR + 46 + beatPulse * 24), Math.sin(a) * (sunR + 46 + beatPulse * 24));
        ctx.stroke();
      }
      ctx.restore();
    }

    // Live Web Audio FFT Equalizer Visualizer along the stage horizon!
    const barCount = fftBins ? fftBins.length : 24;
    const bw = w / barCount;
    for (let i = 0; i < barCount; i++) {
      const liveVal = fftBins ? fftBins[i] : 0;
      const idleWave = Math.abs(Math.sin(timeSec * 3.2 + i * 0.45)) * 0.28;
      const amt = Math.max(liveVal, idleWave * (0.4 + beatPulse * 0.6));
      const bh = 14 + amt * (theme === 'boss' || theme === 'arena' ? 210 : 130) * (feverActive ? 1.25 : 1);
      const col = theme === 'boss'
        ? (i % 2 === 0 ? '#ff2e5f' : '#ffde3b')
        : (i % 3 === 0 ? '#ff4fd8' : i % 3 === 1 ? '#ffde3b' : '#00e5ff');
      ctx.save();
      ctx.fillStyle = col;
      ctx.globalAlpha = (theme === 'arena' || theme === 'boss' ? 0.32 : 0.2) + amt * 0.22;
      ctx.fillRect(i * bw + 3, floorY - bh, Math.max(2, bw - 6), bh);
      ctx.restore();
    }

    // Stage floor deck with perspective grid
    const fg = ctx.createLinearGradient(0, floorY, 0, h);
    fg.addColorStop(0, feverActive ? '#2c1759' : theme === 'boss' ? '#240b1f' : '#1b143b');
    fg.addColorStop(1, '#090616');
    ctx.fillStyle = fg;
    ctx.fillRect(0, floorY, w, h - floorY);

    ctx.strokeStyle = feverActive ? '#ffde3b' : theme === 'boss' ? '#ff2e5f' : theme === 'alley' ? '#00e5ff' : '#ff4fd8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, floorY);
    ctx.lineTo(w, floorY);
    ctx.stroke();

    ctx.save();
    ctx.globalAlpha = 0.22 + beatPulse * 0.16;
    ctx.lineWidth = 2;
    for (let i = -5; i <= 5; i++) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + i * 55, floorY);
      ctx.lineTo(w * 0.5 + i * 210, h);
      ctx.stroke();
    }
    for (let r = 1; r <= 3; r++) {
      const y = floorY + (h - floorY) * Math.pow(r / 4, 1.5);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();

    if (feverActive) {
      ctx.save();
      ctx.strokeStyle = '#ffde3b';
      ctx.lineWidth = 10 + beatPulse * 8;
      ctx.globalAlpha = 0.45 + beatPulse * 0.35;
      ctx.strokeRect(0, 0, w, h);
      ctx.restore();
    }
  }

  function drawBoombox(ctx, cx, baseY, scale, beatPulse) {
    ctx.save();
    ctx.translate(cx, baseY);
    const bounce = 1 + beatPulse * 0.06;
    ctx.scale(scale * bounce, scale * (1 - beatPulse * 0.035));

    ctx.fillStyle = '#251d47';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 6;
    roundRect(ctx, -110, -145, 220, 145, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ff4fd8';
    roundRect(ctx, -95, -135, 190, 22, 8);
    ctx.fill();
    ctx.stroke();

    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#76ff33' : '#ffde3b';
      ctx.fillRect(-75 + i * 28, -129, 14, 10);
    }

    [-55, 55].forEach((wx) => {
      const r = 38 + beatPulse * 7;
      ctx.fillStyle = '#120d26';
      ctx.beginPath();
      ctx.arc(wx, -62, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#3a2d6b';
      ctx.beginPath();
      ctx.arc(wx, -62, r * 0.85, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#00e5ff';
      ctx.beginPath();
      ctx.arc(wx, -62, 13 + beatPulse * 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    ctx.restore();
  }

  function getPoseOffset(pose, timer) {
    const t = Math.max(0, Math.min(1, timer));
    switch (pose) {
      case 'left':  return { dx: -20 * t, dy: 4 * t, rot: -0.10 * t, mouth: 'O' };
      case 'right': return { dx:  20 * t, dy: 4 * t, rot:  0.10 * t, mouth: 'D' };
      case 'up':    return { dx: 0,       dy: -22 * t, rot: 0, stretch: 0.08 * t, mouth: 'O' };
      case 'down':  return { dx: 0,       dy:  18 * t, rot: 0, stretch: -0.09 * t, mouth: 'flat' };
      case 'miss':  return { dx: -6 * Math.sin(t * 20), dy: 8 * t, rot: -0.12 * t, mouth: 'miss' };
      default:      return { dx: 0, dy: 0, rot: 0, mouth: 'smile' };
    }
  }

  function drawMouth(ctx, mouth, cx, cy, color = '#ff4fd8') {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    if (mouth === 'O') {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 12, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (mouth === 'D') {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(cx, cy - 2, 15, 0, Math.PI, false);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (mouth === 'flat') {
      ctx.fillStyle = '#fff';
      roundRect(ctx, cx - 14, cy - 4, 28, 10, 4);
      ctx.fill();
      ctx.stroke();
    } else if (mouth === 'miss') {
      ctx.beginPath();
      ctx.moveTo(cx - 12, cy + 6);
      ctx.quadraticCurveTo(cx, cy - 8, cx + 12, cy + 6);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 1);
      ctx.quadraticCurveTo(cx, cy + 10, cx + 10, cy - 1);
      ctx.stroke();
    }
  }

  function drawPlayer(ctx, x, baseY, scale, beatPulse, pose, poseTimer, isActiveSinger, feverActive) {
    const p = getPoseOffset(pose, poseTimer);
    ctx.save();
    ctx.translate(x + p.dx, baseY + p.dy);
    const sx = scale * (1 + beatPulse * 0.045 - (p.stretch || 0) * 0.6);
    const sy = scale * (1 - beatPulse * 0.04 + (p.stretch || 0));
    ctx.scale(sx, sy);
    ctx.rotate(p.rot);

    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.beginPath();
    ctx.ellipse(0, 6, 56, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    if (feverActive) {
      ctx.save();
      ctx.fillStyle = '#ffde3b';
      ctx.globalAlpha = 0.25 + beatPulse * 0.2;
      ctx.beginPath();
      ctx.arc(0, -108, 92, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.strokeStyle = INK;
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';

    // Tail
    ctx.beginPath();
    ctx.moveTo(32, -48);
    ctx.quadraticCurveTo(78, -68 + Math.sin(performance.now() * 0.008) * 14, 70, -108);
    ctx.lineWidth = 14;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#00e5ff';
    ctx.stroke();

    ctx.strokeStyle = INK;
    ctx.lineWidth = 6;

    ctx.fillStyle = '#1b1636';
    roundRect(ctx, -30, -34, 22, 34, 8);
    roundRect(ctx, 8, -34, 22, 34, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffde3b';
    roundRect(ctx, -40, -14, 34, 16, 7);
    roundRect(ctx, 8, -14, 34, 16, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#00e5ff';
    roundRect(ctx, -40, -108, 80, 78, 22);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffde3b';
    roundRect(ctx, -20, -86, 40, 14, 6);
    ctx.fill();

    const micLift = pose === 'up' ? -18 : pose === 'down' ? 14 : 0;
    ctx.fillStyle = '#1e173a';
    ctx.beginPath();
    ctx.arc(-44, -84 + micLift, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ff4fd8';
    roundRect(ctx, -60, -112 + micLift, 14, 28, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fff5ea';
    ctx.beginPath();
    ctx.arc(0, -146, 46, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    [[-34, -184, -12, -214, -6, -182], [34, -184, 12, -214, 6, -182]].forEach((e) => {
      ctx.fillStyle = '#fff5ea';
      ctx.beginPath();
      ctx.moveTo(e[0], e[1]);
      ctx.lineTo(e[2], e[3]);
      ctx.lineTo(e[4], e[5]);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    });

    ctx.fillStyle = '#ff4fd8';
    ctx.beginPath();
    ctx.arc(0, -158, 44, Math.PI, 0, false);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    roundRect(ctx, -62, -162, 46, 13, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#76ff33';
    roundRect(ctx, 30, -162, 18, 36, 9);
    ctx.fill();
    ctx.stroke();

    if (pose === 'miss') {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      [-22, 4].forEach((ex) => {
        ctx.beginPath();
        ctx.moveTo(ex - 6, -148); ctx.lineTo(ex + 6, -138);
        ctx.moveTo(ex + 6, -148); ctx.lineTo(ex - 6, -138);
        ctx.stroke();
      });
    } else {
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.ellipse(-20, -142, 6, 9, 0, 0, Math.PI * 2);
      ctx.ellipse(6, -142, 6, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isActiveSinger ? '#ffde3b' : '#fff';
      ctx.beginPath();
      ctx.arc(-22, -145, 2.5, 0, Math.PI * 2);
      ctx.arc(4, -145, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    drawMouth(ctx, p.mouth, -8, -122, '#ff4fd8');
    ctx.restore();
  }

  function drawOpponent(ctx, x, baseY, scale, opponentId, beatPulse, pose, poseTimer, isActiveSinger) {
    const p = getPoseOffset(pose, poseTimer);
    ctx.save();
    ctx.translate(x + p.dx, baseY + p.dy);
    const sx = scale * (1 + beatPulse * 0.055 - (p.stretch || 0) * 0.6);
    const sy = scale * (1 - beatPulse * 0.045 + (p.stretch || 0));
    ctx.scale(sx, sy);
    ctx.rotate(p.rot);

    const pal = opponentId === 'kairo'
      ? { body: '#ff4fd8', fur: '#ff8a3d', accent: '#00e5ff', eye: '#ffde3b' }
      : opponentId === 'bram'
      ? { body: '#2c3e75', fur: '#7289da', accent: '#00e5ff', eye: '#76ff33' }
      : opponentId === 'sable'
      ? { body: '#12081c', fur: '#2d1136', accent: '#ff2e5f', eye: '#ffde3b' }
      : { body: '#ffde3b', fur: '#ff4f40', accent: '#76ff33', eye: '#00e5ff' };

    // Boss aura for Sable
    if (opponentId === 'sable') {
      ctx.save();
      ctx.fillStyle = '#ff2e5f';
      ctx.globalAlpha = 0.25 + beatPulse * 0.22;
      ctx.beginPath();
      ctx.arc(0, -118, 108, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    ctx.ellipse(0, 6, 68, 14, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = opponentId === 'sable' ? '#ff2e5f' : INK;
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';

    if (opponentId === 'vex') {
      ctx.fillStyle = '#4a1b6e';
      [-1, 1].forEach((dir) => {
        ctx.beginPath();
        ctx.moveTo(dir * 20, -110);
        ctx.lineTo(dir * 110, -175 - beatPulse * 14);
        ctx.lineTo(dir * 95, -90);
        ctx.lineTo(dir * 65, -75);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      });
    }

    // Flowing scarf for Sable boss
    if (opponentId === 'sable') {
      ctx.fillStyle = '#ff2e5f';
      ctx.beginPath();
      ctx.moveTo(-40, -118);
      ctx.quadraticCurveTo(-96, -135 + Math.sin(performance.now() * 0.01) * 18, -112, -96);
      ctx.lineTo(-92, -74);
      ctx.lineTo(-30, -100);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    ctx.fillStyle = '#18132e';
    roundRect(ctx, -38, -42, 26, 42, 9);
    roundRect(ctx, 12, -42, 26, 42, 9);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = pal.accent;
    roundRect(ctx, -40, -16, 38, 18, 7);
    roundRect(ctx, 10, -16, 38, 18, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = pal.body;
    roundRect(ctx, -50, -128, 100, 92, 26);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.moveTo(0, -108); ctx.lineTo(16, -86); ctx.lineTo(0, -64); ctx.lineTo(-16, -86);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = pal.fur;
    ctx.beginPath();
    ctx.arc(0, -166, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (opponentId === 'vex') {
      [-1, 1].forEach((dir) => {
        ctx.fillStyle = '#ffde3b';
        ctx.beginPath();
        ctx.moveTo(dir * 26, -206);
        ctx.quadraticCurveTo(dir * 58, -242, dir * 32, -258);
        ctx.lineTo(dir * 12, -214);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      });
    } else {
      [-1, 1].forEach((dir) => {
        ctx.fillStyle = pal.fur;
        ctx.beginPath();
        ctx.moveTo(dir * 42, -192);
        ctx.lineTo(dir * 30, -246);
        ctx.lineTo(dir * 6, -210);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      });
    }

    // Crown on Sable boss
    if (opponentId === 'sable') {
      ctx.fillStyle = '#ffde3b';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-24, -212);
      ctx.lineTo(-28, -244);
      ctx.lineTo(-10, -228);
      ctx.lineTo(0, -252);
      ctx.lineTo(10, -228);
      ctx.lineTo(28, -244);
      ctx.lineTo(24, -212);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    if (opponentId === 'kairo') {
      ctx.fillStyle = '#0e0b1f';
      ctx.beginPath();
      ctx.moveTo(-36, -172); ctx.lineTo(44, -172); ctx.lineTo(32, -150); ctx.lineTo(-28, -150);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.accent;
      ctx.globalAlpha = isActiveSinger ? 0.9 : 0.45;
      ctx.fillRect(-20, -166, 50, 6);
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = pal.eye;
      ctx.beginPath();
      ctx.ellipse(-10, -164, 9, 10, 0, 0, Math.PI * 2);
      ctx.ellipse(22, -164, 9, 10, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(-7, -164, 4, 0, Math.PI * 2);
      ctx.arc(25, -164, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    drawMouth(ctx, p.mouth, 8, -138, '#ff2e5f');
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(-2, -142); ctx.lineTo(3, -130); ctx.lineTo(8, -142);
    ctx.closePath();
    ctx.fill();

    const micLift = pose === 'up' ? -16 : pose === 'down' ? 14 : 0;
    ctx.fillStyle = '#ffde3b';
    roundRect(ctx, 50, -118 + micLift, 16, 30, 6);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  window.FangStage = {
    drawStageBackground,
    drawBoombox,
    drawPlayer,
    drawOpponent,
  };
})();
