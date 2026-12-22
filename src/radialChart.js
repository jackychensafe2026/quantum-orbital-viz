/**
 * Interactive SVG Radial Probability Distribution Chart
 * Plots P(r) = r^2 |R_{nl}(r)|^2 vs r (in Bohr radii a_0)
 * Marks exact radial nodes (n - l - 1) and supports hover inspection.
 */
(function (global) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function el(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const k in attrs) node.setAttribute(k, attrs[k]);
    }
    return node;
  }

  class RadialChart {
    constructor(container, onSubshellClick) {
      this.container = container;
      this.onSubshellClick = onSubshellClick || null;
      this.data = null;
      this.focusedSubshell = -1;
      this.mode = 'prob'; // 'prob' | 'shell'
      this.W = 360;
      this.H = 152;
      this.pad = { top: 14, right: 14, bottom: 26, left: 32 };
      this._buildBase();
    }

    _buildBase() {
      this.container.innerHTML = '';
      this.svg = el('svg', {
        viewBox: `0 0 ${this.W} ${this.H}`,
        class: 'radial-svg',
        role: 'img',
        'aria-label': '徑向機率分佈圖'
      });

      // Gradient fill under curve
      const defs = el('defs');
      const grad = el('linearGradient', { id: 'radialFillGrad', x1: '0', y1: '0', x2: '0', y2: '1' });
      grad.appendChild(el('stop', { offset: '0%', 'stop-color': '#38bdf8', 'stop-opacity': '0.45' }));
      grad.appendChild(el('stop', { offset: '100%', 'stop-color': '#38bdf8', 'stop-opacity': '0.02' }));
      defs.appendChild(grad);

      const whiteGrad = el('linearGradient', { id: 'radialWhiteGrad', x1: '0', y1: '0', x2: '0', y2: '1' });
      whiteGrad.appendChild(el('stop', { offset: '0%', 'stop-color': '#f8fafc', 'stop-opacity': '0.28' }));
      whiteGrad.appendChild(el('stop', { offset: '100%', 'stop-color': '#f8fafc', 'stop-opacity': '0.02' }));
      defs.appendChild(whiteGrad);

      const negGrad = el('linearGradient', { id: 'radialNegGrad', x1: '0', y1: '0', x2: '0', y2: '1' });
      negGrad.appendChild(el('stop', { offset: '0%', 'stop-color': '#fb7185', 'stop-opacity': '0.04' }));
      negGrad.appendChild(el('stop', { offset: '100%', 'stop-color': '#fb7185', 'stop-opacity': '0.45' }));
      defs.appendChild(negGrad);

      this.svg.appendChild(defs);

      this.gridGroup = el('g', { class: 'chart-grid' });
      this.subshellsGroup = el('g', { class: 'chart-subshells' });
      this.areaPath = el('path', { fill: 'url(#radialFillGrad)' });
      this.negAreaPath = el('path', { fill: 'url(#radialNegGrad)', visibility: 'hidden' });
      this.linePath = el('path', {
        fill: 'none',
        stroke: '#38bdf8',
        'stroke-width': '2',
        'stroke-linejoin': 'round'
      });
      this.nodesGroup = el('g', { class: 'chart-nodes' });
      this.axisGroup = el('g', { class: 'chart-axis' });

      // Hover elements
      this.hoverLine = el('line', {
        stroke: 'rgba(226, 232, 240, 0.45)',
        'stroke-width': '1',
        'stroke-dasharray': '3,3',
        visibility: 'hidden'
      });
      this.hoverDot = el('circle', {
        r: '3.5',
        fill: '#f8fafc',
        stroke: '#38bdf8',
        'stroke-width': '2',
        visibility: 'hidden'
      });
      this.hoverLabel = el('text', {
        fill: '#e2e8f0',
        'font-size': '10',
        'font-family': 'JetBrains Mono, monospace',
        visibility: 'hidden'
      });

      this.overlay = el('rect', {
        x: this.pad.left,
        y: this.pad.top,
        width: this.W - this.pad.left - this.pad.right,
        height: this.H - this.pad.top - this.pad.bottom,
        fill: 'transparent',
        style: 'cursor: crosshair;'
      });

      this.svg.append(
        this.gridGroup,
        this.areaPath,
        this.negAreaPath,
        this.linePath,
        this.nodesGroup,
        this.axisGroup,
        this.hoverLine,
        this.hoverDot,
        this.hoverLabel,
        this.overlay,
        this.subshellsGroup
      );

      this.container.appendChild(this.svg);
      this._bindHover();
    }

    _xScale(r) {
      const plotW = this.W - this.pad.left - this.pad.right;
      return this.pad.left + (r / this.data.rMax) * plotW;
    }

    _yScale(p) {
      const plotH = this.H - this.pad.top - this.pad.bottom;
      return this.pad.top + plotH - (p / this.data.maxP) * plotH;
    }

    _yScaleWave(u) {
      const plotH = this.H - this.pad.top - this.pad.bottom;
      const zeroY = this.pad.top + plotH * 0.5;
      const maxU = this.data.maxAbsU || 1;
      return zeroY - (u / maxU) * (plotH * 0.45);
    }

    _bindHover() {
      const hide = () => {
        this.hoverLine.setAttribute('visibility', 'hidden');
        this.hoverDot.setAttribute('visibility', 'hidden');
        this.hoverLabel.setAttribute('visibility', 'hidden');
      };

      const onMove = (e) => {
        if (!this.data) return;
        const rect = this.svg.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const svgX = ((clientX - rect.left) / rect.width) * this.W;
        const plotW = this.W - this.pad.left - this.pad.right;
        const t = Math.max(0, Math.min(1, (svgX - this.pad.left) / plotW));
        const idx = Math.round(t * (this.data.points.length - 1));
        const pt = this.data.points[idx];
        if (!pt) return;

        const x = this._xScale(pt.r);
        let y;
        if (this.mode === 'wave') {
          const u = pt.r * pt.R;
          y = this._yScaleWave(u);
          const signStr = u >= 0 ? '+' : '−';
          this.hoverLabel.textContent = `r = ${pt.r.toFixed(1)} a₀ (${signStr}${Math.abs(u).toFixed(2)})`;
          this.hoverDot.setAttribute('stroke', u >= 0 ? '#38bdf8' : '#fb7185');
        } else {
          y = this._yScale(pt.P);
          const relP = Math.round((pt.P / this.data.maxP) * 100);
          this.hoverLabel.textContent = `r = ${pt.r.toFixed(1)} a₀ (${relP}%)`;
          this.hoverDot.setAttribute('stroke', this.mode === 'shell' ? '#f8fafc' : '#38bdf8');
        }

        this.hoverLine.setAttribute('x1', x);
        this.hoverLine.setAttribute('x2', x);
        this.hoverLine.setAttribute('y1', this.pad.top);
        this.hoverLine.setAttribute('y2', this.H - this.pad.bottom);
        this.hoverLine.setAttribute('visibility', 'visible');

        this.hoverDot.setAttribute('cx', x);
        this.hoverDot.setAttribute('cy', y);
        this.hoverDot.setAttribute('visibility', 'visible');

        const labelX = x > this.W * 0.54 ? x - 6 : x + 6;
        this.hoverLabel.setAttribute('x', labelX);
        this.hoverLabel.setAttribute('y', Math.max(this.pad.top + 11, y - 8));
        this.hoverLabel.setAttribute('text-anchor', x > this.W * 0.54 ? 'end' : 'start');
        this.hoverLabel.setAttribute('visibility', 'visible');
      };

      this.overlay.addEventListener('mousemove', onMove);
      this.overlay.addEventListener('touchmove', onMove, { passive: true });
      this.overlay.addEventListener('mouseleave', hide);
      this.overlay.addEventListener('touchend', hide);
    }

    update(n, l, showFullShell, focusedSubshell, isComplex) {
      this.focusedSubshell = typeof focusedSubshell === 'number' ? focusedSubshell : -1;
      this.mode = showFullShell ? 'shell' : isComplex ? 'wave' : 'prob';
      this.data = showFullShell
        ? global.HydrogenMath.getFullShellRadialDistribution(n, 260)
        : global.HydrogenMath.getRadialDistribution(n, l, 260);
      const { points, nodes, rMax } = this.data;
      const plotH = this.H - this.pad.top - this.pad.bottom;
      const baseY = this.H - this.pad.bottom;
      const zeroY = this.pad.top + plotH * 0.5;

      this.subshellsGroup.innerHTML = '';

      if (this.mode === 'wave') {
        let maxAbsU = 1e-6;
        for (let i = 0; i < points.length; i++) {
          const absU = Math.abs(points[i].r * points[i].R);
          if (absU > maxAbsU) maxAbsU = absU;
        }
        this.data.maxAbsU = maxAbsU;

        let dLine = '';
        let dPosArea = '';
        let dNegArea = '';
        for (let i = 0; i < points.length; i++) {
          const u = points[i].r * points[i].R;
          const x = this._xScale(points[i].r).toFixed(2);
          const y = this._yScaleWave(u).toFixed(2);
          const yPos = this._yScaleWave(Math.max(0, u)).toFixed(2);
          const yNeg = this._yScaleWave(Math.min(0, u)).toFixed(2);
          dLine += i === 0 ? `M${x},${y}` : ` L${x},${y}`;
          dPosArea += i === 0 ? `M${x},${yPos}` : ` L${x},${yPos}`;
          dNegArea += i === 0 ? `M${x},${yNeg}` : ` L${x},${yNeg}`;
        }
        const xEnd = this._xScale(rMax).toFixed(2);
        const zY = zeroY.toFixed(2);
        dPosArea += ` L${xEnd},${zY} L${this.pad.left},${zY} Z`;
        dNegArea += ` L${xEnd},${zY} L${this.pad.left},${zY} Z`;

        this.linePath.setAttribute('d', dLine);
        this.linePath.setAttribute('stroke', '#e2e8f0');
        this.linePath.setAttribute('stroke-opacity', '0.95');
        this.areaPath.setAttribute('d', dPosArea);
        this.areaPath.setAttribute('fill', 'url(#radialFillGrad)');
        this.areaPath.setAttribute('fill-opacity', '1');
        this.negAreaPath.setAttribute('d', dNegArea);
        this.negAreaPath.setAttribute('visibility', 'visible');
      } else {
        this.negAreaPath.setAttribute('visibility', 'hidden');
        // Build main curve paths for Probability or Full Shell mode
        let dLine = '';
        for (let i = 0; i < points.length; i++) {
          const x = this._xScale(points[i].r).toFixed(2);
          const y = this._yScale(points[i].P).toFixed(2);
          dLine += i === 0 ? `M${x},${y}` : ` L${x},${y}`;
        }
        const dArea = `${dLine} L${this._xScale(rMax).toFixed(2)},${baseY} L${this.pad.left},${baseY} Z`;

        this.linePath.setAttribute('d', dLine);
        this.linePath.setAttribute('stroke', showFullShell ? '#f8fafc' : '#38bdf8');
        this.linePath.setAttribute(
          'stroke-opacity',
          showFullShell && this.focusedSubshell >= 0 ? '0.35' : '1'
        );
        this.areaPath.setAttribute('d', dArea);
        this.areaPath.setAttribute('fill', showFullShell ? 'url(#radialWhiteGrad)' : 'url(#radialFillGrad)');
        this.areaPath.setAttribute(
          'fill-opacity',
          showFullShell && this.focusedSubshell >= 0 ? '0.3' : '1'
        );

        // Render clickable white total-shell curve hit target & colored subshell curves in Full Shell mode
        if (showFullShell) {
          const totalHit = el('path', {
            d: dLine,
            fill: 'none',
            stroke: 'transparent',
            'stroke-width': '13',
            style: 'cursor: pointer;'
          });
          const totalTitle = el('title');
          totalTitle.textContent = '點擊恢復顯示整層總和';
          totalHit.appendChild(totalTitle);
          totalHit.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.onSubshellClick) this.onSubshellClick(-1);
          });
          this.subshellsGroup.appendChild(totalHit);
        }

        if (showFullShell && this.data.subshells) {
          const subColors = ['#fde047', '#38bdf8', '#c084fc', '#34d399', '#fb7185'];
          this.data.subshells.forEach((sub) => {
            let dSub = '';
            for (let i = 0; i < sub.points.length; i++) {
              const sx = this._xScale(sub.points[i].r).toFixed(2);
              const sy = this._yScale(sub.points[i].P).toFixed(2);
              dSub += i === 0 ? `M${sx},${sy}` : ` L${sx},${sy}`;
            }
            const isFocused = this.focusedSubshell === sub.l;
            const isDimmed = this.focusedSubshell >= 0 && !isFocused;
            const col = subColors[sub.l] || '#94a3b8';

            const visPath = el('path', {
              d: dSub,
              fill: 'none',
              stroke: col,
              'stroke-width': isFocused ? '2.4' : '1.45',
              'stroke-dasharray': isFocused ? 'none' : '4,2.5',
              'stroke-opacity': isDimmed ? '0.18' : isFocused ? '1' : '0.82',
              style: 'pointer-events: none; transition: stroke-opacity 0.15s ease;'
            });

            const hitPath = el('path', {
              d: dSub,
              fill: 'none',
              stroke: 'transparent',
              'stroke-width': '13',
              style: 'cursor: pointer;'
            });
            const letter = global.HydrogenMath.SUBSHELL_LETTERS[sub.l] || `l=${sub.l}`;
            const titleEl = el('title');
            titleEl.textContent = `點擊聚焦／取消聚焦 ${n}${letter} 副殼層`;
            hitPath.appendChild(titleEl);
            hitPath.addEventListener('click', (e) => {
              e.stopPropagation();
              if (this.onSubshellClick) this.onSubshellClick(sub.l);
            });

            this.subshellsGroup.appendChild(visPath);
            this.subshellsGroup.appendChild(hitPath);
          });
        }
      }

      // Draw subtle grid & axes
      this.gridGroup.innerHTML = '';
      this.axisGroup.innerHTML = '';

      // Baseline & Y-axis
      this.axisGroup.appendChild(
        el('line', {
          x1: this.pad.left,
          y1: baseY,
          x2: this.W - this.pad.right,
          y2: baseY,
          stroke: 'rgba(148, 163, 184, 0.35)',
          'stroke-width': '1'
        })
      );
      this.axisGroup.appendChild(
        el('line', {
          x1: this.pad.left,
          y1: this.pad.top,
          x2: this.pad.left,
          y2: baseY,
          stroke: 'rgba(148, 163, 184, 0.35)',
          'stroke-width': '1'
        })
      );

      // Horizontal guide lines (zero baseline emphasized in wave mode)
      if (this.mode === 'wave') {
        this.gridGroup.appendChild(
          el('line', {
            x1: this.pad.left,
            y1: zeroY,
            x2: this.W - this.pad.right,
            y2: zeroY,
            stroke: 'rgba(226, 232, 240, 0.36)',
            'stroke-width': '1',
            'stroke-dasharray': '3,3'
          })
        );
        const zeroLbl = el('text', {
          x: this.pad.left - 5,
          y: zeroY + 3,
          fill: '#94a3b8',
          'font-size': '9',
          'text-anchor': 'end',
          'font-family': 'JetBrains Mono, monospace'
        });
        zeroLbl.textContent = '0';
        this.axisGroup.appendChild(zeroLbl);
      } else {
        [0.5, 1.0].forEach((frac) => {
          const gy = this.pad.top + (1 - frac) * (baseY - this.pad.top);
          this.gridGroup.appendChild(
            el('line', {
              x1: this.pad.left,
              y1: gy,
              x2: this.W - this.pad.right,
              y2: gy,
              stroke: 'rgba(148, 163, 184, 0.12)',
              'stroke-dasharray': '3,3'
            })
          );
        });
      }

      // X ticks
      const tickCount = 4;
      for (let i = 0; i <= tickCount; i++) {
        const rVal = (rMax * i) / tickCount;
        const tx = this._xScale(rVal);
        const label = el('text', {
          x: tx,
          y: this.H - 8,
          fill: '#94a3b8',
          'font-size': '10',
          'text-anchor': i === tickCount ? 'end' : i === 0 ? 'start' : 'middle',
          'font-family': 'JetBrains Mono, monospace'
        });
        label.textContent = i === tickCount ? `${Math.round(rVal)} a₀` : `${Math.round(rVal)}`;
        this.axisGroup.appendChild(label);
      }

      // Y label
      const yLabel = el('text', {
        x: 6,
        y: this.pad.top + 8,
        fill: '#94a3b8',
        'font-size': '10',
        'font-family': 'JetBrains Mono, monospace'
      });
      yLabel.textContent = this.mode === 'wave' ? 'u(r)' : 'P(r)';
      this.axisGroup.appendChild(yLabel);

      // Radial node markers
      this.nodesGroup.innerHTML = '';
      const nodeMarkerY = this.mode === 'wave' ? zeroY : baseY;
      nodes.forEach((rNode) => {
        const nx = this._xScale(rNode);
        this.nodesGroup.appendChild(
          el('line', {
            x1: nx,
            y1: this.pad.top + 4,
            x2: nx,
            y2: baseY,
            stroke: 'rgba(251, 191, 36, 0.55)',
            'stroke-width': '1',
            'stroke-dasharray': '2,2'
          })
        );
        this.nodesGroup.appendChild(
          el('circle', {
            cx: nx,
            cy: nodeMarkerY,
            r: '3.6',
            fill: '#fbbf24',
            stroke: '#0f172a',
            'stroke-width': '1.2'
          })
        );
      });
    }
  }

  global.RadialChart = RadialChart;
})(window);
