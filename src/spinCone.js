/**
 * 3D Angular Momentum Precession Cone Canvas Widget
 * Supports two modes:
 *  1) 'spin'    : Electron spin angular momentum S (s = 1/2, m_s = ±1/2, Pauli pair)
 *                 at theta = arccos(±1 / sqrt(3)) ≈ 54.7° / 125.3°
 *  2) 'orbital' : Orbital angular momentum L space quantization (l, m_l)
 *                 |L| = sqrt(l(l+1)) hbar, L_z = m_l hbar, theta = arccos(m_l / sqrt(l(l+1)))
 *                 showing all 2l+1 allowed cones with the active m_l highlighted.
 */
(function (global) {
  'use strict';

  class SpinConeWidget {
    constructor(canvas, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks || {};
      this.mode = 'orbital'; // 'orbital' | 'spin'
      this.ms = 0.5;
      this.pauliPair = false;
      this.l = 1;
      this.m = 0;
      this.showFullShell = false;
      this.hoverK = null;
      this.angle = 0;
      this.zeroAngle = 0;
      this.disposed = false;
      this.lastTime = performance.now();

      this._resize();
      this._bindPointer();
      this._animate();
    }

    _getRingGeometry(theta, R) {
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const zH = R * cosT;
      const rRim = R * sinT;
      const centerRim = this._proj(0, 0, zH);
      const tilt = 0.34;
      return {
        cx: centerRim.x,
        cy: centerRim.y,
        rx: rRim,
        ry: Math.max(4, rRim * Math.sin(tilt))
      };
    }

    _hitTest(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const mx = ((clientX - rect.left) / rect.width) * this.w;
      const my = ((clientY - rect.top) / rect.height) * this.h;
      const R = 52;

      if (this.mode === 'orbital') {
        if (this.l < 1) return null;
        const Lmag = Math.sqrt(this.l * (this.l + 1));
        let bestK = null;
        let bestScore = Infinity;

        for (let k = -this.l; k <= this.l; k++) {
          const theta = Math.acos(k / Lmag);
          const g = this._getRingGeometry(theta, R);
          const dx = mx - g.cx;
          const dy = my - g.cy;
          // Must be horizontally near the ellipse span
          if (Math.abs(dx) > g.rx + 12) continue;
          // Vertical distance to ellipse center (plus ellipse edge distance)
          const dyLimit = Math.max(9, g.ry + 6);
          if (Math.abs(dy) > dyLimit) continue;
          const normDist = Math.abs(dy) + Math.abs(Math.abs(dx) - g.rx) * 0.08;
          if (normDist < bestScore) {
            bestScore = normDist;
            bestK = k;
          }
        }
        return bestK;
      }

      // Spin mode: upper cone (+0.5) vs lower cone (-0.5)
      const origin = this._proj(0, 0, 0);
      const distFromCenter = Math.hypot(mx - origin.x, my - origin.y);
      if (distFromCenter > 64) return null;
      if (my < origin.y - 4) return 0.5;
      if (my > origin.y + 4) return -0.5;
      return null;
    }

    _bindPointer() {
      this._onPointerMove = (e) => {
        const hit = this._hitTest(e.clientX, e.clientY);
        this.hoverK = hit;
        this.canvas.style.cursor = hit !== null ? 'pointer' : 'default';
      };
      this._onPointerLeave = () => {
        this.hoverK = null;
        this.canvas.style.cursor = 'default';
      };
      this._onClick = (e) => {
        const hit = this._hitTest(e.clientX, e.clientY);
        if (hit === null) return;
        if (this.mode === 'orbital') {
          if (typeof this.callbacks.onSelectM === 'function') {
            this.callbacks.onSelectM(hit);
          }
        } else if (typeof this.callbacks.onSelectSpin === 'function') {
          this.callbacks.onSelectSpin(hit);
        }
      };
      this.canvas.addEventListener('mousemove', this._onPointerMove);
      this.canvas.addEventListener('mouseleave', this._onPointerLeave);
      this.canvas.addEventListener('click', this._onClick);
    }

    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = 164;
      const cssH = 164;
      this.w = cssW;
      this.h = cssH;
      this.canvas.width = cssW * dpr;
      this.canvas.height = cssH * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    setMode(mode) {
      this.mode = mode === 'orbital' ? 'orbital' : 'spin';
    }

    setState(ms, pauliPair, l, m, showFullShell) {
      this.ms = ms;
      this.pauliPair = pauliPair;
      if (typeof l === 'number') this.l = l;
      if (typeof m === 'number') this.m = m;
      if (typeof showFullShell === 'boolean') this.showFullShell = showFullShell;
    }

    // Simple 3D orthographic projection with slight downward tilt so cones look unmistakably 3D
    _proj(x, y, z) {
      const cx = this.w * 0.5;
      const cy = this.h * 0.52;
      const tilt = 0.34; // radians (~19.5 deg elevation)
      const sx = cx + x;
      const sy = cy - z * Math.cos(tilt) + y * Math.sin(tilt);
      return { x: sx, y: sy };
    }

    _drawArrow(x1, y1, x2, y2, color, width) {
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      const dx = x2 - x1;
      const dy = y2 - y1;
      const ang = Math.atan2(dy, dx);
      const head = 7.5;

      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(ang - 0.42), y2 - head * Math.sin(ang - 0.42));
      ctx.lineTo(x2 - head * Math.cos(ang + 0.42), y2 - head * Math.sin(ang + 0.42));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    _drawThetaArcAngle(thetaTarget, phi, showLabel) {
      const ctx = this.ctx;
      const rArc = thetaTarget <= Math.PI * 0.55 ? 21 : 16;
      const steps = 22;

      ctx.save();
      ctx.strokeStyle = '#fde047';
      ctx.globalAlpha = 0.92;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * thetaTarget;
        const ax = rArc * Math.sin(t) * Math.cos(phi);
        const ay = rArc * Math.sin(t) * Math.sin(phi);
        const az = rArc * Math.cos(t);
        const p = this._proj(ax, ay, az);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();

      // Subtle filled sector between +Z axis and angular momentum vector
      const origin = this._proj(0, 0, 0);
      ctx.lineTo(origin.x, origin.y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(253, 224, 71, 0.14)';
      ctx.fill();

      if (showLabel) {
        const tMid = thetaTarget * 0.52;
        const rLbl = rArc + 10;
        const lx = rLbl * Math.sin(tMid) * Math.cos(phi);
        const ly = rLbl * Math.sin(tMid) * Math.sin(phi);
        const lz = rLbl * Math.cos(tMid);
        const lp = this._proj(lx, ly, lz);

        ctx.globalAlpha = 1;
        ctx.fillStyle = '#fef08a';
        ctx.font = 'italic 700 12px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('θ', lp.x, lp.y);
      }
      ctx.restore();
    }

    _drawGeneralCone(theta, phi, R, color, fillRgba, drawTheta, drawArrow) {
      const ctx = this.ctx;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const zH = R * cosT;
      const rRim = R * sinT;

      const origin = this._proj(0, 0, 0);
      const centerRim = this._proj(0, 0, zH);
      const tilt = 0.34;
      const rx = rRim;
      const ry = rRim * Math.sin(tilt);

      ctx.save();
      if (Math.abs(cosT) < 1e-4) {
        // Horizontal equatorial disk (m_l = 0, theta = 90°)
        ctx.fillStyle = fillRgba;
        ctx.beginPath();
        ctx.ellipse(centerRim.x, centerRim.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // 1. Translucent 3D cone body
        ctx.fillStyle = fillRgba;
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(centerRim.x - rx, centerRim.y);
        ctx.ellipse(centerRim.x, centerRim.y, rx, ry, 0, Math.PI, 0, cosT > 0);
        ctx.lineTo(origin.x, origin.y);
        ctx.closePath();
        ctx.fill();
      }

      // 2. Cone rim ellipse
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.56;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.ellipse(centerRim.x, centerRim.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();

      // 3. Side generator guidelines (for non-flat cones)
      if (Math.abs(cosT) >= 1e-4) {
        ctx.globalAlpha = 0.26;
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(centerRim.x - rx, centerRim.y);
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(centerRim.x + rx, centerRim.y);
        ctx.stroke();
      }
      ctx.restore();

      if (!drawArrow) {
        // Still mark Z-axis projection dot
        ctx.save();
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.arc(centerRim.x, centerRim.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      // 4. Precessing vector tip
      const vx = rRim * Math.cos(phi);
      const vy = rRim * Math.sin(phi);
      const tip = this._proj(vx, vy, zH);

      // Dashed projection line to Z-axis
      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.55;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(centerRim.x, centerRim.y);
      ctx.stroke();
      ctx.restore();

      // Z-projection dot on Z-axis
      ctx.save();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(centerRim.x, centerRim.y, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Draw 3D theta angle arc between +Z axis and vector
      if (drawTheta) {
        this._drawThetaArcAngle(theta, phi, true);
      }

      // Glowing vector arrow
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      this._drawArrow(origin.x, origin.y, tip.x, tip.y, color, 2.2);
      ctx.restore();
    }

    _drawGhostCone(theta, R, showGenerators, isHovered) {
      const ctx = this.ctx;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const zH = R * cosT;
      const rRim = R * sinT;
      const origin = this._proj(0, 0, 0);
      const centerRim = this._proj(0, 0, zH);
      const tilt = 0.34;
      const rx = rRim;
      const ry = rRim * Math.sin(tilt);

      ctx.save();
      ctx.strokeStyle = isHovered ? 'rgba(226, 232, 240, 0.85)' : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = isHovered ? 1.7 : 0.95;
      ctx.beginPath();
      ctx.ellipse(centerRim.x, centerRim.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();

      if (showGenerators && Math.abs(cosT) >= 1e-4) {
        ctx.strokeStyle = isHovered ? 'rgba(226, 232, 240, 0.35)' : 'rgba(148, 163, 184, 0.13)';
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(centerRim.x - rx, centerRim.y);
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(centerRim.x + rx, centerRim.y);
        ctx.stroke();
      }

      // L_z tick dot on Z-axis
      ctx.fillStyle = isHovered ? '#f8fafc' : 'rgba(148, 163, 184, 0.45)';
      ctx.beginPath();
      ctx.arc(centerRim.x, centerRim.y, isHovered ? 2.6 : 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _drawRingTag(cx, cy, rx, text, accentColor) {
      const ctx = this.ctx;
      ctx.save();
      ctx.font = '600 10px JetBrains Mono, monospace';
      const padX = 5;
      const tw = ctx.measureText(text).width;
      const boxW = tw + padX * 2;
      const boxH = 16;
      // Place tag near right rim, clamped cleanly inside canvas
      const x = Math.min(this.w - boxW - 3, Math.max(3, cx + rx - boxW * 0.45));
      const y = Math.min(this.h - boxH - 3, Math.max(3, cy - boxH * 0.5));

      ctx.fillStyle = 'rgba(10, 16, 30, 0.9)';
      ctx.strokeStyle = accentColor || 'rgba(148, 163, 184, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.rect(x, y, boxW, boxH);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x + boxW * 0.5, y + boxH * 0.5 + 0.5);
      ctx.restore();
    }

    _renderSpinMode() {
      const R = 52;
      const thetaUp = Math.acos(1 / Math.sqrt(3)); // 54.7356°
      const thetaDown = Math.PI - thetaUp;         // 125.2644°

      // Show subtle clickable ghost ring for the inactive spin cone
      if (!this.pauliPair && this.ms > 0) {
        this._drawGhostCone(thetaDown, R, false, this.hoverK === -0.5);
      } else if (!this.pauliPair && this.ms < 0) {
        this._drawGhostCone(thetaUp, R, false, this.hoverK === 0.5);
      }

      if (this.pauliPair) {
        this._drawGeneralCone(thetaDown, -this.angle + Math.PI, R, '#fb7185', 'rgba(251, 113, 133, 0.14)', false, true);
        this._drawGeneralCone(thetaUp, this.angle, R, '#38bdf8', 'rgba(56, 189, 248, 0.14)', true, true);
      } else if (this.ms > 0) {
        this._drawGeneralCone(thetaUp, this.angle, R, '#38bdf8', 'rgba(56, 189, 248, 0.15)', true, true);
      } else {
        this._drawGeneralCone(thetaDown, -this.angle, R, '#fb7185', 'rgba(251, 113, 133, 0.15)', true, true);
      }

      if (this.hoverK === 0.5) {
        const g = this._getRingGeometry(thetaUp, R);
        this._drawRingTag(g.cx, g.cy, g.rx, '↑ +½', '#38bdf8');
      } else if (this.hoverK === -0.5) {
        const g = this._getRingGeometry(thetaDown, R);
        this._drawRingTag(g.cx, g.cy, g.rx, '↓ −½', '#fb7185');
      }
    }

    _renderOrbitalMode() {
      const ctx = this.ctx;
      const origin = this._proj(0, 0, 0);
      const R = 52;
      const l = this.l;

      // Special case: l = 0 (s orbital, zero orbital angular momentum)
      if (l === 0) {
        ctx.save();
        const grad = ctx.createRadialGradient(origin.x, origin.y, 2, origin.x, origin.y, 26);
        grad.addColorStop(0, 'rgba(253, 224, 71, 0.35)');
        grad.addColorStop(1, 'rgba(253, 224, 71, 0.0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(origin.x, origin.y, 26, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(253, 224, 71, 0.45)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(origin.x, origin.y, 20, 0, Math.PI * 2);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.fillStyle = '#fde047';
        ctx.font = '600 11px JetBrains Mono, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('L = 0（球對稱）', origin.x, origin.y + 34);
        ctx.restore();
        return;
      }

      // Subtle dashed outer sphere of radius |L| = sqrt(l(l+1)) hbar
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const Lmag = Math.sqrt(l * (l + 1));

      if (this.showFullShell) {
        // Full-shell / subshell superposition: illuminate all 2l+1 allowed orientations softly (clickable to jump to single m_l)
        for (let k = -l; k <= l; k++) {
          const theta = Math.acos(k / Lmag);
          const isHov = this.hoverK === k;
          const color = isHov ? '#ffffff' : k > 0 ? '#38bdf8' : k < 0 ? '#fb7185' : '#34d399';
          const fill =
            k > 0
              ? `rgba(56, 189, 248, ${isHov ? 0.2 : 0.08})`
              : k < 0
                ? `rgba(251, 113, 133, ${isHov ? 0.2 : 0.08})`
                : `rgba(52, 211, 153, ${isHov ? 0.22 : 0.10})`;
          this._drawGeneralCone(theta, this.angle + k * 0.9, R, color, fill, false, false);
        }
        if (this.hoverK !== null && this.hoverK >= -l && this.hoverK <= l) {
          const hTheta = Math.acos(this.hoverK / Lmag);
          const g = this._getRingGeometry(hTheta, R);
          const mLabel = this.hoverK > 0 ? `+${this.hoverK}` : this.hoverK < 0 ? `−${Math.abs(this.hoverK)}` : '0';
          const tagCol = this.hoverK > 0 ? '#38bdf8' : this.hoverK < 0 ? '#fb7185' : '#34d399';
          this._drawRingTag(g.cx, g.cy, g.rx, `mₗ=${mLabel}`, tagCol);
        }
        return;
      }

      // 1. Draw all inactive allowed cones as subtle clickable ghosts
      const showGens = l <= 2;
      for (let k = -l; k <= l; k++) {
        if (k === this.m) continue;
        const theta = Math.acos(k / Lmag);
        this._drawGhostCone(theta, R, showGens, this.hoverK === k);
      }

      // 2. Draw active m_l cone with precessing vector L & golden theta arc
      const activeTheta = Math.acos(this.m / Lmag);
      const activePhi = this.m > 0 ? this.angle : this.m < 0 ? -this.angle : this.zeroAngle;
      const color = this.m > 0 ? '#38bdf8' : this.m < 0 ? '#fb7185' : '#34d399';
      const fill =
        this.m > 0
          ? 'rgba(56, 189, 248, 0.15)'
          : this.m < 0
            ? 'rgba(251, 113, 133, 0.15)'
            : 'rgba(52, 211, 153, 0.14)';
      this._drawGeneralCone(activeTheta, activePhi, R, color, fill, true, true);

      // 3. Draw hover tag for the hovered m_l ring
      if (this.hoverK !== null && this.hoverK >= -l && this.hoverK <= l) {
        const hTheta = Math.acos(this.hoverK / Lmag);
        const g = this._getRingGeometry(hTheta, R);
        const mLabel = this.hoverK > 0 ? `+${this.hoverK}` : this.hoverK < 0 ? `−${Math.abs(this.hoverK)}` : '0';
        const tagCol = this.hoverK > 0 ? '#38bdf8' : this.hoverK < 0 ? '#fb7185' : '#34d399';
        this._drawRingTag(g.cx, g.cy, g.rx, `mₗ=${mLabel}`, tagCol);
      }
    }

    _render() {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.w, this.h);

      const origin = this._proj(0, 0, 0);
      const zTop = this._proj(0, 0, 56);
      const zBot = this._proj(0, 0, -56);

      // Subtle XY equatorial reference ellipse (skip when orbital m=0 draws its own bright disk)
      if (!(this.mode === 'orbital' && this.l > 0 && this.m === 0 && !this.showFullShell)) {
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(origin.x, origin.y, 44, 44 * Math.sin(0.34), 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Z-axis
      ctx.save();
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(zBot.x, zBot.y);
      ctx.lineTo(zTop.x, zTop.y);
      ctx.stroke();

      ctx.fillStyle = '#93c5fd';
      ctx.font = '600 10px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('+Z', zTop.x, zTop.y - 5);
      ctx.restore();

      if (this.mode === 'orbital') {
        this._renderOrbitalMode();
      } else {
        this._renderSpinMode();
      }

      // Origin dot
      ctx.save();
      ctx.fillStyle = '#f8fafc';
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _animate() {
      if (this.disposed) return;
      requestAnimationFrame(() => this._animate());
      const now = performance.now();
      const dt = Math.min((now - this.lastTime) / 1000, 0.05);
      this.lastTime = now;

      this.angle = (this.angle + dt * 2.1) % (Math.PI * 2);
      this.zeroAngle = (this.zeroAngle + dt * 2.1 * 0.65) % (Math.PI * 2);
      this._render();
    }

    dispose() {
      this.disposed = true;
      if (this._onPointerMove) {
        this.canvas.removeEventListener('mousemove', this._onPointerMove);
        this.canvas.removeEventListener('mouseleave', this._onPointerLeave);
        this.canvas.removeEventListener('click', this._onClick);
      }
    }
  }

  global.SpinConeWidget = SpinConeWidget;
})(window);
