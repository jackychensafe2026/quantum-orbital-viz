/**
 * Main Application Controller
 * Manages quantum number state (n, l, m_l, m_s) with strict physical bounds,
 * Real vs Complex (Donut) orbital mode, cross-section slicing, spin pairing,
 * radial chart updates, and responsive UI interactions.
 */
(function () {
  'use strict';

  const state = {
    n: 2,
    l: 1,
    m: 0,
    ms: 0.5, // +0.5 or -0.5
    pauliPair: false,
    coneMode: 'orbital', // 'orbital' | 'spin'
    isComplex: false,
    showFullShell: false,
    focusedSubshell: -1,
    decomposeSubshell: false,
    visibleMs: [true, true, true, true, true, true, true, true, true],
    displayMode: 'cloud', // 'cloud' | 'iso' | 'both'
    isoProb: 0.90,
    isoOpacity: 1.0,
    isoOpacitySolid: 1.0,
    isoOpacityBoth: 0.30,
    sliceMode: 'none', // 'none' | 'xy' | 'xz' | 'yz'
    showCutawayCloud: false,
    showRadialNodes: false,
    showAngularNodes: false,
    showFormula: false,
    showAxes: true,
    lockScale: true,
    autoRotate: true,
    particleCount: 32000,
    flowMode: 'particles' // 'particles' | 'arrows'
  };

  let scene = null;
  let radialChart = null;
  let spinCone = null;
  let updateTimer = null;

  const $ = (id) => document.getElementById(id);

  function clampQuantumNumbers() {
    state.n = Math.max(1, Math.min(5, state.n));
    state.l = Math.max(0, Math.min(state.n - 1, state.l));
    state.m = Math.max(-state.l, Math.min(state.l, state.m));
  }

  function renderQuantumButtons() {
    // n selector (1..5)
    const nGroup = $('n-buttons');
    nGroup.innerHTML = '';
    for (let v = 1; v <= 5; v++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qn-btn' + (state.n === v ? ' active' : '');
      btn.textContent = String(v);
      btn.addEventListener('click', () => {
        if (state.n === v && !state.showFullShell) return;
        state.n = v;
        state.showFullShell = false;
        state.focusedSubshell = -1;
        clampQuantumNumbers();
        onStateChanged(true);
      });
      nGroup.appendChild(btn);
    }

    // l selector (0..n-1) — un-highlight when showFullShell is active
    const lGroup = $('l-buttons');
    lGroup.innerHTML = '';
    for (let v = 0; v < state.n; v++) {
      const letter = window.HydrogenMath.SUBSHELL_LETTERS[v];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qn-btn' + (!state.showFullShell && state.l === v ? ' active' : '');
      btn.innerHTML = `${v}<span class="qn-sub">(${letter})</span>`;
      btn.addEventListener('click', () => {
        if (state.l === v && !state.showFullShell) return;
        state.l = v;
        state.showFullShell = false;
        state.focusedSubshell = -1;
        clampQuantumNumbers();
        onStateChanged(false);
      });
      lGroup.appendChild(btn);
    }

    // m_l selector (-l..+l) — un-highlight when showFullShell is active
    const mGroup = $('m-buttons');
    mGroup.innerHTML = '';
    for (let v = -state.l; v <= state.l; v++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qn-btn' + (!state.showFullShell && state.m === v ? ' active' : '');
      btn.textContent = v > 0 ? `+${v}` : String(v);
      btn.addEventListener('click', () => {
        if (state.m === v && !state.showFullShell) return;
        state.m = v;
        state.showFullShell = false;
        state.focusedSubshell = -1;
        onStateChanged(false);
      });
      mGroup.appendChild(btn);
    }
  }

  function triggerSpinCardPulse() {
    const card = document.querySelector('.hud-spin-cone');
    if (!card || state.coneMode !== 'spin') return;
    card.classList.remove('pulse-up', 'pulse-down', 'pulse-pair');
    void card.offsetWidth; // restart CSS animation cleanly
    if (state.pauliPair) card.classList.add('pulse-pair');
    else if (state.ms > 0) card.classList.add('pulse-up');
    else card.classList.add('pulse-down');
  }

  function updateSpinUI(triggerPulse) {
    const upBtn = $('spin-up-btn');
    const downBtn = $('spin-down-btn');
    const pairBtn = $('pauli-pair-btn');
    const hudSpin = $('hud-spin');
    const coneReadout = $('spin-cone-readout');
    const spinControls = $('spin-cone-controls');
    const spinMagNote = $('spin-magnetic-note');
    const orbitalMeta = $('orbital-cone-meta');
    const tabSpin = $('cone-tab-spin');
    const tabOrbital = $('cone-tab-orbital');

    const activeL = state.showFullShell && state.focusedSubshell >= 0 ? state.focusedSubshell : state.l;

    if (spinCone) {
      spinCone.setMode(state.coneMode);
      spinCone.setState(state.ms, state.pauliPair, activeL, state.m, state.showFullShell);
    }

    if (scene) {
      scene.setSpinVisual(state.coneMode === 'spin', state.ms, state.pauliPair, !!triggerPulse);
    }
    if (triggerPulse) {
      triggerSpinCardPulse();
    }

    if (tabSpin && tabOrbital) {
      tabSpin.classList.toggle('active', state.coneMode === 'spin');
      tabOrbital.classList.toggle('active', state.coneMode === 'orbital');
    }
    if (spinControls) spinControls.style.display = state.coneMode === 'spin' ? 'flex' : 'none';
    if (spinMagNote) spinMagNote.style.display = state.coneMode === 'spin' ? 'block' : 'none';
    if (orbitalMeta) orbitalMeta.style.display = state.coneMode === 'orbital' ? 'block' : 'none';

    upBtn.classList.toggle('active', !state.pauliPair && state.ms > 0);
    downBtn.classList.toggle('active', !state.pauliPair && state.ms < 0);
    pairBtn.classList.toggle('active', state.pauliPair);

    // Top-left HUD spin badge appears only when the Spin tab is open
    if (state.coneMode === 'spin') {
      hudSpin.style.display = 'flex';
      if (state.pauliPair) {
        hudSpin.innerHTML = `<span class="spin-badge up">↑ +½</span><span class="spin-badge down">↓ −½</span>`;
      } else if (state.ms > 0) {
        hudSpin.innerHTML = `<span class="spin-badge up">↑ m<sub>s</sub> = +½</span>`;
      } else {
        hudSpin.innerHTML = `<span class="spin-badge down">↓ m<sub>s</sub> = −½</span>`;
      }
    } else {
      hudSpin.style.display = 'none';
    }

    if (!coneReadout) return;

    if (state.coneMode === 'spin') {
      if (state.pauliPair) {
        coneReadout.innerHTML = 'S<sub>z</sub> = ±½ℏ（包立配對）';
        coneReadout.style.color = '#34d399';
        if (spinMagNote) spinMagNote.textContent = '包立配對 · 自旋磁矩抵消（抗磁性）';
      } else if (state.ms > 0) {
        coneReadout.innerHTML = 'S<sub>z</sub> = +½ℏ · θ = 54.7°';
        coneReadout.style.color = '#38bdf8';
        if (spinMagNote) spinMagNote.textContent = '未成對電子 · 具淨磁矩（順磁性）';
      } else {
        coneReadout.innerHTML = 'S<sub>z</sub> = −½ℏ · θ = 125.3°';
        coneReadout.style.color = '#fb7185';
        if (spinMagNote) spinMagNote.textContent = '未成對電子 · 具淨磁矩（順磁性）';
      }
    } else {
      // Orbital angular momentum space-quantization readout
      if (activeL === 0) {
        coneReadout.innerHTML = 'L<sub>z</sub> = 0 · 無進動錐';
        coneReadout.style.color = '#fde047';
        if (orbitalMeta) orbitalMeta.innerHTML = '|L| = 0 · s 軌域無角動量';
      } else if (state.showFullShell) {
        const radVal = activeL * (activeL + 1);
        const letter = window.HydrogenMath.SUBSHELL_LETTERS[activeL];
        coneReadout.innerHTML = `全部 ${2 * activeL + 1} 個 m<sub>l</sub> 取向疊加`;
        coneReadout.style.color = '#f8fafc';
        if (orbitalMeta) {
          orbitalMeta.innerHTML = `${state.n}${letter} 副殼層 · |L| = √${radVal}ℏ`;
        }
      } else {
        const Lmag = Math.sqrt(activeL * (activeL + 1));
        const thetaDeg = (Math.acos(state.m / Lmag) * 180) / Math.PI;
        const mStr = state.m > 0 ? `+${state.m}` : state.m < 0 ? `−${Math.abs(state.m)}` : '0';
        const radVal = activeL * (activeL + 1);
        coneReadout.innerHTML = `L<sub>z</sub> = ${mStr}ℏ · θ = ${thetaDeg.toFixed(1)}°`;
        coneReadout.style.color = state.m > 0 ? '#38bdf8' : state.m < 0 ? '#fb7185' : '#34d399';
        if (orbitalMeta) {
          orbitalMeta.innerHTML = `|L| = √${radVal}ℏ · 共 ${2 * activeL + 1} 個空間取向`;
        }
      }
    }
  }

  function updateInfoPanel() {
    const { n, l, m, ms, pauliPair, isComplex, showFullShell, sliceMode } = state;
    const radialNodes = n - l - 1;
    const angularNodes = l;
    const totalNodes = n - 1;

    if (showFullShell) {
      $('hud-orbital-name').innerHTML = `n=${n} <sub>全部軌域</sub>`;
      $('hud-tuple').textContent = `第 ${n} 殼層共 ${n * n} 個軌域疊加（最多容納 ${2 * n * n} 個電子）`;
    } else {
      const orbitalHTML = window.HydrogenMath.getOrbitalNameHTML(n, l, m, isComplex);
      $('hud-orbital-name').innerHTML = orbitalHTML;

      const mStr = m > 0 ? `+${m}` : String(m);
      if (state.coneMode === 'spin') {
        const msStr = pauliPair ? '±½' : ms > 0 ? '+½' : '−½';
        $('hud-tuple').textContent = `(n=${n}, l=${l}, mₗ=${mStr}, mₛ=${msStr})`;
      } else {
        $('hud-tuple').textContent = `(n=${n}, l=${l}, mₗ=${mStr})`;
      }
    }

    $('stat-total-nodes').textContent = showFullShell ? '—' : String(totalNodes);
    $('stat-radial-nodes').textContent = showFullShell ? '—' : String(radialNodes);
    $('stat-angular-nodes').textContent = showFullShell ? '—' : String(angularNodes);
    $('stat-degeneracy').textContent = String(n * n);

    const radialBtn = $('radial-nodes-btn');
    const angularBtn = $('angular-nodes-btn');
    if (radialBtn && angularBtn) {
      radialBtn.disabled = showFullShell;
      angularBtn.disabled = showFullShell;
      if (showFullShell) {
        state.showRadialNodes = false;
        state.showAngularNodes = false;
        if (scene) {
          scene.setShowRadialNodes(false);
          scene.setShowAngularNodes(false);
        }
      }
      radialBtn.classList.toggle('active', !showFullShell && state.showRadialNodes);
      angularBtn.classList.toggle('active', !showFullShell && state.showAngularNodes);
      $('radial-nodes-tag').textContent = showFullShell
        ? '全層無節面'
        : state.showRadialNodes
          ? '已高亮'
          : '顯示球面';
      $('angular-nodes-tag').textContent = showFullShell
        ? '全層無節面'
        : state.showAngularNodes
          ? '已高亮'
          : '顯示節面';
    }

    const fullShellBtn = $('full-shell-btn');
    if (fullShellBtn) {
      fullShellBtn.classList.toggle('active', showFullShell);
      $('full-shell-tag').textContent = showFullShell ? '已全部顯示' : '全部顯示';
    }

    if (showFullShell) {
      if (state.focusedSubshell >= 1 && state.decomposeSubshell) {
        const subL = state.focusedSubshell;
        const letter = window.HydrogenMath.SUBSHELL_LETTERS[subL];
        $('physics-tip-text').innerHTML = `已將 <strong>${n}${letter}</strong> 拆解為 ${2 * subL + 1} 個個別著色的軌域（可點擊左下角各軌域色標單獨開關），直觀觀察它們如何互補組合成球對稱殼層！`;
      } else {
        $('physics-tip-text').innerHTML = `昂瑟爾德定理（Unsöld's Theorem）：將第 ${n} 殼層全部 ${n * n} 個軌域（${window.HydrogenMath.SUBSHELL_LETTERS.slice(0, n).join(' + ')}）同時疊加後，角向波瓣彼此補足，整體呈現完美的球對稱電子殼層！切換 n 或 l 可返回單一軌域。`;
      }
    } else {
      $('physics-tip-text').innerHTML = window.HydrogenMath.getPhysicsTip(
        n,
        l,
        m,
        isComplex,
        sliceMode
      );
    }

    // Legend swap for Full Shell vs Real vs Complex
    $('legend-real').style.display = !showFullShell && !isComplex ? 'flex' : 'none';
    $('legend-complex').style.display = !showFullShell && isComplex ? 'flex' : 'none';
    const shellLegend = $('legend-shell');
    shellLegend.style.display = showFullShell ? 'flex' : 'none';
    if (showFullShell) {
      shellLegend.innerHTML = '';
      for (let subL = 0; subL < n; subL++) {
        const letter = window.HydrogenMath.SUBSHELL_LETTERS[subL];
        const chip = document.createElement('button');
        chip.type = 'button';
        const isFocused = state.focusedSubshell === subL;
        const isDimmed = state.focusedSubshell >= 0 && !isFocused;
        chip.className = 'shell-chip' + (isFocused ? ' active' : isDimmed ? ' dimmed' : '');
        chip.innerHTML = `<i class="dot dot-${letter}"></i>${n}${letter}`;
        chip.setAttribute('data-tip', `點擊聚焦／取消聚焦 ${n}${letter} 副殼層`);
        chip.addEventListener('click', () => toggleFocusedSubshell(subL));
        shellLegend.appendChild(chip);
      }
      if (state.focusedSubshell >= 1) {
        const decompBtn = document.createElement('button');
        decompBtn.type = 'button';
        decompBtn.className = 'decompose-toggle-chip' + (state.decomposeSubshell ? ' active' : '');
        const fLetter = window.HydrogenMath.SUBSHELL_LETTERS[state.focusedSubshell];
        decompBtn.textContent = state.decomposeSubshell ? '✓ 已拆解染色' : '🎨 拆解染色';
        decompBtn.setAttribute(
          'data-tip',
          `將 ${n}${fLetter} 拆解成個別方向軌域並各自染色（例如 p<sub>x</sub>, p<sub>y</sub>, p<sub>z</sub>），方便觀察它們如何拼成球殼。`
        );
        decompBtn.addEventListener('click', () => {
          state.decomposeSubshell = !state.decomposeSubshell;
          if (state.decomposeSubshell) {
            state.visibleMs = [true, true, true, true, true, true, true, true, true];
          }
          scene.setDecomposeSubshell(state.decomposeSubshell, state.visibleMs);
          updateInfoPanel();
        });
        shellLegend.appendChild(decompBtn);
      }
    }

    // Decomposed individual orbital color chips (e.g. p_y, p_z, p_x)
    const decompLegend = $('legend-decompose');
    if (decompLegend) {
      const showDecomp = showFullShell && state.focusedSubshell >= 1 && state.decomposeSubshell;
      decompLegend.style.display = showDecomp ? 'flex' : 'none';
      if (showDecomp) {
        decompLegend.innerHTML = '';
        const subL = state.focusedSubshell;
        const cols = window.OrbitalScene.getDecomposeColorsHex(subL);
        for (let mIdx = 0; mIdx < 2 * subL + 1; mIdx++) {
          const mVal = mIdx - subL;
          const orbChip = document.createElement('button');
          orbChip.type = 'button';
          const isOn = !!state.visibleMs[mIdx];
          orbChip.className = 'decomp-orb-chip' + (isOn ? '' : ' off');
          const hexStr = '#' + (cols[mIdx] || 0x38bdf8).toString(16).padStart(6, '0');
          const orbName = window.HydrogenMath.getOrbitalNameHTML(n, subL, mVal, false);
          orbChip.innerHTML = `<i class="dot" style="background:${hexStr};box-shadow:0 0 6px ${hexStr};"></i>${orbName}`;
          orbChip.setAttribute('data-tip', `點擊顯示／隱藏 ${orbName}`);
          orbChip.addEventListener('click', () => {
            const activeCount = state.visibleMs.slice(0, 2 * subL + 1).filter(Boolean).length;
            if (isOn && activeCount <= 1) return; // keep at least 1 orbital visible
            state.visibleMs[mIdx] = !state.visibleMs[mIdx];
            scene.setDecomposeSubshell(true, state.visibleMs);
            updateInfoPanel();
          });
          decompLegend.appendChild(orbChip);
        }
      }
    }

    // Radial chart title & caption swap
    const chartTitle = $('radial-chart-title');
    const chartLegend = $('radial-chart-legend');
    if (chartTitle && chartLegend) {
      if (showFullShell) {
        chartTitle.innerHTML = `第 ${n} 殼層總分佈 P<sub>${n}</sub>(r) = Σ(2l+1)r²|R<sub>${n}l</sub>|²`;
        chartLegend.className = '';
        chartLegend.style.color = '#f8fafc';
        chartLegend.textContent =
          state.focusedSubshell >= 0
            ? `已聚焦 ${n}${window.HydrogenMath.SUBSHELL_LETTERS[state.focusedSubshell]}（再點取消）`
            : '白線 = 總和 · 點擊虛線聚焦副殼層';
      } else if (isComplex) {
        chartTitle.innerHTML = '徑向波函數 u<sub>nl</sub>(r) = r R<sub>nl</sub>(r)';
        chartLegend.className = 'node-dot-legend';
        chartLegend.style.color = '';
        chartLegend.textContent = '青正 / 橘負 · 黃點 = 節點';
      } else {
        chartTitle.innerHTML = '徑向機率分佈 P(r) = 4πr²|R<sub>nl</sub>(r)|²';
        chartLegend.className = 'node-dot-legend';
        chartLegend.style.color = '';
        chartLegend.textContent = '黃點 = 徑向節點';
      }
    }

    // Mode segmented buttons
    $('mode-real-btn').classList.toggle('active', !isComplex);
    $('mode-complex-btn').classList.toggle('active', isComplex);

    // Complex flow presentation toggle chip inside bottom-left legend pill
    const flowToggleBtn = $('flow-stream-toggle');
    if (flowToggleBtn) {
      flowToggleBtn.classList.toggle('active', state.flowMode === 'arrows');
    }

    // Sync Common Orbitals preset highlight
    document.querySelectorAll('.preset-btn').forEach((btn) => {
      const pn = Number(btn.getAttribute('data-n'));
      const pl = Number(btn.getAttribute('data-l'));
      const pm = Number(btn.getAttribute('data-m'));
      const isMatch = !showFullShell && !isComplex && n === pn && l === pl && m === pm;
      btn.classList.toggle('active', isMatch);
    });

    // Display mode buttons (cloud / iso / both)
    document.querySelectorAll('[data-display]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-display') === state.displayMode);
    });
    const isoRow = $('iso-slider-row');
    if (isoRow) {
      isoRow.style.display = state.displayMode !== 'cloud' && sliceMode === 'none' ? 'flex' : 'none';
    }
    const isoOpacityRow = $('iso-opacity-row');
    if (isoOpacityRow) {
      isoOpacityRow.style.display = state.displayMode !== 'cloud' && sliceMode === 'none' ? 'flex' : 'none';
    }
    const densityRow = $('density-slider-row');
    if (densityRow) {
      const showCloudControls =
        sliceMode === 'none' ? state.displayMode !== 'iso' : state.showCutawayCloud;
      densityRow.style.display = showCloudControls ? 'flex' : 'none';
    }

    // Slice segmented buttons
    document.querySelectorAll('[data-slice]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-slice') === sliceMode);
    });

    const cutawayRow = $('cutaway-toggle-row');
    if (cutawayRow) {
      cutawayRow.style.display = sliceMode === 'none' ? 'none' : 'flex';
    }

    // Formula popover content sync
    const formulaPop = $('formula-popover');
    const formulaBody = $('formula-popover-body');
    if (formulaPop && formulaBody) {
      formulaPop.style.display = state.showFormula ? 'flex' : 'none';
      if (state.showFormula) {
        formulaBody.innerHTML = window.HydrogenMath.getFormulaHTML(
          n,
          l,
          m,
          isComplex,
          showFullShell
        );
      }
    }

    // Nodal plane notice badge
    const nodalBadge = $('nodal-plane-badge');
    if (nodalBadge && scene) {
      nodalBadge.classList.toggle('visible', sliceMode !== 'none' && Boolean(scene.isCurrentSliceNodal));
    }
  }

  function scheduleOrbitalRender(adjustCamera) {
    const loader = $('canvas-loading');
    loader.classList.add('visible');

    if (updateTimer) cancelAnimationFrame(updateTimer);
    // Double RAF ensures the loading badge paints before sampling runs
    updateTimer = requestAnimationFrame(() => {
      updateTimer = requestAnimationFrame(() => {
        scene.updateOrbital(
          {
            n: state.n,
            l: state.l,
            m: state.m,
            isComplex: state.isComplex,
            showFullShell: state.showFullShell,
            focusedSubshell: state.focusedSubshell,
            displayMode: state.displayMode,
            isoProb: state.isoProb,
            sliceMode: state.sliceMode,
            particleCount: state.particleCount,
            flowMode: state.flowMode
          },
          adjustCamera
        );
        const nodalBadge = $('nodal-plane-badge');
        if (nodalBadge) {
          nodalBadge.classList.toggle(
            'visible',
            state.sliceMode !== 'none' && Boolean(scene.isCurrentSliceNodal)
          );
        }
        loader.classList.remove('visible');
      });
    });
  }

  function toggleFocusedSubshell(subL) {
    if (!state.showFullShell) return;
    const nextFocus = subL < 0 ? -1 : state.focusedSubshell === subL ? -1 : subL;
    state.focusedSubshell = nextFocus;
    if (nextFocus < 1) {
      state.decomposeSubshell = false;
      state.visibleMs = [true, true, true, true, true, true, true, true, true];
      scene.setDecomposeSubshell(false, state.visibleMs);
    } else if (state.decomposeSubshell) {
      state.visibleMs = [true, true, true, true, true, true, true, true, true];
      scene.setDecomposeSubshell(true, state.visibleMs);
    }
    scene.setFocusedSubshell(state.focusedSubshell);
    updateSpinUI();
    updateInfoPanel();
    radialChart.update(state.n, state.l, state.showFullShell, state.focusedSubshell, state.isComplex);
  }

  function onStateChanged(adjustCamera) {
    if (!state.showFullShell) {
      state.decomposeSubshell = false;
      state.visibleMs = [true, true, true, true, true, true, true, true, true];
      if (scene) scene.setDecomposeSubshell(false, state.visibleMs);
    }
    renderQuantumButtons();
    updateSpinUI();
    updateInfoPanel();
    radialChart.update(state.n, state.l, state.showFullShell, state.focusedSubshell, state.isComplex);
    scheduleOrbitalRender(adjustCamera);
  }

  function bindStaticControls() {
    // Precession cone mode tabs (Spin vs Orbital angular momentum)
    const tabSpin = $('cone-tab-spin');
    const tabOrbital = $('cone-tab-orbital');
    if (tabSpin && tabOrbital) {
      tabSpin.addEventListener('click', () => {
        if (state.coneMode === 'spin') return;
        state.coneMode = 'spin';
        updateSpinUI(true);
        updateInfoPanel();
      });
      tabOrbital.addEventListener('click', () => {
        if (state.coneMode === 'orbital') return;
        state.coneMode = 'orbital';
        updateSpinUI(false);
        updateInfoPanel();
      });
    }

    // Spin controls
    $('spin-up-btn').addEventListener('click', () => {
      state.pauliPair = false;
      state.ms = 0.5;
      updateSpinUI(true);
      updateInfoPanel();
    });
    $('spin-down-btn').addEventListener('click', () => {
      state.pauliPair = false;
      state.ms = -0.5;
      updateSpinUI(true);
      updateInfoPanel();
    });
    $('pauli-pair-btn').addEventListener('click', () => {
      state.pauliPair = !state.pauliPair;
      updateSpinUI(true);
      updateInfoPanel();
    });

    // Real vs Complex (Donut) toggle
    $('mode-real-btn').addEventListener('click', () => {
      if (!state.isComplex && !state.showFullShell) return;
      state.isComplex = false;
      state.showFullShell = false;
      state.focusedSubshell = -1;
      onStateChanged(false);
    });
    $('mode-complex-btn').addEventListener('click', () => {
      if (state.isComplex && !state.showFullShell) return;
      state.isComplex = true;
      state.showFullShell = false;
      state.focusedSubshell = -1;
      if (state.flowMode === 'arrows' && state.autoRotate) {
        state.autoRotate = false;
        if (scene) scene.setAutoRotate(false);
        const autoBtn = $('auto-rotate-btn');
        if (autoBtn) autoBtn.classList.remove('active');
      }
      onStateChanged(false);
    });

    // Complex probability current flow toggle chip (particles vs curved streamlines)
    const flowToggleBtn = $('flow-stream-toggle');
    if (flowToggleBtn) {
      flowToggleBtn.addEventListener('click', () => {
        const nextMode = state.flowMode === 'arrows' ? 'particles' : 'arrows';
        state.flowMode = nextMode;
        if (nextMode === 'arrows' && state.autoRotate) {
          state.autoRotate = false;
          if (scene) scene.setAutoRotate(false);
          const autoBtn = $('auto-rotate-btn');
          if (autoBtn) autoBtn.classList.remove('active');
        }
        if (scene) scene.setFlowMode(nextMode);
        updateInfoPanel();
      });
    }

    // 3D display mode selector (cloud / iso / both)
    document.querySelectorAll('[data-display]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-display');
        if (state.displayMode === mode) return;
        state.displayMode = mode;
        if (state.sliceMode !== 'none' && mode !== 'cloud') {
          state.sliceMode = 'none';
          scene.setSliceMode('none');
        }
        // Restore each mode's remembered opacity (preserving any custom slider adjustment)
        if (mode === 'iso' || mode === 'both') {
          const rememberedOp = mode === 'both' ? state.isoOpacityBoth : state.isoOpacitySolid;
          state.isoOpacity = rememberedOp;
          const opSlider = $('iso-opacity-slider');
          const opLabel = $('iso-opacity-value');
          if (opSlider) opSlider.value = String(Math.round(rememberedOp * 100));
          if (opLabel) opLabel.textContent = `${Math.round(rememberedOp * 100)}%`;
          scene.setIsoOpacity(rememberedOp);
        }
        scene.setDisplayMode(mode);
        updateInfoPanel();
      });
    });

    // Isosurface enclosed probability slider (30% ~ 95%, default 90% textbook boundary)
    const isoSlider = $('iso-slider');
    const isoLabel = $('iso-value');
    if (isoSlider) {
      isoSlider.addEventListener('input', () => {
        const pct = Number(isoSlider.value);
        state.isoProb = pct / 100;
        isoLabel.textContent = `${pct}%`;
        scene.setIsoProb(state.isoProb);
      });
    }

    // Isosurface opacity slider (10% ~ 100%, instant 60fps shader update)
    const isoOpacitySlider = $('iso-opacity-slider');
    const isoOpacityLabel = $('iso-opacity-value');
    if (isoOpacitySlider) {
      isoOpacitySlider.addEventListener('input', () => {
        const pct = Number(isoOpacitySlider.value);
        state.isoOpacity = pct / 100;
        if (state.displayMode === 'both') state.isoOpacityBoth = state.isoOpacity;
        else if (state.displayMode === 'iso') state.isoOpacitySolid = state.isoOpacity;
        if (isoOpacityLabel) isoOpacityLabel.textContent = `${pct}%`;
        scene.setIsoOpacity(state.isoOpacity);
      });
    }

    // Cross-section slice selector
    document.querySelectorAll('[data-slice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-slice');
        if (state.sliceMode === mode) return;
        state.sliceMode = mode;
        if (mode !== 'none' && state.displayMode === 'iso') {
          state.displayMode = 'cloud';
          scene.setDisplayMode('cloud');
        }
        scene.setSliceMode(mode);
        updateInfoPanel();
      });
    });

    // Radial & Angular 3D nodal surface toggles
    const radialBtn = $('radial-nodes-btn');
    const angularBtn = $('angular-nodes-btn');
    if (radialBtn) {
      radialBtn.addEventListener('click', () => {
        if (state.showFullShell) return;
        state.showRadialNodes = !state.showRadialNodes;
        scene.setShowRadialNodes(state.showRadialNodes);
        radialBtn.classList.toggle('active', state.showRadialNodes);
        $('radial-nodes-tag').textContent = state.showRadialNodes ? '已高亮' : '顯示球面';
      });
    }
    if (angularBtn) {
      angularBtn.addEventListener('click', () => {
        if (state.showFullShell) return;
        state.showAngularNodes = !state.showAngularNodes;
        scene.setShowAngularNodes(state.showAngularNodes);
        angularBtn.classList.toggle('active', state.showAngularNodes);
        $('angular-nodes-tag').textContent = state.showAngularNodes ? '已高亮' : '顯示節面';
      });
    }

    const fullShellBtn = $('full-shell-btn');
    if (fullShellBtn) {
      fullShellBtn.addEventListener('click', () => {
        state.showFullShell = !state.showFullShell;
        state.focusedSubshell = -1;
        if (state.showFullShell && state.isComplex) {
          state.isComplex = false;
        }
        onStateChanged(false);
      });
    }

    // Cutaway 3D cloud checkbox
    const cutawayCheckbox = $('cutaway-cloud-checkbox');
    if (cutawayCheckbox) {
      cutawayCheckbox.addEventListener('change', () => {
        state.showCutawayCloud = cutawayCheckbox.checked;
        scene.setShowCutawayCloud(state.showCutawayCloud);
        updateInfoPanel();
      });
    }

    // True-scale camera lock toggle
    const lockScaleBtn = $('lock-scale-btn');
    if (lockScaleBtn) {
      lockScaleBtn.addEventListener('click', () => {
        state.lockScale = !state.lockScale;
        scene.setLockScale(state.lockScale);
        lockScaleBtn.classList.toggle('active', state.lockScale);
      });
    }

    // Common Orbitals preset mini-window & collapse toggle
    const presetCard = $('preset-card');
    const presetCollapseBtn = $('preset-collapse-btn');
    if (presetCard && presetCollapseBtn) {
      // Start collapsed on narrow mobile screens so 3D canvas stays roomy
      if (window.innerWidth <= 640) {
        presetCard.classList.add('collapsed');
        presetCollapseBtn.textContent = '展開 ＋';
        presetCollapseBtn.setAttribute('aria-expanded', 'false');
      }
      presetCollapseBtn.addEventListener('click', () => {
        const isCollapsed = presetCard.classList.toggle('collapsed');
        presetCollapseBtn.textContent = isCollapsed ? '展開 ＋' : '收起 −';
        presetCollapseBtn.setAttribute('aria-expanded', String(!isCollapsed));
      });
    }

    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.n = Number(btn.getAttribute('data-n'));
        state.l = Number(btn.getAttribute('data-l'));
        state.m = Number(btn.getAttribute('data-m'));
        state.isComplex = false;
        state.showFullShell = false;
        state.focusedSubshell = -1;
        clampQuantumNumbers();
        onStateChanged(true);
      });
    });

    // Auto-rotate toggle
    $('auto-rotate-btn').addEventListener('click', () => {
      state.autoRotate = !state.autoRotate;
      scene.setAutoRotate(state.autoRotate);
      $('auto-rotate-btn').classList.toggle('active', state.autoRotate);
    });

    // Axes toggle
    $('axes-toggle-btn').addEventListener('click', () => {
      state.showAxes = !state.showAxes;
      scene.setShowAxes(state.showAxes);
      $('axes-toggle-btn').classList.toggle('active', state.showAxes);
    });

    // Reset camera
    $('reset-view-btn').addEventListener('click', () => {
      scene.fitCameraToOrbital(true);
    });

    // Particle density slider — instant 60fps real-time update via drawRange
    const densitySlider = $('density-slider');
    const densityLabel = $('density-value');
    densitySlider.addEventListener('input', () => {
      const count = Number(densitySlider.value);
      state.particleCount = count;
      densityLabel.textContent = `${(count / 1000).toFixed(0)}k`;
      scene.setParticleCount(count);
    });

    // Formula popover toggle
    const formulaToggle = $('radial-formula-toggle');
    const formulaClose = $('formula-close-btn');
    if (formulaToggle) {
      formulaToggle.addEventListener('click', () => {
        state.showFormula = !state.showFormula;
        updateInfoPanel();
      });
    }
    if (formulaClose) {
      formulaClose.addEventListener('click', () => {
        state.showFormula = false;
        updateInfoPanel();
      });
    }

    // Ask student's own Gemini button
    const geminiBtn = $('ask-gemini-btn');
    const geminiToast = $('gemini-toast');
    if (geminiBtn) {
      geminiBtn.addEventListener('click', () => {
        const { n, l, m, ms, pauliPair, isComplex, showFullShell, focusedSubshell, coneMode } = state;
        let promptText;
        if (showFullShell) {
          const focusNote =
            focusedSubshell >= 0
              ? `，並聚焦觀察其中的 ${n}${window.HydrogenMath.SUBSHELL_LETTERS[focusedSubshell]} 副殼層`
              : `（包含 ${window.HydrogenMath.SUBSHELL_LETTERS.slice(0, n).join(', ')} 全部 ${n * n} 個軌域疊加）`;
          promptText = `我正在使用量子數 3D 互動網頁學習原子軌域，目前正在觀察：主量子數 n=${n} 的「全殼層疊加模式」${focusNote}。請用淺顯易懂的方式幫我解釋昂瑟爾德定理（Unsöld's Theorem）為什麼會讓整層軌域相加變成球對稱、同殼層不同副殼層的半徑差異，並出 1 題選擇題讓我練習！`;
        } else {
          const letter = window.HydrogenMath.SUBSHELL_LETTERS[l] || `l=${l}`;
          const mStr = m > 0 ? `+${m}` : String(m);
          const spinPart =
            coneMode === 'spin'
              ? `, m_s=${pauliPair ? '+1/2 與 -1/2（包立配對）' : ms > 0 ? '+1/2' : '-1/2'}`
              : '';
          const modeStr = isComplex ? '複數軌域（環狀機率流／甜甜圈）' : '實軌域（課本駐波）';
          promptText = `我正在使用量子數 3D 互動網頁學習原子軌域，目前正在觀察：n=${n}, l=${l} (${letter} 軌域), m_l=${mStr}${spinPart}，模式為「${modeStr}」，共有 ${n - 1} 個節點（徑向節點 ${n - l - 1} 個、角節點 ${l} 個）。請用淺顯易懂的方式幫我解釋這個軌域的形狀、節點與物理意義，並出 1 題選擇題讓我練習！`;
        }

        const showCopiedToast = () => {
          if (geminiToast) {
            geminiToast.textContent = '✓ 已複製目前軌域提問！請在 Gemini 對話框按 Ctrl+V（⌘+V）貼上發問';
            setTimeout(() => { geminiToast.textContent = ''; }, 6000);
          }
        };

        const fallbackCopy = (text) => {
          try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            if (document.execCommand('copy')) showCopiedToast();
            document.body.removeChild(ta);
          } catch (_) {}
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(promptText).then(showCopiedToast, () => fallbackCopy(promptText));
        } else {
          fallbackCopy(promptText);
        }

        window.open('https://gemini.google.com/app', '_blank', 'noopener,noreferrer');
      });
    }

    // Mobile drawer toggle
    const panel = $('control-panel');
    const mobileToggle = $('mobile-panel-toggle');
    const setMobilePanelOpen = (open) => {
      panel.classList.toggle('mobile-open', open);
      mobileToggle.textContent = open ? '✕ 關閉控制面板' : '⚙ 開啟量子數面板';
      if (scene) {
        const sheetW = open ? (panel.getBoundingClientRect().width || window.innerWidth * 0.70) : 0;
        scene.setMobileSheetOpen(open, sheetW);
      }
    };

    mobileToggle.addEventListener('click', () => {
      setMobilePanelOpen(!panel.classList.contains('mobile-open'));
    });

    // Close mobile drawer when tapping outside (ignore drag-rotations on the 3D canvas)
    let downX = 0;
    let downY = 0;
    let downOutside = false;
    document.addEventListener('pointerdown', (e) => {
      if (!panel.classList.contains('mobile-open')) {
        downOutside = false;
        return;
      }
      if (panel.contains(e.target) || mobileToggle.contains(e.target)) {
        downOutside = false;
        return;
      }
      downOutside = true;
      downX = e.clientX;
      downY = e.clientY;
    });
    document.addEventListener('pointerup', (e) => {
      if (!downOutside) return;
      downOutside = false;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) < 8) {
        setMobilePanelOpen(false);
      }
    });
  }

  function initTooltips() {
    const tipEl = $('app-tooltip');
    if (!tipEl) return;

    let activeTarget = null;

    function positionTooltip(target) {
      const rect = target.getBoundingClientRect();
      const tipRect = tipEl.getBoundingClientRect();
      const pad = 10;
      let left = rect.left + rect.width * 0.5 - tipRect.width * 0.5;
      left = Math.max(pad, Math.min(window.innerWidth - tipRect.width - pad, left));
      let top = rect.top - tipRect.height - 9;
      if (top < pad) {
        top = rect.bottom + 9;
      }
      tipEl.style.left = `${Math.round(left)}px`;
      tipEl.style.top = `${Math.round(top)}px`;
    }

    document.addEventListener('mouseover', (e) => {
      const target = e.target.closest('[data-tip]');
      if (!target || target === activeTarget) return;
      activeTarget = target;
      tipEl.innerHTML = target.getAttribute('data-tip');
      tipEl.classList.add('visible');
      positionTooltip(target);
    });

    document.addEventListener('mouseout', (e) => {
      if (!activeTarget) return;
      const related = e.relatedTarget;
      if (related && activeTarget.contains(related)) return;
      activeTarget = null;
      tipEl.classList.remove('visible');
    });

    document.addEventListener('mousedown', () => {
      activeTarget = null;
      tipEl.classList.remove('visible');
    });
  }

  function init() {
    if (typeof THREE === 'undefined') {
      $('canvas-loading').innerHTML =
        '無法載入 Three.js（請確認網路連線後重新整理頁面）';
      $('canvas-loading').classList.add('visible');
      return;
    }

    scene = new window.OrbitalScene($('canvas-container'));
    radialChart = new window.RadialChart($('radial-chart-container'), toggleFocusedSubshell);
    spinCone = new window.SpinConeWidget($('spin-cone-canvas'), {
      onSelectM: (newM) => {
        if (state.showFullShell && state.focusedSubshell >= 0) {
          state.l = state.focusedSubshell;
        }
        if (state.m === newM && !state.showFullShell) return;
        state.m = newM;
        state.showFullShell = false;
        state.focusedSubshell = -1;
        clampQuantumNumbers();
        onStateChanged(false);
      },
      onSelectSpin: (newMs) => {
        if (!state.pauliPair && state.ms === newMs) return;
        state.pauliPair = false;
        state.ms = newMs;
        updateSpinUI(true);
        updateInfoPanel();
      }
    });

    bindStaticControls();
    initTooltips();
    onStateChanged(true);
    scene.fitCameraToOrbital(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
