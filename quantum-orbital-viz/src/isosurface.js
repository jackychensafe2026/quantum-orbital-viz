/**
 * Fast, Watertight 3D Isosurface Extractor (Marching Tetrahedra)
 * - Evaluates hydrogen wavefunction once onto a cached 3D scalar grid.
 * - Extracts smooth shaded meshes for +psi (Real), -psi (Real), |psi| (Complex), or Full Shell.
 * - Computes smooth analytical-style central-difference normals from the scalar field gradient.
 */
(function (global) {
  'use strict';

  // Standard 6-tetrahedra decomposition of a unit cube sharing main diagonal (0 -> 6)
  // Cube corners:
  // 0:(0,0,0), 1:(1,0,0), 2:(1,1,0), 3:(0,1,0),
  // 4:(0,0,1), 5:(1,0,1), 6:(1,1,1), 7:(0,1,1)
  const TETS = [
    [0, 5, 1, 6],
    [0, 1, 2, 6],
    [0, 2, 3, 6],
    [0, 3, 7, 6],
    [0, 7, 4, 6],
    [0, 4, 5, 6]
  ];

  const CORNER_OFFSETS = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1]
  ];

  /**
   * Build cached 3D scalar field on a non-uniform stretched grid [-extent, +extent]^3.
   * Dense near the nucleus (resolving tiny inner shells of 4s/5s/5p smoothly) and wider outside.
   */
  function buildScalarField(n, l, m, isComplex, showFullShell, rMax, resolution) {
    const N = resolution || 52;
    const extent = rMax * 0.95;
    const coords = new Float32Array(N);
    const weights = new Float32Array(N); // 1D cell width for exact Jacobian volume weighting

    for (let i = 0; i < N; i++) {
      const u = (i / (N - 1)) * 2 - 1; // [-1, 1]
      // Smooth cubic stretching: ~3.3x finer near nucleus than uniform grid
      coords[i] = extent * (0.30 * u + 0.70 * u * u * u);
    }
    for (let i = 0; i < N; i++) {
      const prev = i > 0 ? coords[i - 1] : coords[0];
      const next = i < N - 1 ? coords[i + 1] : coords[N - 1];
      weights[i] = (next - prev) * 0.5;
    }

    const values = new Float32Array(N * N * N);
    const signs = new Float32Array(N * N * N); // For complex mode: sign of R_{nl}*P_l^{|m|}
    let maxAbs = 1e-12;

    for (let iz = 0; iz < N; iz++) {
      const pz = coords[iz];
      for (let iy = 0; iy < N; iy++) {
        const py = coords[iy];
        const rowOffset = (iz * N + iy) * N;
        for (let ix = 0; ix < N; ix++) {
          const px = coords[ix];
          let val = 0;
          let sgn = 1;
          if (showFullShell) {
            val = Math.sqrt(global.HydrogenMath.evaluateFullShellProb(n, px, py, pz));
          } else {
            const ev = global.HydrogenMath.evaluatePsi(n, l, m, px, py, pz, isComplex);
            const mag = Math.sqrt(ev.prob);
            val = isComplex ? mag : mag * ev.sign;
            sgn = ev.sign;
          }
          values[rowOffset + ix] = val;
          signs[rowOffset + ix] = sgn;
          const a = Math.abs(val);
          if (a > maxAbs) maxAbs = a;
        }
      }
    }

    return {
      N: N,
      extent: extent,
      coords: coords,
      weights: weights,
      values: values,
      signs: signs,
      maxAbs: maxAbs,
      n: n,
      l: l,
      m: m,
      isComplex: isComplex,
      showFullShell: showFullShell
    };
  }

  /**
   * Compute exact isosurface amplitude threshold `isoLevel` that encloses `targetProb` (e.g. 0.90 = 90%)
   * of the total probability ∫|psi|^2 dV inside the non-uniform 3D grid using log-spaced 512-bin histogram.
   */
  function getIsoLevelForProbability(field, targetProb) {
    const BINS = 512;
    const LOG_MIN = -4.5; // Covers down to 10^-4.5 * maxAbs so outer shells of n=4,5 never collapse
    const binProb = new Float64Array(BINS);
    const N = field.N;
    const vals = field.values;
    const w = field.weights;
    const invMax = 1.0 / (field.maxAbs || 1);
    let totalProb = 0;

    for (let iz = 0; iz < N; iz++) {
      const wz = w[iz];
      for (let iy = 0; iy < N; iy++) {
        const wyz = w[iy] * wz;
        const rowOffset = (iz * N + iy) * N;
        for (let ix = 0; ix < N; ix++) {
          const a = Math.abs(vals[rowOffset + ix]);
          if (a <= 0) continue;
          const p = a * a * w[ix] * wyz;
          totalProb += p;
          const rel = a * invMax;
          const logRel = Math.log10(Math.max(rel, 1e-5));
          const norm = (logRel - LOG_MIN) / (0 - LOG_MIN);
          const b = Math.max(0, Math.min(BINS - 1, Math.floor(norm * (BINS - 1))));
          binProb[b] += p;
        }
      }
    }

    if (totalProb <= 0) return field.maxAbs * 0.1;

    const clampedTarget = Math.max(0.1, Math.min(0.98, targetProb));
    let accum = 0;
    for (let b = BINS - 1; b >= 0; b--) {
      accum += binProb[b];
      if (accum / totalProb >= clampedTarget) {
        const logVal = LOG_MIN + (b / (BINS - 1)) * (0 - LOG_MIN);
        return Math.pow(10, logVal) * field.maxAbs;
      }
    }
    return Math.pow(10, LOG_MIN) * field.maxAbs;
  }

  /**
   * Compute exact outer spherical boundary radius r_iso enclosing `targetProb` (e.g. 0.90)
   * for 100% spherically symmetric states (s-orbitals, Full Shell, and focused subshells),
   * strictly using 3D density-sorted accumulation so single-orbital and focused-subshell radii match.
   */
  function getSphericalIsoRadius(n, l, showFullShell, targetProb) {
    if (!showFullShell && l === 0) {
      const shells = getSphericalIsoShells(n, targetProb);
      return shells[shells.length - 1].r;
    }

    const rMax = global.HydrogenMath.getMaxRadius(n, showFullShell ? 0 : l) * 1.15;
    const N = 1000;
    const dr = rMax / N;
    const rs = new Float64Array(N);
    const dens = new Float64Array(N);
    const probs = new Float64Array(N);
    const order = new Int32Array(N);

    let totalP = 0;
    for (let i = 0; i < N; i++) {
      const r = (i + 0.5) * dr;
      let d = 0;
      if (showFullShell) {
        for (let subL = 0; subL < n; subL++) {
          const R = global.HydrogenMath.radialWavefunction(n, subL, r);
          d += (2 * subL + 1) * R * R;
        }
      } else {
        const R = global.HydrogenMath.radialWavefunction(n, l, r);
        d = (2 * l + 1) * R * R;
      }
      const p = r * r * d * dr;
      rs[i] = r;
      dens[i] = d;
      probs[i] = p;
      order[i] = i;
      totalP += p;
    }

    if (totalP <= 0) return rMax * 0.5;
    order.sort((a, b) => dens[b] - dens[a]);

    const target = Math.max(0.1, Math.min(0.98, targetProb)) * totalP;
    let accum = 0;
    let level = dens[order[N - 1]];
    for (let k = 0; k < N; k++) {
      const idx = order[k];
      accum += probs[idx];
      if (accum >= target) {
        level = dens[idx];
        break;
      }
    }

    // Outermost falling-edge crossing of dens(r) = level
    for (let i = N - 2; i >= 0; i--) {
      const d0 = dens[i] - level;
      const d1 = dens[i + 1] - level;
      if (d0 >= 0 && d1 < 0) {
        const t = d0 / (d0 - d1);
        return rs[i] + t * (rs[i + 1] - rs[i]);
      }
    }
    return rMax * 0.75;
  }

  /**
   * Compute exact concentric spherical isosurface shells for single s-orbitals (l = 0, n = 1..5).
   * Sorts 1D spherical-shell bins by descending |R_{n0}(r)| (true 3D density order) to find the
   * exact amplitude threshold enclosing `targetProb`, then returns each antinode's outer spherical
   * boundary `{ r, sign }` sorted from innermost to outermost.
   */
  function getSphericalIsoShells(n, targetProb) {
    const rMax = global.HydrogenMath.getMaxRadius(n, 0) * 1.15;
    const N = 1200;
    const dr = rMax / N;
    const rs = new Float64Array(N);
    const Rs = new Float64Array(N);
    const absRs = new Float64Array(N);
    const probs = new Float64Array(N);
    const order = new Int32Array(N);

    let totalP = 0;
    for (let i = 0; i < N; i++) {
      const r = (i + 0.5) * dr;
      const R = global.HydrogenMath.radialWavefunction(n, 0, r);
      const aR = Math.abs(R);
      const p = r * r * R * R * dr;
      rs[i] = r;
      Rs[i] = R;
      absRs[i] = aR;
      probs[i] = p;
      order[i] = i;
      totalP += p;
    }

    if (totalP <= 0) return [{ r: rMax * 0.5, sign: 1 }];

    // Sort by descending |R(r)| (densest to least dense)
    order.sort((a, b) => absRs[b] - absRs[a]);

    const target = Math.max(0.1, Math.min(0.98, targetProb)) * totalP;
    let accum = 0;
    let level = absRs[order[N - 1]];
    for (let k = 0; k < N; k++) {
      const idx = order[k];
      accum += probs[idx];
      if (accum >= target) {
        level = absRs[idx];
        break;
      }
    }

    // Extract every falling-edge crossing (outer boundary of each concentric s-shell antinode)
    const shells = [];
    for (let i = 0; i < N - 1; i++) {
      const d0 = absRs[i] - level;
      const d1 = absRs[i + 1] - level;
      if (d0 >= 0 && d1 < 0) {
        const t = d0 / (d0 - d1);
        const rCross = rs[i] + t * (rs[i + 1] - rs[i]);
        const rVal = Rs[i] + t * (Rs[i + 1] - Rs[i]);
        shells.push({ r: rCross, sign: rVal >= 0 ? 1 : -1 });
      }
    }

    if (shells.length === 0) {
      const fallbackR = getSphericalIsoRadius(n, 0, false, targetProb);
      const s = global.HydrogenMath.radialWavefunction(n, 0, fallbackR) >= 0 ? 1 : -1;
      shells.push({ r: fallbackR, sign: s });
    }
    return shells;
  }

  /**
   * Central-difference physical gradient at integer grid node (ix, iy, iz) on stretched grid
   */
  function gridGrad(vals, coords, N, ix, iy, iz) {
    const x0 = Math.max(0, ix - 1), x1 = Math.min(N - 1, ix + 1);
    const y0 = Math.max(0, iy - 1), y1 = Math.min(N - 1, iy + 1);
    const z0 = Math.max(0, iz - 1), z1 = Math.min(N - 1, iz + 1);
    const dx = Math.max(1e-6, coords[x1] - coords[x0]);
    const dy = Math.max(1e-6, coords[y1] - coords[y0]);
    const dz = Math.max(1e-6, coords[z1] - coords[z0]);
    return [
      (vals[(iz * N + iy) * N + x1] - vals[(iz * N + iy) * N + x0]) / dx,
      (vals[(iz * N + y1) * N + ix] - vals[(iz * N + y0) * N + ix]) / dy,
      (vals[(z1 * N + iy) * N + ix] - vals[(z0 * N + iy) * N + ix]) / dz
    ];
  }

  /**
   * Extract isosurface mesh for `field.values * signMul >= isoLevel` (where isoLevel > 0)
   * Uses smooth per-edge linearly interpolated gradients for C1-smooth shading on stretched grids.
   */
  function extractGeometry(field, isoLevel, signMul) {
    const N = field.N;
    const vals = field.values;
    const coords = field.coords;

    const positions = [];
    const normals = [];
    const physPositions = [];
    const ampSigns = [];

    const cVal = new Float32Array(8);
    const cSign = new Float32Array(8);
    const cPos = new Array(8);
    const cGrad = new Array(8);
    for (let i = 0; i < 8; i++) {
      cPos[i] = [0, 0, 0];
      cGrad[i] = [0, 0, 0];
    }

    function interpVertex(aIdx, bIdx) {
      const vA = cVal[aIdx], vB = cVal[bIdx];
      const denom = vB - vA;
      const t = Math.abs(denom) > 1e-12 ? Math.max(0, Math.min(1, (isoLevel - vA) / denom)) : 0.5;
      const pA = cPos[aIdx], pB = cPos[bIdx];
      const gA = cGrad[aIdx], gB = cGrad[bIdx];

      const px = pA[0] + t * (pB[0] - pA[0]);
      const py = pA[1] + t * (pB[1] - pA[1]);
      const pz = pA[2] + t * (pB[2] - pA[2]);

      let nx = -(gA[0] + t * (gB[0] - gA[0])) * signMul;
      let ny = -(gA[1] + t * (gB[1] - gA[1])) * signMul;
      let nz = -(gA[2] + t * (gB[2] - gA[2])) * signMul;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const s = t < 0.5 ? cSign[aIdx] : cSign[bIdx];
      return { px, py, pz, nx, ny, nz, s };
    }

    function pushTri(v0, v1, v2) {
      const e1x = v1.px - v0.px, e1y = v1.py - v0.py, e1z = v1.pz - v0.pz;
      const e2x = v2.px - v0.px, e2y = v2.py - v0.py, e2z = v2.pz - v0.pz;
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const avgNx = v0.nx + v1.nx + v2.nx;
      const avgNy = v0.ny + v1.ny + v2.ny;
      const avgNz = v0.nz + v1.nz + v2.nz;

      const verts = cx * avgNx + cy * avgNy + cz * avgNz >= 0 ? [v0, v1, v2] : [v0, v2, v1];
      for (let k = 0; k < 3; k++) {
        const v = verts[k];
        positions.push(v.px, v.pz, -v.py);
        normals.push(v.nx, v.nz, -v.ny);
        physPositions.push(v.px, v.py, v.pz);
        ampSigns.push(v.s);
      }
    }

    for (let iz = 0; iz < N - 1; iz++) {
      for (let iy = 0; iy < N - 1; iy++) {
        for (let ix = 0; ix < N - 1; ix++) {
          let anyInside = false;
          let allInside = true;
          for (let c = 0; c < 8; c++) {
            const ox = CORNER_OFFSETS[c][0];
            const oy = CORNER_OFFSETS[c][1];
            const oz = CORNER_OFFSETS[c][2];
            const idx = ((iz + oz) * N + (iy + oy)) * N + (ix + ox);
            const v = vals[idx] * signMul;
            cVal[c] = v;
            cSign[c] = field.signs[idx];
            if (v >= isoLevel) anyInside = true;
            else allInside = false;
          }

          if (!anyInside || allInside) continue;

          for (let c = 0; c < 8; c++) {
            const cx = ix + CORNER_OFFSETS[c][0];
            const cy = iy + CORNER_OFFSETS[c][1];
            const cz = iz + CORNER_OFFSETS[c][2];
            cPos[c][0] = coords[cx];
            cPos[c][1] = coords[cy];
            cPos[c][2] = coords[cz];
            const g = gridGrad(vals, coords, N, cx, cy, cz);
            cGrad[c][0] = g[0];
            cGrad[c][1] = g[1];
            cGrad[c][2] = g[2];
          }

          // Process 6 tetrahedra
          for (let t = 0; t < 6; t++) {
            const tet = TETS[t];
            const inside = [];
            const outside = [];
            for (let k = 0; k < 4; k++) {
              const ci = tet[k];
              if (cVal[ci] >= isoLevel) inside.push(ci);
              else outside.push(ci);
            }

            if (inside.length === 0 || inside.length === 4) continue;

            if (inside.length === 1 || inside.length === 3) {
              const single = inside.length === 1 ? inside[0] : outside[0];
              const others = inside.length === 1 ? outside : inside;
              const v0 = interpVertex(single, others[0]);
              const v1 = interpVertex(single, others[1]);
              const v2 = interpVertex(single, others[2]);
              pushTri(v0, v1, v2);
            } else {
              const i0 = inside[0], i1 = inside[1];
              const o0 = outside[0], o1 = outside[1];
              const v00 = interpVertex(i0, o0);
              const v01 = interpVertex(i0, o1);
              const v10 = interpVertex(i1, o0);
              const v11 = interpVertex(i1, o1);
              pushTri(v00, v01, v11);
              pushTri(v00, v11, v10);
            }
          }
        }
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geom.setAttribute('aPhysPos', new THREE.Float32BufferAttribute(physPositions, 3));
    geom.setAttribute('aAmpSign', new THREE.Float32BufferAttribute(ampSigns, 1));
    return geom;
  }

  global.IsosurfaceEngine = {
    buildScalarField: buildScalarField,
    getIsoLevelForProbability: getIsoLevelForProbability,
    getSphericalIsoRadius: getSphericalIsoRadius,
    getSphericalIsoShells: getSphericalIsoShells,
    extractGeometry: extractGeometry
  };
})(window);
