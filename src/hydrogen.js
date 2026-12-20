/**
 * Hydrogen-like Atom Wavefunction & Sampling Engine
 * Computes exact R_{nl}(r), Associated Legendre P_l^{|m|}(cos θ),
 * Real Spherical Harmonics, Complex Spherical Harmonics (Donut/Torus eigenstates),
 * exact radial nodes, and fast separable CDF Monte Carlo sampling.
 */
(function (global) {
  'use strict';

  const SUBSHELL_LETTERS = ['s', 'p', 'd', 'f', 'g', 'h'];

  // Precompute factorials up to 20
  const FACT = [1];
  for (let i = 1; i <= 20; i++) {
    FACT[i] = FACT[i - 1] * i;
  }

  function factorial(n) {
    if (n <= 1) return 1;
    if (n < FACT.length) return FACT[n];
    let res = FACT[FACT.length - 1];
    for (let i = FACT.length; i <= n; i++) res *= i;
    return res;
  }

  /**
   * Associated Laguerre polynomial L_k^alpha(x) using three-term recurrence
   */
  function assocLaguerre(k, alpha, x) {
    if (k === 0) return 1.0;
    if (k === 1) return 1.0 + alpha - x;
    let L0 = 1.0;
    let L1 = 1.0 + alpha - x;
    for (let i = 2; i <= k; i++) {
      const L2 = ((2 * i - 1 + alpha - x) * L1 - (i - 1 + alpha) * L0) / i;
      L0 = L1;
      L1 = L2;
    }
    return L1;
  }

  /**
   * Normalized radial wavefunction R_{nl}(r) in units of Bohr radius (a_0 = 1, Z = 1)
   */
  function radialWavefunction(n, l, r) {
    const rho = (2.0 * r) / n;
    const k = n - l - 1;
    const alpha = 2 * l + 1;
    const norm = Math.sqrt(
      Math.pow(2.0 / n, 3) * (factorial(k) / (2.0 * n * factorial(n + l)))
    );
    const L = assocLaguerre(k, alpha, rho);
    return norm * Math.exp(-rho * 0.5) * Math.pow(rho, l) * L;
  }

  /**
   * Associated Legendre polynomial P_l^m(x) for m >= 0, x in [-1, 1]
   * Without Condon-Shortley (-1)^m factor (handled cleanly in spherical harmonics)
   */
  function assocLegendre(l, mAbs, x) {
    const clampedX = Math.max(-1, Math.min(1, x));
    let pmm = 1.0;
    if (mAbs > 0) {
      const somx2 = Math.sqrt(Math.max(0, (1.0 - clampedX) * (1.0 + clampedX)));
      let fact = 1.0;
      for (let i = 1; i <= mAbs; i++) {
        pmm *= fact * somx2;
        fact += 2.0;
      }
    }
    if (l === mAbs) return pmm;
    let pmmp1 = clampedX * (2 * mAbs + 1) * pmm;
    if (l === mAbs + 1) return pmmp1;
    let pll = 0.0;
    for (let ll = mAbs + 2; ll <= l; ll++) {
      pll = ((2 * ll - 1) * clampedX * pmmp1 - (ll + mAbs - 1) * pmm) / (ll - mAbs);
      pmm = pmmp1;
      pmmp1 = pll;
    }
    return pll;
  }

  /**
   * Normalization constant for spherical harmonics Y_l^m
   */
  function sphNorm(l, mAbs) {
    return Math.sqrt(
      ((2 * l + 1) / (4 * Math.PI)) * (factorial(l - mAbs) / factorial(l + mAbs))
    );
  }

  /**
   * Real spherical harmonic value at (cosTheta, phi)
   */
  function realSphericalHarmonic(l, m, cosTheta, phi) {
    const mAbs = Math.abs(m);
    const K = sphNorm(l, mAbs);
    const P = assocLegendre(l, mAbs, cosTheta);
    if (m === 0) return K * P;
    if (m > 0) return Math.SQRT2 * K * P * Math.cos(mAbs * phi);
    return Math.SQRT2 * K * P * Math.sin(mAbs * phi);
  }

  /**
   * Evaluate wavefunction at Cartesian physics coordinates (x, y, z) where z is polar axis.
   * Returns { prob, sign, phase }
   * - Real mode: sign is +1 or -1, phase is 0 or PI
   * - Complex mode: phase is in [0, 2*PI) representing arg(psi)
   */
  function evaluatePsi(n, l, m, x, y, z, isComplex) {
    const r = Math.sqrt(x * x + y * y + z * z);
    const R = radialWavefunction(n, l, r);
    const cosTheta = r > 1e-10 ? z / r : 1.0;
    const phi = Math.atan2(y, x); // [-PI, PI]
    const mAbs = Math.abs(m);
    const K = sphNorm(l, mAbs);
    const P = assocLegendre(l, mAbs, cosTheta);

    if (!isComplex) {
      let Y;
      if (m === 0) Y = K * P;
      else if (m > 0) Y = Math.SQRT2 * K * P * Math.cos(mAbs * phi);
      else Y = Math.SQRT2 * K * P * Math.sin(mAbs * phi);
      const val = R * Y;
      return {
        prob: val * val,
        sign: val >= 0 ? 1 : -1,
        phase: val >= 0 ? 0 : Math.PI
      };
    } else {
      // Complex eigenstate: psi = R_{nl}(r) * K * P_l^{|m|}(cosTheta) * e^{i m phi}
      const amp = R * K * P;
      const prob = amp * amp;
      let phase = m * phi + (amp < 0 ? Math.PI : 0);
      phase = ((phase % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      return {
        prob: prob,
        sign: amp >= 0 ? 1 : -1,
        phase: phase
      };
    }
  }

  /**
   * Estimate practical outer bounding radius (in Bohr radii a_0) that contains >99% probability
   */
  function getMaxRadius(n, l) {
    // Expectation value <r> = 0.5 * (3n^2 - l(l+1))
    // Good visual extent scales roughly with 2.4 * n^2 + 6
    return Math.max(8, 2.2 * n * n + 4.5 * n - 0.35 * l * l);
  }

  /**
   * Compute radial probability distribution curve P(r) = r^2 |R_{nl}(r)|^2
   * and locate exact radial nodes (where R_{nl}(r) = 0 for r > 0).
   */
  function getRadialDistribution(n, l, numSamples) {
    const samples = numSamples || 320;
    const rMax = getMaxRadius(n, l);
    const dr = rMax / (samples - 1);
    const points = [];
    const nodes = [];
    let maxP = 0;
    let prevR = 0;
    let prevVal = radialWavefunction(n, l, 1e-4);

    for (let i = 0; i < samples; i++) {
      const r = i * dr;
      const R = radialWavefunction(n, l, r);
      const P = r * r * R * R;
      if (P > maxP) maxP = P;
      points.push({ r: r, R: R, P: P });

      // Detect sign change of R(r) for r > 0 to locate radial nodes accurately
      if (i > 1 && prevVal * R < 0) {
        // Bisection refinement
        let a = prevR;
        let b = r;
        let fa = prevVal;
        for (let iter = 0; iter < 20; iter++) {
          const mid = 0.5 * (a + b);
          const fm = radialWavefunction(n, l, mid);
          if (fa * fm <= 0) {
            b = mid;
          } else {
            a = mid;
            fa = fm;
          }
        }
        nodes.push(0.5 * (a + b));
      }
      if (i > 0) {
        prevR = r;
        prevVal = R;
      }
    }

    const expectedNodes = n - l - 1;
    return {
      rMax: rMax,
      maxP: maxP > 0 ? maxP : 1,
      points: points,
      nodes: nodes.slice(0, expectedNodes)
    };
  }

  /**
   * Compute full-shell radial probability distribution P_n(r) = sum_{l=0}^{n-1} (2l+1) r^2 |R_{nl}(r)|^2
   * along with each subshell's weighted contribution for stacked/overlay visualization.
   */
  function getFullShellRadialDistribution(n, numSamples) {
    const samples = numSamples || 260;
    const rMax = getMaxRadius(n, 0);
    const dr = rMax / (samples - 1);
    const points = [];
    const subshells = [];
    for (let l = 0; l < n; l++) subshells.push({ l: l, points: [] });

    let maxP = 0;
    for (let i = 0; i < samples; i++) {
      const r = i * dr;
      let totalP = 0;
      for (let l = 0; l < n; l++) {
        const R = radialWavefunction(n, l, r);
        const subP = (2 * l + 1) * r * r * R * R;
        subshells[l].points.push({ r: r, P: subP });
        totalP += subP;
      }
      if (totalP > maxP) maxP = totalP;
      points.push({ r: r, P: totalP });
    }

    return {
      rMax: rMax,
      maxP: maxP > 0 ? maxP : 1,
      points: points,
      nodes: [],
      subshells: subshells
    };
  }

  /**
   * Binary search on a normalized CDF array to invert U in [0, 1]
   */
  function sampleFromCDF(cdf, minVal, maxVal, u) {
    let lo = 0;
    let hi = cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    const idx = lo;
    const step = (maxVal - minVal) / (cdf.length - 1);
    if (idx === 0) return minVal;
    const c0 = cdf[idx - 1];
    const c1 = cdf[idx];
    const frac = c1 > c0 ? (u - c0) / (c1 - c0) : 0;
    return minVal + (idx - 1 + frac) * step;
  }

  /**
   * Fast, mathematically exact separable spherical Monte Carlo sampler.
   * Returns Float32Arrays: positions (x, y, z in physics coords), phases (0..2PI), signs (+1/-1)
   */
  function sampleOrbitalPoints(n, l, m, isComplex, count) {
    const rMax = getMaxRadius(n, l);
    const mAbs = Math.abs(m);

    // 1. Build radial CDF for r^2 |R_{nl}(r)|^2 on [0, rMax]
    const R_BINS = 512;
    const rCdf = new Float64Array(R_BINS);
    let rSum = 0;
    for (let i = 0; i < R_BINS; i++) {
      const r = (i / (R_BINS - 1)) * rMax;
      const R = radialWavefunction(n, l, r);
      const pdf = r * r * R * R;
      rSum += pdf;
      rCdf[i] = rSum;
    }
    for (let i = 0; i < R_BINS; i++) rCdf[i] /= rSum || 1;

    // 2. Build polar CDF for |P_l^{|m|}(u)|^2 on u = cos(theta) in [-1, 1]
    const U_BINS = 512;
    const uCdf = new Float64Array(U_BINS);
    let uSum = 0;
    for (let i = 0; i < U_BINS; i++) {
      const u = -1 + (2 * i) / (U_BINS - 1);
      const P = assocLegendre(l, mAbs, u);
      const pdf = P * P;
      uSum += pdf;
      uCdf[i] = uSum;
    }
    for (let i = 0; i < U_BINS; i++) uCdf[i] /= uSum || 1;

    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const signs = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const r = sampleFromCDF(rCdf, 0, rMax, Math.random());
      const cosTheta = sampleFromCDF(uCdf, -1, 1, Math.random());
      const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));

      let phi;
      if (isComplex || m === 0) {
        phi = Math.random() * Math.PI * 2;
      } else {
        // Exact 1D rejection sampling for cos^2(m*phi) or sin^2(|m|*phi) (50% acceptance rate)
        while (true) {
          const candidate = Math.random() * Math.PI * 2;
          const trig = m > 0 ? Math.cos(mAbs * candidate) : Math.sin(mAbs * candidate);
          if (Math.random() <= trig * trig) {
            phi = candidate;
            break;
          }
        }
      }

      const x = r * sinTheta * Math.cos(phi);
      const y = r * sinTheta * Math.sin(phi);
      const z = r * cosTheta;

      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;

      const Rval = radialWavefunction(n, l, r);
      const Pval = assocLegendre(l, mAbs, cosTheta);

      if (!isComplex) {
        let phiTrig = 1;
        if (m > 0) phiTrig = Math.cos(mAbs * phi);
        else if (m < 0) phiTrig = Math.sin(mAbs * phi);
        const sgn = Rval * Pval * phiTrig >= 0 ? 1 : -1;
        signs[i] = sgn;
        phases[i] = sgn > 0 ? 0 : Math.PI;
      } else {
        const ampSign = Rval * Pval < 0 ? Math.PI : 0;
        let phase = m * phi + ampSign;
        phase = ((phase % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        phases[i] = phase;
        signs[i] = Rval * Pval >= 0 ? 1 : -1;
      }
    }

    return {
      positions: positions,
      phases: phases,
      signs: signs,
      rMax: rMax
    };
  }

  /**
   * Sample all n^2 orbitals of principal shell n simultaneously (Unsöld's Theorem).
   * Stores subshell l (0..n-1) in the phases array for distinct subshell coloring.
   */
  function sampleFullShellPoints(n, isComplex, totalCount) {
    const totalOrbitals = n * n;
    const rMax = getMaxRadius(n, 0);
    const positions = new Float32Array(totalCount * 3);
    const phases = new Float32Array(totalCount);
    const signs = new Float32Array(totalCount);
    const subM = new Float32Array(totalCount);

    let offset = 0;
    let orbIdx = 0;
    for (let l = 0; l < n; l++) {
      for (let m = -l; m <= l; m++) {
        orbIdx++;
        const remainingOrbs = totalOrbitals - orbIdx + 1;
        const count =
          orbIdx === totalOrbitals
            ? totalCount - offset
            : Math.max(1, Math.round((totalCount - offset) / remainingOrbs));
        const sub = sampleOrbitalPoints(n, l, m, isComplex, count);
        positions.set(sub.positions, offset * 3);
        for (let i = 0; i < count; i++) {
          phases[offset + i] = l; // Encode subshell index l
          signs[offset + i] = sub.signs[i];
          subM[offset + i] = m + l; // Encode m index (0..2l) within subshell
        }
        offset += count;
      }
    }

    // Fisher-Yates shuffle so any prefix 0..drawCount preserves exact subshell proportions
    for (let i = totalCount - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      const i3 = i * 3;
      const j3 = j * 3;
      let tmp = positions[i3]; positions[i3] = positions[j3]; positions[j3] = tmp;
      tmp = positions[i3 + 1]; positions[i3 + 1] = positions[j3 + 1]; positions[j3 + 1] = tmp;
      tmp = positions[i3 + 2]; positions[i3 + 2] = positions[j3 + 2]; positions[j3 + 2] = tmp;
      tmp = phases[i]; phases[i] = phases[j]; phases[j] = tmp;
      tmp = signs[i]; signs[i] = signs[j]; signs[j] = tmp;
      tmp = subM[i]; subM[i] = subM[j]; subM[j] = tmp;
    }

    return {
      positions: positions,
      phases: phases,
      signs: signs,
      subM: subM,
      rMax: rMax
    };
  }

  /**
   * Evaluate summed shell probability density sum_{l,m} |psi_{n,l,m}|^2 = sum_l ((2l+1)/(4pi)) |R_{nl}(r)|^2
   */
  function evaluateFullShellProb(n, x, y, z) {
    const r = Math.sqrt(x * x + y * y + z * z);
    let totalProb = 0;
    for (let l = 0; l < n; l++) {
      const R = radialWavefunction(n, l, r);
      totalProb += ((2 * l + 1) / (4 * Math.PI)) * R * R;
    }
    return totalProb;
  }

  /**
   * Human-readable orbital name (HTML string with subscripts/superscripts)
   */
  function getOrbitalNameHTML(n, l, m, isComplex) {
    const letter = SUBSHELL_LETTERS[l] || ('l=' + l);
    if (isComplex) {
      const mStr = m > 0 ? '+' + m : String(m);
      return `${n}${letter}<sub>m<sub>l</sub>=${mStr}</sub>`;
    }

    if (l === 0) return `${n}s`;
    if (l === 1) {
      const map = { '-1': 'y', '0': 'z', '1': 'x' };
      return `${n}p<sub>${map[String(m)]}</sub>`;
    }
    if (l === 2) {
      const map = {
        '-2': 'xy',
        '-1': 'yz',
        '0': 'z²',
        '1': 'xz',
        '2': 'x²−y²'
      };
      return `${n}d<sub>${map[String(m)]}</sub>`;
    }
    if (l === 3) {
      const map = {
        '-3': 'y(3x²−y²)',
        '-2': 'xyz',
        '-1': 'yz²',
        '0': 'z³',
        '1': 'xz²',
        '2': 'z(x²−y²)',
        '3': 'x(x²−3y²)'
      };
      return `${n}f<sub>${map[String(m)]}</sub>`;
    }
    const mStr = m > 0 ? '+' + m : String(m);
    return `${n}${letter}<sub>m<sub>l</sub>=${mStr}</sub>`;
  }

  /**
   * Generate a concise Traditional Chinese educational observation tip (HTML formatted)
   */
  function getPhysicsTip(n, l, m, isComplex, sliceMode) {
    const radialNodes = n - l - 1;
    const angularNodes = l;
    const parts = [];

    if (isComplex && m !== 0) {
      const dir = m > 0 ? '逆時針' : '順時針';
      const mDisp = m > 0 ? '+' + m : String(m);
      parts.push(
        `複數本徵態（m<sub>l</sub> = ${mDisp}）呈現繞 Z 軸對稱的「甜甜圈」環狀電子雲，彩虹相位呈${dir}流動，代表角動量 Z 分量 L<sub>z</sub> = ${mDisp}ℏ。`
      );
    } else if (!isComplex && l === 2 && m === 0) {
      parts.push(
        `經典的 ${n}d<sub>z²</sub> 實軌域！具有上下兩個圓錐角節面（54.7° 與 125.3°），將空間切出上下波瓣與腰間一圈反相位的「甜甜圈」環。`
      );
    } else if (l === 0) {
      parts.push(
        `s 軌域具有完美的球對稱性（角節點 = 0）${radialNodes > 0 ? `，切開剖面可清楚數出 ${radialNodes} 層同心球殼狀的徑向節點` : '，沒有任何節點'}。`
      );
    } else {
      parts.push(
        `目前軌域共有 ${n - 1} 個節點（${radialNodes} 個徑向球殼節點 + ${angularNodes} 個角節面），青藍與珊瑚橘分別代表波函數的正負相位。`
      );
    }

    if (sliceMode === 'none' && radialNodes > 0) {
      parts.push('💡 建議開啟「剖面切片」觀察內部的同心節點結構。');
    } else if (!isComplex && m !== 0) {
      parts.push('💡 切換至「複數軌域（甜甜圈）」可觀察單一本徵態的環狀相位流動。');
    }

    return parts.join(' ');
  }

  /**
   * Build classic General Chemistry textbook normalized formula HTML for current state
   */
  function getFormulaHTML(n, l, m, isComplex, showFullShell) {
    if (showFullShell) {
      const terms = [];
      for (let subL = 0; subL < n; subL++) {
        terms.push(`${2 * subL + 1}·r²|R<sub>${n}${subL}</sub>(r)|²`);
      }
      return `
        <div class="formula-line"><span class="f-tag">整層總和</span><span class="f-math">P<sub>${n}</sub>(r) = ${terms.join(' + ')}</span></div>
        <div class="formula-line"><span class="f-tag">歸一化</span><span class="f-math">∫<sub>0</sub><sup>∞</sup> P<sub>${n}</sub>(r) dr = ${n * n}（共 ${n * n} 個軌域，最多 ${2 * n * n} 個電子）</span></div>
        <div class="formula-note">依昂瑟爾德定理，Σ<sub>m<sub>l</sub></sub> |Y<sub>l</sub><sup>m<sub>l</sub></sup>(θ, φ)|² = (2l+1)/(4π)，角度項完全消去。</div>
      `;
    }

    // Classic General Chemistry textbook normalized R_{nl}(r) with σ = r/a₀ (Z = 1)
    const TEXTBOOK_R = {
      '1,0': '2 (1/a<sub>0</sub>)<sup>3/2</sup> · e<sup>−σ</sup>',
      '2,0': '(1 / 2√2) (1/a<sub>0</sub>)<sup>3/2</sup> · (2 − σ) e<sup>−σ/2</sup>',
      '2,1': '(1 / 2√6) (1/a<sub>0</sub>)<sup>3/2</sup> · σ e<sup>−σ/2</sup>',
      '3,0': '(2 / 81√3) (1/a<sub>0</sub>)<sup>3/2</sup> · (27 − 18σ + 2σ²) e<sup>−σ/3</sup>',
      '3,1': '(4 / 81√6) (1/a<sub>0</sub>)<sup>3/2</sup> · (6σ − σ²) e<sup>−σ/3</sup>',
      '3,2': '(4 / 81√30) (1/a<sub>0</sub>)<sup>3/2</sup> · σ² e<sup>−σ/3</sup>'
    };

    const key = `${n},${l}`;
    let radialStr;
    let varNote;
    if (TEXTBOOK_R[key]) {
      radialStr = `R<sub>${n}${l}</sub>(r) = ${TEXTBOOK_R[key]}`;
      varNote = '其中 σ = r / a<sub>0</sub>（波耳半徑 a<sub>0</sub> ≈ 0.529 Å，Z = 1）';
    } else {
      const k = n - l - 1;
      const alpha = 2 * l + 1;
      const numFact = factorial(k);
      const denFact = 2 * n * factorial(n + l);
      const normVal = Math.sqrt(Math.pow(2 / n, 3) * (numFact / denFact));
      radialStr = `R<sub>${n}${l}</sub>(r) = ${normVal.toExponential(2)} a<sub>0</sub><sup>−3/2</sup> · ρ<sup>${l}</sup> L<sub>${k}</sub><sup>${alpha}</sup>(ρ) e<sup>−ρ/2</sup>`;
      varNote = `其中 ρ = 2r / (${n}a<sub>0</sub>)，歸一化因子 = √[(2/${n}a<sub>0</sub>)³ · ${k}! / (${2 * n}·${n + l}!)]`;
    }

    // Classic normalized angular wavefunction Y_{l,m}(θ, φ) with mode-difference highlight
    let angularStr = '';
    if (!isComplex) {
      const REAL_Y = {
        '0,0': '√(1 / 4π)',
        '1,0': '√(3 / 4π) · cosθ',
        '1,1': '<span class="f-diff">√(3 / 4π)</span> · sinθ · <span class="f-diff">cosφ</span>',
        '1,-1': '<span class="f-diff">√(3 / 4π)</span> · sinθ · <span class="f-diff">sinφ</span>',
        '2,0': '√(5 / 16π) · (3cos²θ − 1)',
        '2,1': '<span class="f-diff">√(15 / 4π)</span> · sinθ cosθ · <span class="f-diff">cosφ</span>',
        '2,-1': '<span class="f-diff">√(15 / 4π)</span> · sinθ cosθ · <span class="f-diff">sinφ</span>',
        '2,2': '<span class="f-diff">√(15 / 16π)</span> · sin²θ · <span class="f-diff">cos2φ</span>',
        '2,-2': '<span class="f-diff">√(15 / 16π)</span> · sin²θ · <span class="f-diff">sin2φ</span>'
      };
      const phiReal = m === 0 ? '' : ` · <span class="f-diff">${m > 0 ? `cos(${m}φ)` : `sin(${Math.abs(m)}φ)`}</span>`;
      const normReal = m === 0 ? `N<sub>${l},0</sub>` : `<span class="f-diff">√2 · N<sub>${l},${Math.abs(m)}</sub></span>`;
      angularStr = REAL_Y[`${l},${m}`] || `${normReal} · P<sub>${l}</sub><sup>${Math.abs(m)}</sup>(cosθ)${phiReal}`;
    } else {
      const mAbs = Math.abs(m);
      const phiTerm = m === 0 ? '' : ` · <span class="f-diff f-diff-complex">e<sup>${m > 0 ? '+' : '−'}i${mAbs === 1 ? '' : mAbs}φ</sup></span>`;
      const COMPLEX_Y = {
        '0,0': '√(1 / 4π)',
        '1,0': '√(3 / 4π) · cosθ',
        '1,1': '<span class="f-diff f-diff-complex">√(3 / 8π)</span> · sinθ',
        '2,0': '√(5 / 16π) · (3cos²θ − 1)',
        '2,1': '<span class="f-diff f-diff-complex">√(15 / 8π)</span> · sinθ cosθ',
        '2,2': '<span class="f-diff f-diff-complex">√(15 / 32π)</span> · sin²θ'
      };
      const normComplex =
        m === 0
          ? `√[(${2 * l + 1}/4π)]`
          : `<span class="f-diff f-diff-complex">√[(${2 * l + 1}/4π)·(${l - mAbs}!/${l + mAbs}!)]</span>`;
      const base = COMPLEX_Y[`${l},${mAbs}`] || `${normComplex} · P<sub>${l}</sub><sup>${mAbs}</sup>(cosθ)`;
      angularStr = `${base}${phiTerm}`;
    }

    const modeCompareNote =
      m === 0
        ? 'm<sub>l</sub> = 0 時實軌域與複數軌域完全相同（e<sup>0</sup> = 1）。'
        : `實／複數軌域的徑向項 R<sub>${n}${l}</sub>(r) 相同；角向差異在亮色標示的歸一化係數（實軌域大 √2 倍）與方位角項。`;

    return `
      <div class="formula-line"><span class="f-tag">徑向項</span><span class="f-math">${radialStr}</span></div>
      <div class="formula-line"><span class="f-tag">角向項</span><span class="f-math">Y<sub>${l}</sub><sup>${m > 0 ? '+' + m : m}</sup>(θ, φ) = ${angularStr}</span></div>
      <div class="formula-note">${varNote}<br/>${modeCompareNote}</div>
    `;
  }

  global.HydrogenMath = {
    SUBSHELL_LETTERS: SUBSHELL_LETTERS,
    radialWavefunction: radialWavefunction,
    assocLegendre: assocLegendre,
    realSphericalHarmonic: realSphericalHarmonic,
    evaluatePsi: evaluatePsi,
    getMaxRadius: getMaxRadius,
    getRadialDistribution: getRadialDistribution,
    getFullShellRadialDistribution: getFullShellRadialDistribution,
    sampleOrbitalPoints: sampleOrbitalPoints,
    sampleFullShellPoints: sampleFullShellPoints,
    evaluateFullShellProb: evaluateFullShellProb,
    getOrbitalNameHTML: getOrbitalNameHTML,
    getPhysicsTip: getPhysicsTip,
    getFormulaHTML: getFormulaHTML
  };
})(window);
