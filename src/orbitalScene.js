/**
 * Three.js 3D Quantum Orbital Visualization Engine
 * - Right-handed physics coordinate mapping: physics (x, y, z) -> Three.js (x, z, -y) so +Z is UP.
 * - Real mode: high-contrast dual-phase coloring (cyan + / coral -).
 * - Complex mode: rainbow HSL phase coloring with smooth 60fps angular phase flow around Z axis.
 * - Cross-section modes (XY, XZ, YZ): razor-sharp analytical 2D heatmap slice + half-cutaway 3D cloud.
 */
(function (global) {
  'use strict';

  const DECOMPOSE_P_COLORS = [0x34d399, 0x38bdf8, 0xfb7185]; // p_y (Y green), p_z (Z blue), p_x (X red)
  const DECOMPOSE_MULTI_COLORS = [
    0xfb7185, 0x34d399, 0x38bdf8, 0xfde047, 0xc084fc,
    0xfb923c, 0x2dd4bf, 0xf472b6, 0xa3e635
  ];

  function getDecomposeColorsHex(l) {
    if (l === 1) return DECOMPOSE_P_COLORS;
    return DECOMPOSE_MULTI_COLORS.slice(0, 2 * l + 1);
  }

  function buildColorVec3Array(l) {
    const hexes = getDecomposeColorsHex(l);
    const arr = [];
    for (let i = 0; i < 9; i++) {
      arr.push(new THREE.Color(hexes[i] !== undefined ? hexes[i] : 0xffffff));
    }
    return arr;
  }

  const PARTICLE_VERT = `
    attribute float aPhase;
    attribute float aSign;
    attribute float aSubM;
    attribute vec3 aPhysPos;

    uniform float uPointSize;
    uniform float uPixelRatio;
    uniform int uColorMode;
    uniform int uSliceMode;
    uniform float uFlowTime;
    uniform float uMVal;
    uniform float uRMax;

    varying float vPhase;
    varying float vSign;
    varying float vSubM;
    varying float vClipped;

    void main() {
      vPhase = aPhase;
      vSign = aSign;
      vSubM = aSubM;
      vClipped = 0.0;

      // Differential quantum probability current: omega ~ m_l / rho^2 (inner flows faster than outer)
      float rhoNorm = length(aPhysPos.xy) / max(1.0, uRMax * 0.38);
      float omega = 0.75 / (0.35 + rhoNorm * rhoNorm);
      float angle = uFlowTime * uMVal * omega;

      float c = cos(angle);
      float s = sin(angle);
      vec3 rotPos = vec3(
        position.x * c + position.z * s,
        position.y,
        -position.x * s + position.z * c
      );
      vec3 rotPhys = vec3(
        aPhysPos.x * c - aPhysPos.y * s,
        aPhysPos.x * s + aPhysPos.y * c,
        aPhysPos.z
      );

      // Recompute complex phase from current rotated position (guarded against atan(0,0) NaN on Windows GPUs)
      if (uColorMode == 1) {
        float curPhi = (abs(rotPhys.x) + abs(rotPhys.y)) > 1e-5 ? atan(rotPhys.y, rotPhys.x) : 0.0;
        vPhase = uMVal * curPhi + (aSign < 0.0 ? 3.14159265 : 0.0);
      }

      // Half-cutaway clipping so the analytical cross-section plane is unobstructed
      if (uSliceMode == 1 && rotPhys.z > 0.0) vClipped = 1.0;       // XY slice: open top (+z)
      else if (uSliceMode == 2 && rotPhys.y < 0.0) vClipped = 1.0;  // XZ slice: open front (-y -> +z_three)
      else if (uSliceMode == 3 && rotPhys.x > 0.0) vClipped = 1.0;  // YZ slice: open right (+x)

      vec4 mvPosition = modelViewMatrix * vec4(rotPos, 1.0);
      gl_Position = projectionMatrix * mvPosition;

      float dist = max(1.0, -mvPosition.z);
      // Scale-invariant fine point size relative to orbital radius uRMax (allow higher cap on high-DPR mobile screens)
      float maxPt = max(10.0, 6.5 * uPixelRatio);
      gl_PointSize = clamp((uPointSize * uPixelRatio * uRMax * 1.28) / dist, 1.35, maxPt);
    }
  `;

  const PARTICLE_FRAG = `
    uniform int uColorMode;
    uniform int uFocusedSubshell;
    uniform float uDecompose;
    uniform float uVisibleMs[9];
    uniform vec3 uDecomposeColors[9];
    uniform float uPhaseShift;
    uniform float uOpacity;
    uniform float uCloudBoost;
    uniform int uSliceMode;

    varying float vPhase;
    varying float vSign;
    varying float vSubM;
    varying float vClipped;

    vec3 hsl2rgb(float h, float s, float l) {
      vec3 rgb = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
      return l + s * (rgb - 0.5) * (1.0 - abs(2.0 * l - 1.0));
    }

    void main() {
      if (vClipped > 0.5) discard;

      vec2 cxy = 2.0 * gl_PointCoord - 1.0;
      float r2 = dot(cxy, cxy);
      if (r2 > 1.0) discard;

      // Crisp glowing radial falloff
      float glow = exp(-r2 * 2.9);

      vec3 color;
      float focusDim = 1.0;
      if (uColorMode == 0) {
        // Real orbital: cyan (#38bdf8) for +, coral (#fb7185) for -
        color = vSign >= 0.0 ? vec3(0.22, 0.74, 0.97) : vec3(0.98, 0.44, 0.52);
      } else if (uColorMode == 1) {
        // Complex orbital: pure saturated rainbow (low white floor prevents additive white-clip flashes when particles overlap)
        float hue = fract((vPhase - uPhaseShift) / 6.2831853);
        color = hsl2rgb(hue, 0.96, 0.50);
        focusDim = 0.78;
      } else {
        // Full shell mode: distinct color per subshell l (s, p, d, f, g)
        int sub = int(vPhase + 0.5);
        if (uFocusedSubshell >= 0 && uDecompose > 0.5) {
          if (sub != uFocusedSubshell) discard;
          int mIdx = int(vSubM + 0.5);
          float vis = 0.0;
          color = vec3(1.0);
          for (int i = 0; i < 9; i++) {
            if (i == mIdx) {
              vis = uVisibleMs[i];
              color = uDecomposeColors[i];
              break;
            }
          }
          if (vis < 0.5) discard;
          focusDim = 1.35;
        } else {
          if (sub == 0) color = vec3(0.99, 0.88, 0.28);      // s: warm gold
          else if (sub == 1) color = vec3(0.22, 0.74, 0.97); // p: sky cyan
          else if (sub == 2) color = vec3(0.75, 0.52, 0.99); // d: violet
          else if (sub == 3) color = vec3(0.20, 0.83, 0.60); // f: emerald
          else color = vec3(0.98, 0.44, 0.52);               // g: coral

          if (uFocusedSubshell >= 0) {
            focusDim = (sub == uFocusedSubshell) ? 1.25 : 0.07;
          }
        }
      }

      float sliceDim = uSliceMode == 0 ? 1.0 : 0.48;
      vec3 boostedColor = min(vec3(1.0), color * uCloudBoost);
      gl_FragColor = vec4(boostedColor, min(1.0, glow * uOpacity * sliceDim * focusDim * uCloudBoost));
    }
  `;

  const SLICE_VERT = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const SLICE_FRAG = `
    uniform sampler2D uDataTex;
    uniform int uIsComplex;
    uniform float uPhaseShift;
    uniform float uBgAlpha;
    varying vec2 vUv;

    vec3 hsl2rgb(float h, float s, float l) {
      vec3 rgb = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
      return l + s * (rgb - 0.5) * (1.0 - abs(2.0 * l - 1.0));
    }

    void main() {
      // Soft circular border fade so the plane blends gracefully into space
      vec2 centered = vUv * 2.0 - 1.0;
      float rad = length(centered);
      if (rad > 1.0) discard;
      float edgeFade = smoothstep(1.0, 0.86, rad);

      vec4 data = texture2D(uDataTex, vUv);
      float intensity = data.r;
      float phase = data.g * 6.2831853;
      float isPos = data.b;

      vec3 baseColor;
      if (uIsComplex == 0) {
        baseColor = isPos > 0.5 ? vec3(0.22, 0.74, 0.97) : vec3(0.98, 0.44, 0.52);
      } else {
        float hue = fract((phase - uPhaseShift) / 6.2831853);
        baseColor = hsl2rgb(hue, 0.90, 0.58);
      }

      // Highlight peaks slightly toward white while keeping nodes pure dark
      vec3 litColor = mix(baseColor, vec3(1.0), pow(intensity, 2.4) * 0.45);
      // Solid dark glass backing so nodal rings & lines stand out clearly and occlude back particles
      vec3 bg = vec3(0.035, 0.055, 0.105);
      vec3 finalCol = mix(bg, litColor, intensity);
      float alpha = mix(uBgAlpha, 0.96, intensity) * edgeFade;

      // Subtle outer measurement ring
      if (rad > 0.975) {
        finalCol = vec3(0.35, 0.48, 0.65);
        alpha = 0.65 * edgeFade;
      }

      gl_FragColor = vec4(finalCol, alpha);
    }
  `;

  const ISO_VERT = `
    attribute vec3 aPhysPos;
    attribute float aAmpSign;

    varying vec3 vNormalDir;
    varying vec3 vViewDir;
    varying vec3 vPhysPos;
    varying float vAmpSign;

    void main() {
      vPhysPos = aPhysPos;
      vAmpSign = aAmpSign;
      vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
      vNormalDir = normalize(normalMatrix * normal);
      vViewDir = normalize(-mvPos.xyz);
      gl_Position = projectionMatrix * mvPos;
    }
  `;

  const ISO_FRAG = `
    uniform int uIsoMode;     // 0: fixed color (Real/FullShell), 1: complex rainbow phase
    uniform vec3 uBaseColor;
    uniform float uMVal;
    uniform float uPhaseShift;
    uniform float uOpacity;

    varying vec3 vNormalDir;
    varying vec3 vViewDir;
    varying vec3 vPhysPos;
    varying float vAmpSign;

    vec3 hsl2rgb(float h, float s, float l) {
      vec3 rgb = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
      return l + s * (rgb - 0.5) * (1.0 - abs(2.0 * l - 1.0));
    }

    void main() {
      vec3 N = normalize(vNormalDir);
      if (!gl_FrontFacing) N = -N;
      vec3 V = normalize(vViewDir);

      // Clean studio 3-point lighting
      vec3 L1 = normalize(vec3(0.55, 0.85, 0.65));
      vec3 L2 = normalize(vec3(-0.7, -0.35, -0.45));
      float diff1 = max(dot(N, L1), 0.0);
      float diff2 = max(dot(N, L2), 0.0) * 0.35;
      vec3 H = normalize(L1 + V);
      float spec = pow(max(dot(N, H), 0.0), 36.0) * 0.42;
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.6);

      vec3 col = uBaseColor;
      if (uIsoMode == 1) {
        float phi = atan(vPhysPos.y, vPhysPos.x);
        float phase = uMVal * phi + (vAmpSign < 0.0 ? 3.14159265 : 0.0);
        float hue = fract((phase - uPhaseShift) / 6.2831853);
        col = hsl2rgb(hue, 0.86, 0.56);
      }

      vec3 lit = col * (0.34 + 0.68 * diff1 + diff2) + vec3(1.0) * spec + col * fresnel * 0.35;
      float alpha;
      if (uOpacity >= 0.98) {
        alpha = 1.0;
      } else {
        // Order-tolerant Fresnel glass: sheer interior reveals inner lobes & nodes without harsh sorting tears
        float coreAlpha = uOpacity * 0.42;
        alpha = clamp(coreAlpha + fresnel * (0.24 + uOpacity * 0.32), 0.05, 0.88);
      }
      gl_FragColor = vec4(lit, alpha);
    }
  `;

  const STREAMLINE_VERT = `
    attribute float aT;
    attribute float aRho;
    attribute float aSeed;

    uniform float uStreamTime;
    uniform float uMVal;
    uniform float uRMax;

    varying float vT;
    varying float vPulse;

    void main() {
      vT = aT;
      // Gentle Windy-style traveling shimmer per streamline
      vPulse = 0.62 + 0.38 * sin(uStreamTime * 1.45 + aSeed * 6.2831853);

      // Differential quantum probability current angular velocity: omega ~ m_l / rho^2
      // Softening 0.05 keeps peak linear speed below minRho (0.14*rMax), so both omega and v=rho*omega strictly decrease outward
      float rhoNorm = aRho / max(1.0, uRMax * 0.38);
      float omega = 0.48 / (0.05 + rhoNorm * rhoNorm);
      float angle = uStreamTime * uMVal * omega;

      float c = cos(angle);
      float s = sin(angle);
      // Rotate around Three.js Y axis (physics +Z axis)
      vec3 rotPos = vec3(
        position.x * c + position.z * s,
        position.y,
        -position.x * s + position.z * c
      );

      gl_Position = projectionMatrix * modelViewMatrix * vec4(rotPos, 1.0);
    }
  `;

  const STREAMLINE_FRAG = `
    varying float vT;
    varying float vPulse;

    void main() {
      // Smooth comet-like tail fade -> crisp luminous head
      float tailFade = pow(clamp(vT, 0.0, 1.0), 1.85);
      vec3 tailCol = vec3(0.55, 0.88, 1.0);
      vec3 headCol = vec3(0.98, 0.99, 1.0);
      vec3 col = mix(tailCol, headCol, smoothstep(0.35, 1.0, vT));
      float alpha = tailFade * 0.92 * vPulse;
      if (alpha < 0.02) discard;
      gl_FragColor = vec4(col, alpha);
    }
  `;

  class OrbitalScene {
    constructor(container) {
      this.container = container;
      this.state = {
        n: 2,
        l: 1,
        m: 0,
        isComplex: false,
        showFullShell: false,
        focusedSubshell: -1,
        decomposeSubshell: false,
        visibleMs: [1, 1, 1, 1, 1, 1, 1, 1, 1],
        displayMode: 'cloud', // 'cloud' | 'iso' | 'both'
        isoProb: 0.90,
        isoOpacity: 1.0,
        sliceMode: 'none', // 'none' | 'xy' | 'xz' | 'yz'
        showCutawayCloud: false,
        showRadialNodes: false,
        showAngularNodes: false,
        showAxes: true,
        lockScale: true,
        particleCount: 32000,
        flowMode: 'particles', // 'particles' | 'arrows'
        animatePhase: true,
        autoRotate: true
      };

      this.currentRMax = 17.45;
      this.lockedRMax = 17.45;
      this.maxSampleCount = 60000;
      this.phaseShift = 0;
      this.flowTime = 0;
      this.streamTime = 0;
      this.clock = new THREE.Clock();
      this.disposed = false;
      this._mobileSheetOffset = 0;
      this._targetSheetOffset = 0;
      this._mobileZoomScale = 1.0;
      this._targetZoomScale = 1.0;

      this._initRenderer();
      this._initScene();
      this._initAxes();
      this._initNucleus();
      this._initSliceMesh();
      this._initNodeGroups();
      this._initIsoGroup();
      this._initFlowArrows();
      this._initSpinGroup();
      this._bindResize();
      this._animate();
    }

    _initRenderer() {
      const w = this.container.clientWidth || 800;
      const h = this.container.clientHeight || 600;

      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true
      });
      // Clear to opaque alpha (1.0) while keeping alpha:true context:
      // 1) Avoids Windows DWM MPO hardware-overlay dark flicker caused by alpha:false
      // 2) Avoids cross-GPU PCIe copy flicker caused by powerPreference:'high-performance'
      // 3) Ensures valid premultiplied alpha (A = 1.0 everywhere) so Chromium never bright-flashes
      this.renderer.setClearColor(0x03050a, 1.0);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h);
      this._lastW = w;
      this._lastH = h;
      this.container.appendChild(this.renderer.domElement);

      this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 1000);
      this.camera.position.set(22, 16, 26);

      this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.06;
      this.controls.rotateSpeed = 0.75;
      this.controls.zoomSpeed = 0.9;
      this.controls.enablePan = true;
      this.controls.screenSpacePanning = true;
      this.controls.panSpeed = 0.85;
      this.controls.autoRotate = true;
      this.controls.autoRotateSpeed = 1.25;
    }

    _initScene() {
      this.scene = new THREE.Scene();
      this.pointsMesh = null;
    }

    _createAxisLabel(text, colorHex) {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.font = 'bold 38px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = colorHex;
      ctx.fillText(text, 32, 32);

      const tex = new THREE.CanvasTexture(canvas);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(2.2, 2.2, 1);
      return sprite;
    }

    _initAxes() {
      this.axesGroup = new THREE.Group();

      // Physics +X -> Three (1, 0, 0)
      // Physics +Y -> Three (0, 0, -1)
      // Physics +Z -> Three (0, 1, 0) [UP]
      const makeLine = (dir, color) => {
        const geom = new THREE.BufferGeometry().setFromPoints([
          dir.clone().multiplyScalar(-1),
          dir.clone()
        ]);
        const mat = new THREE.LineBasicMaterial({
          color: color,
          transparent: true,
          opacity: 0.45
        });
        return new THREE.Line(geom, mat);
      };

      this.axesGroup.add(makeLine(new THREE.Vector3(1, 0, 0), 0xf87171));
      this.axesGroup.add(makeLine(new THREE.Vector3(0, 0, -1), 0x4ade80));
      this.axesGroup.add(makeLine(new THREE.Vector3(0, 1, 0), 0x60a5fa));

      this.labelX = this._createAxisLabel('X', '#f87171');
      this.labelY = this._createAxisLabel('Y', '#4ade80');
      this.labelZ = this._createAxisLabel('Z', '#60a5fa');

      this.labelX.position.set(1.12, 0, 0);
      this.labelY.position.set(0, 0, -1.12);
      this.labelZ.position.set(0, 1.12, 0);

      this.axesGroup.add(this.labelX, this.labelY, this.labelZ);
      this.scene.add(this.axesGroup);
    }

    _initNucleus() {
      const geom = new THREE.SphereGeometry(0.14, 16, 16);
      const mat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
      this.nucleus = new THREE.Mesh(geom, mat);
      this.scene.add(this.nucleus);
    }

    _initSliceMesh() {
      this.sliceRes = 220;
      this.sliceBuffer = new Uint8Array(this.sliceRes * this.sliceRes * 4);
      this.sliceTex = new THREE.DataTexture(
        this.sliceBuffer,
        this.sliceRes,
        this.sliceRes,
        THREE.RGBAFormat
      );
      this.sliceTex.magFilter = THREE.LinearFilter;
      this.sliceTex.minFilter = THREE.LinearFilter;

      const geom = new THREE.PlaneGeometry(2, 2);
      this.sliceMat = new THREE.ShaderMaterial({
        vertexShader: SLICE_VERT,
        fragmentShader: SLICE_FRAG,
        uniforms: {
          uDataTex: { value: this.sliceTex },
          uIsComplex: { value: 0 },
          uPhaseShift: { value: 0 },
          uBgAlpha: { value: 0.88 }
        },
        transparent: true,
        side: THREE.DoubleSide,
        depthTest: true,
        depthWrite: true
      });

      this.sliceMesh = new THREE.Mesh(geom, this.sliceMat);
      this.sliceMesh.renderOrder = 1;
      this.sliceMesh.visible = false;
      this.isCurrentSliceNodal = false;
      this.scene.add(this.sliceMesh);
    }

    _initNodeGroups() {
      this.radialNodesGroup = new THREE.Group();
      this.angularNodesGroup = new THREE.Group();
      this.radialNodesGroup.visible = false;
      this.angularNodesGroup.visible = false;
      this.scene.add(this.radialNodesGroup);
      this.scene.add(this.angularNodesGroup);
    }

    _initIsoGroup() {
      this.isoGroup = new THREE.Group();
      this.isoGroup.visible = false;
      this.cachedIsoField = null;
      this.decomposedIsoCache = {};
      this.isoMaterials = [];
      this._wasInsideShell = false;
      this._insideBadgeDismissed = false;
      this.scene.add(this.isoGroup);

      const closeBtn = document.getElementById('inside-shell-close');
      if (closeBtn) {
        const dismiss = (e) => {
          e.stopPropagation();
          this._insideBadgeDismissed = true;
          this._wasInsideShell = false;
          const badge = document.getElementById('inside-shell-badge');
          if (badge) badge.classList.remove('visible');
        };
        closeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        closeBtn.addEventListener('click', dismiss);
      }
    }

    _initSpinGroup() {
      this.spinGroup = new THREE.Group();
      this.spinGroup.visible = false;
      this.spinPulse = 0;
      this.spinVisualState = { visible: false, ms: 0.5, pauliPair: false };

      const makeArrow = (colorHex, dirSign) => {
        const g = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.92,
          depthWrite: false
        });
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.35, 14), mat);
        shaft.position.y = dirSign * 0.15;
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.42, 16), mat);
        head.position.y = dirSign * 0.95;
        if (dirSign < 0) head.rotation.z = Math.PI;
        g.add(shaft, head);
        g.renderOrder = 5;
        return g;
      };

      this.spinArrowUp = makeArrow(0x38bdf8, 1);
      this.spinArrowDown = makeArrow(0xfb7185, -1);

      // Subtle equatorial magnetic moment halo (visible for unpaired electron, vanishes on Pauli pairing)
      const haloGeom = new THREE.TorusGeometry(0.72, 0.028, 12, 48);
      this.spinHaloMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.58,
        depthWrite: false
      });
      this.spinHalo = new THREE.Mesh(haloGeom, this.spinHaloMat);
      this.spinHalo.rotation.x = Math.PI * 0.5;
      this.spinHalo.renderOrder = 4;

      // Secondary outer pulse ring for crisp click feedback
      const pulseGeom = new THREE.TorusGeometry(0.95, 0.02, 10, 48);
      this.spinPulseMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.0,
        depthWrite: false
      });
      this.spinPulseRing = new THREE.Mesh(pulseGeom, this.spinPulseMat);
      this.spinPulseRing.rotation.x = Math.PI * 0.5;
      this.spinPulseRing.renderOrder = 4;

      this.spinGroup.add(this.spinArrowUp, this.spinArrowDown, this.spinHalo, this.spinPulseRing);
      this.scene.add(this.spinGroup);
    }

    setSpinVisual(visible, ms, pauliPair, triggerPulse) {
      this.spinVisualState = { visible: !!visible, ms: ms, pauliPair: !!pauliPair };
      if (!this.spinGroup) return;
      this.spinGroup.visible = !!visible;
      if (!visible) return;

      if (pauliPair) {
        this.spinArrowUp.visible = true;
        this.spinArrowDown.visible = true;
        this.spinArrowUp.position.x = -0.26;
        this.spinArrowDown.position.x = 0.26;
        this.spinHalo.visible = false;
        this.spinPulseMat.color.setHex(0x34d399);
      } else if (ms > 0) {
        this.spinArrowUp.visible = true;
        this.spinArrowDown.visible = false;
        this.spinArrowUp.position.x = 0;
        this.spinHalo.visible = true;
        this.spinHaloMat.color.setHex(0x38bdf8);
        this.spinPulseMat.color.setHex(0x38bdf8);
      } else {
        this.spinArrowUp.visible = false;
        this.spinArrowDown.visible = true;
        this.spinArrowDown.position.x = 0;
        this.spinHalo.visible = true;
        this.spinHaloMat.color.setHex(0xfb7185);
        this.spinPulseMat.color.setHex(0xfb7185);
      }

      if (triggerPulse) {
        this.spinPulse = 1.0;
      }
      this._updateSpinGroupScale();
    }

    _updateSpinGroupScale() {
      if (!this.spinGroup) return;
      const refR = this.state.lockScale ? this.lockedRMax : this.currentRMax;
      const baseScale = Math.max(1.8, refR * 0.24);
      const pop = 1 + 0.16 * Math.sin(this.spinPulse * Math.PI);
      this.spinGroup.scale.setScalar(baseScale * pop);
    }

    _makeIsoMaterial(isoMode, hexColor, opacity, depthWrite) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: ISO_VERT,
        fragmentShader: ISO_FRAG,
        uniforms: {
          uIsoMode: { value: isoMode },
          uBaseColor: { value: new THREE.Color(hexColor) },
          uMVal: { value: this.state.m },
          uPhaseShift: { value: this.phaseShift },
          uOpacity: { value: opacity }
        },
        transparent: !depthWrite,
        side: THREE.FrontSide,
        depthWrite: depthWrite,
        depthFunc: THREE.LessEqualDepth
      });
      this.isoMaterials.push(mat);
      return mat;
    }

    _addIsoMeshWithPrepass(geom, mat, isGlassOverlay) {
      const mesh = new THREE.Mesh(geom, mat);
      mesh.renderOrder = isGlassOverlay || this.state.isoOpacity < 0.98 ? 3 : 1;
      this.isoGroup.add(mesh);
    }

    _rebuildIsosurface(forceRecomputeField) {
      this._clearGroup(this.isoGroup);
      this.isoMaterials = [];

      const { n, l, m, isComplex, showFullShell, displayMode, isoProb, sliceMode } = this.state;
      const shouldShow = displayMode !== 'cloud' && sliceMode === 'none';
      this.isoGroup.visible = shouldShow;
      if (!shouldShow || !global.IsosurfaceEngine) return;

      const isGlassOverlay = displayMode === 'both';
      const opacity = this.state.isoOpacity;
      const depthWrite = opacity >= 0.98;

      // Decomposed subshell mode: render individual color-coded m_l orbitals (e.g. p_x, p_y, p_z)
      if (showFullShell && this.state.focusedSubshell >= 1 && this.state.decomposeSubshell) {
        const targetL = this.state.focusedSubshell;
        const cols = getDecomposeColorsHex(targetL);
        const vis = this.state.visibleMs;
        const isOpaque = opacity >= 0.98;
        const rExt = global.HydrogenMath.getMaxRadius(n, targetL);

        for (let mIdx = 0; mIdx < 2 * targetL + 1; mIdx++) {
          if (!vis[mIdx]) continue;
          const mVal = mIdx - targetL;
          const cacheKey = `${n}_${targetL}_${mVal}`;
          if (!this.decomposedIsoCache[cacheKey]) {
            this.decomposedIsoCache[cacheKey] = global.IsosurfaceEngine.buildScalarField(
              n,
              targetL,
              mVal,
              false,
              false,
              rExt,
              38
            );
          }
          const field = this.decomposedIsoCache[cacheKey];
          const isoLevel = global.IsosurfaceEngine.getIsoLevelForProbability(field, isoProb);
          const col = cols[mIdx] || 0x38bdf8;

          const posGeom = global.IsosurfaceEngine.extractGeometry(field, isoLevel, 1);
          if (posGeom.attributes.position.count > 0) {
            const posMat = this._makeIsoMaterial(0, col, opacity, depthWrite);
            const posMesh = new THREE.Mesh(posGeom, posMat);
            posMesh.renderOrder = isOpaque ? 1 : 3;
            this.isoGroup.add(posMesh);
          } else {
            posGeom.dispose();
          }

          const negGeom = global.IsosurfaceEngine.extractGeometry(field, isoLevel, -1);
          if (negGeom.attributes.position.count > 0) {
            const negMat = this._makeIsoMaterial(0, col, opacity, depthWrite);
            const negMesh = new THREE.Mesh(negGeom, negMat);
            negMesh.renderOrder = isOpaque ? 1 : 3;
            this.isoGroup.add(negMesh);
          } else {
            negGeom.dispose();
          }
        }
        return;
      }

      // Exact analytic sphere(s) for 100% spherically symmetric states (all s-orbitals & Full Shell / focused subshell)
      if (showFullShell || l === 0) {
        const subColorsHex = [0xfde047, 0x38bdf8, 0xc084fc, 0x34d399, 0xfb7185];
        const shells = [];

        if (showFullShell) {
          const hasFocusedSub = this.state.focusedSubshell >= 0;
          const targetL = hasFocusedSub ? this.state.focusedSubshell : l;
          const rIso = global.IsosurfaceEngine.getSphericalIsoRadius(
            n,
            targetL,
            !hasFocusedSub,
            isoProb
          );
          const col = hasFocusedSub ? subColorsHex[targetL] || 0xe2e8f0 : 0xe2e8f0;
          shells.push({ r: rIso, sign: 1, col: col });
        } else {
          // Single s-orbital: render ALL concentric inner & outer shells with alternating +ψ / -ψ colors
          const sShells = global.IsosurfaceEngine.getSphericalIsoShells(n, isoProb);
          for (let i = 0; i < sShells.length; i++) {
            shells.push({
              r: sShells[i].r,
              sign: sShells[i].sign,
              col: sShells[i].sign >= 0 ? 0x38bdf8 : 0xfb7185
            });
          }
        }

        const isOpaque = opacity >= 0.98;
        for (let sIdx = 0; sIdx < shells.length; sIdx++) {
          const sh = shells[sIdx];
          const geom = new THREE.SphereGeometry(sh.r, 64, 48);
          const posAttr = geom.attributes.position;
          const physArr = new Float32Array(posAttr.count * 3);
          const signArr = new Float32Array(posAttr.count);
          for (let i = 0; i < posAttr.count; i++) {
            physArr[i * 3] = posAttr.getX(i);
            physArr[i * 3 + 1] = -posAttr.getZ(i);
            physArr[i * 3 + 2] = posAttr.getY(i);
            signArr[i] = sh.sign;
          }
          geom.setAttribute('aPhysPos', new THREE.BufferAttribute(physArr, 3));
          geom.setAttribute('aAmpSign', new THREE.BufferAttribute(signArr, 1));

          const mat = this._makeIsoMaterial(0, sh.col, opacity, depthWrite);
          const mesh = new THREE.Mesh(geom, mat);
          // Strict inside-out renderOrder for concentric translucent shells
          mesh.userData.shellOrder = sIdx;
          mesh.renderOrder = isOpaque ? 1 : 3 + sIdx;
          this.isoGroup.add(mesh);
        }
        return;
      }

      // Axially symmetric orbitals (all Complex eigenstates & Real m=0 like p_z, d_z^2, f_z^3):
      // Extract ultra-smooth 2D meridian contours (140x280) and revolve 360° around Z!
      const useAxialRevolve = !showFullShell && l > 0 && (isComplex || m === 0);
      if (useAxialRevolve) {
        if (
          forceRecomputeField ||
          !this.cachedIsoField ||
          !this.cachedIsoField.isAxial ||
          this.cachedIsoField.n !== n ||
          this.cachedIsoField.l !== l ||
          this.cachedIsoField.m !== m ||
          this.cachedIsoField.isComplex !== isComplex
        ) {
          this.cachedIsoField = global.IsosurfaceEngine.buildAxialField2D(
            n,
            l,
            m,
            isComplex,
            this.currentRMax
          );
        }
        const aField = this.cachedIsoField;
        const aLevel = global.IsosurfaceEngine.getAxialIsoLevelForProbability(aField, isoProb);
        const isoShaderMode = isComplex ? 1 : 0;

        const posGeom = global.IsosurfaceEngine.extractAxialRevolvedGeometry(aField, aLevel, 1, 64);
        if (posGeom.attributes.position.count > 0) {
          const posMat = this._makeIsoMaterial(isoShaderMode, 0x38bdf8, opacity, depthWrite);
          this._addIsoMeshWithPrepass(posGeom, posMat, isGlassOverlay);
        } else {
          posGeom.dispose();
        }

        const negGeom = global.IsosurfaceEngine.extractAxialRevolvedGeometry(aField, aLevel, -1, 64);
        if (negGeom.attributes.position.count > 0) {
          const negMat = this._makeIsoMaterial(
            isoShaderMode,
            isComplex ? 0x38bdf8 : 0xfb7185,
            opacity,
            depthWrite
          );
          this._addIsoMeshWithPrepass(negGeom, negMat, isGlassOverlay);
        } else {
          negGeom.dispose();
        }
        return;
      }

      if (
        forceRecomputeField ||
        !this.cachedIsoField ||
        this.cachedIsoField.isAxial ||
        this.cachedIsoField.n !== n ||
        this.cachedIsoField.l !== l ||
        this.cachedIsoField.m !== m ||
        this.cachedIsoField.isComplex !== isComplex ||
        this.cachedIsoField.showFullShell !== showFullShell
      ) {
        this.cachedIsoField = global.IsosurfaceEngine.buildScalarField(
          n,
          l,
          m,
          isComplex,
          showFullShell,
          this.currentRMax,
          64
        );
      }

      const field = this.cachedIsoField;
      const isoLevel = global.IsosurfaceEngine.getIsoLevelForProbability(field, isoProb);

      if (showFullShell) {
        const geom = global.IsosurfaceEngine.extractGeometry(field, isoLevel, 1);
        const mat = this._makeIsoMaterial(0, 0xe2e8f0, opacity, depthWrite);
        this._addIsoMeshWithPrepass(geom, mat, isGlassOverlay);
      } else if (isComplex) {
        // Extract +amp (phase offset 0) and -amp (phase offset +pi) shells separately so radial/polar nodes stay razor-clean
        const posGeom = global.IsosurfaceEngine.extractGeometry(field, isoLevel, 1);
        if (posGeom.attributes.position.count > 0) {
          const posMat = this._makeIsoMaterial(1, 0x38bdf8, opacity, depthWrite);
          this._addIsoMeshWithPrepass(posGeom, posMat, isGlassOverlay);
        } else {
          posGeom.dispose();
        }

        const negGeom = global.IsosurfaceEngine.extractGeometry(field, isoLevel, -1);
        if (negGeom.attributes.position.count > 0) {
          const negMat = this._makeIsoMaterial(1, 0x38bdf8, opacity, depthWrite);
          this._addIsoMeshWithPrepass(negGeom, negMat, isGlassOverlay);
        } else {
          negGeom.dispose();
        }
      } else {
        // Real orbital: separate +psi (cyan) and -psi (coral) lobes
        const posGeom = global.IsosurfaceEngine.extractGeometry(field, isoLevel, 1);
        if (posGeom.attributes.position.count > 0) {
          const posMat = this._makeIsoMaterial(0, 0x38bdf8, opacity, depthWrite);
          this._addIsoMeshWithPrepass(posGeom, posMat, isGlassOverlay);
        } else {
          posGeom.dispose();
        }

        const negGeom = global.IsosurfaceEngine.extractGeometry(field, isoLevel, -1);
        if (negGeom.attributes.position.count > 0) {
          const negMat = this._makeIsoMaterial(0, 0xfb7185, opacity, depthWrite);
          this._addIsoMeshWithPrepass(negGeom, negMat, isGlassOverlay);
        } else {
          negGeom.dispose();
        }
      }
    }

    _syncVisibility() {
      const { sliceMode, showCutawayCloud, displayMode } = this.state;
      if (this.pointsMesh) {
        if (sliceMode !== 'none') {
          this.pointsMesh.visible = showCutawayCloud;
        } else {
          this.pointsMesh.visible = displayMode !== 'iso';
        }
      }
      if (this.isoGroup) {
        this.isoGroup.visible = sliceMode === 'none' && displayMode !== 'cloud';
      }
      if (this.flowArrowsGroup) {
        this.flowArrowsGroup.visible =
          !this.state.showFullShell &&
          this.state.isComplex &&
          this.state.m !== 0 &&
          this.state.flowMode === 'arrows' &&
          sliceMode === 'none';
      }
    }

    _initFlowArrows() {
      this.flowArrowsGroup = new THREE.Group();
      this.flowArrowsGroup.visible = false;
      this.flowArrowsGroup.renderOrder = 5;
      this.streamlinesMesh = null;
      this.scene.add(this.flowArrowsGroup);
    }

    _clearFlowArrows() {
      if (!this.flowArrowsGroup) return;
      if (this.streamlinesMesh) {
        this.flowArrowsGroup.remove(this.streamlinesMesh);
        if (this.streamlinesMesh.geometry) this.streamlinesMesh.geometry.dispose();
        if (this.streamlinesMesh.material) this.streamlinesMesh.material.dispose();
        this.streamlinesMesh = null;
      }
    }

    _rebuildFlowArrows(physPositions, signs, rMax) {
      this._clearFlowArrows();
      const { m, isComplex, showFullShell } = this.state;
      if (showFullShell || !isComplex || m === 0 || !physPositions) return;

      const totalPts = Math.floor(physPositions.length / 3);
      const scanLimit = Math.min(totalPts, 14000);
      const minRho = rMax * 0.14;
      const minDistSq = (rMax * 0.20) * (rMax * 0.20);
      const maxStreams = 84;
      const chosen = [];

      for (let i = 0; i < scanLimit && chosen.length < maxStreams; i++) {
        const px = physPositions[i * 3];
        const py = physPositions[i * 3 + 1];
        const pz = physPositions[i * 3 + 2];
        const rho = Math.hypot(px, py);
        if (rho < minRho) continue;

        let tooClose = false;
        for (let j = 0; j < chosen.length; j++) {
          const c = chosen[j];
          const dx = px - c.px;
          const dy = py - c.py;
          const dz = pz - c.pz;
          if (dx * dx + dy * dy + dz * dz < minDistSq) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) {
          chosen.push({ px, py, pz, rho });
        }
      }

      if (chosen.length === 0) return;

      const arcSegs = 16;
      // Each streamline has `arcSegs` curve segments + 2 tiny chevron tip wings
      const segsPerStream = arcSegs + 2;
      const totalVerts = chosen.length * segsPerStream * 2;
      const positions = new Float32Array(totalVerts * 3);
      const aT = new Float32Array(totalVerts);
      const aRho = new Float32Array(totalVerts);
      const aSeed = new Float32Array(totalVerts);

      const sign = Math.sign(m);
      let vIdx = 0;

      const pushVert = (px, py, pz, tVal, rhoVal, seedVal) => {
        // Physics (x, y, z) -> Three.js (x, z, -y)
        positions[vIdx * 3] = px;
        positions[vIdx * 3 + 1] = pz;
        positions[vIdx * 3 + 2] = -py;
        aT[vIdx] = tVal;
        aRho[vIdx] = rhoVal;
        aSeed[vIdx] = seedVal;
        vIdx++;
      };

      for (let s = 0; s < chosen.length; s++) {
        const { px, py, pz, rho } = chosen[s];
        const phiHead = Math.atan2(py, px);
        const seed = (s * 0.61803398875) % 1;

        // Longer graceful arc where probability current flows faster (inner faster than outer)
        const speedScale = Math.min(1.85, Math.max(0.65, (0.42 * rMax) / rho));
        const arcSpan = Math.min(0.88, Math.max(0.36, 0.48 * speedScale));

        for (let k = 0; k < arcSegs; k++) {
          const t0 = k / arcSegs;
          const t1 = (k + 1) / arcSegs;
          const phi0 = phiHead - sign * arcSpan * (1 - t0);
          const phi1 = phiHead - sign * arcSpan * (1 - t1);

          pushVert(rho * Math.cos(phi0), rho * Math.sin(phi0), pz, t0, rho, seed);
          pushVert(rho * Math.cos(phi1), rho * Math.sin(phi1), pz, t1, rho, seed);
        }

        // Delicate micro-chevron at the leading head (Windy-style direction cue)
        const headX = rho * Math.cos(phiHead);
        const headY = rho * Math.sin(phiHead);
        const tx = -Math.sin(phiHead) * sign;
        const ty = Math.cos(phiHead) * sign;
        const rx = Math.cos(phiHead);
        const ry = Math.sin(phiHead);
        const wingLen = rMax * 0.032;
        const backDist = wingLen * 0.88;
        const sideDist = wingLen * 0.42;

        // Left & right fine chevron wings
        const w1x = headX - tx * backDist + rx * sideDist;
        const w1y = headY - ty * backDist + ry * sideDist;
        const w2x = headX - tx * backDist - rx * sideDist;
        const w2y = headY - ty * backDist - ry * sideDist;

        pushVert(w1x, w1y, pz, 0.72, rho, seed);
        pushVert(headX, headY, pz, 1.0, rho, seed);

        pushVert(w2x, w2y, pz, 0.72, rho, seed);
        pushVert(headX, headY, pz, 1.0, rho, seed);
      }

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geom.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
      geom.setAttribute('aRho', new THREE.BufferAttribute(aRho, 1));
      geom.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 1));

      const mat = new THREE.ShaderMaterial({
        vertexShader: STREAMLINE_VERT,
        fragmentShader: STREAMLINE_FRAG,
        uniforms: {
          uStreamTime: { value: this.streamTime },
          uMVal: { value: m },
          uRMax: { value: rMax }
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });

      this.streamlinesMesh = new THREE.LineSegments(geom, mat);
      this.streamlinesMesh.renderOrder = 5;
      this.flowArrowsGroup.add(this.streamlinesMesh);
    }

    _clearGroup(group) {
      while (group.children.length > 0) {
        const obj = group.children[0];
        group.remove(obj);
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) obj.material.dispose();
      }
    }

    _makeCircleRing(radius, color, opacity) {
      const pts = [];
      const segs = 64;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
      }
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: color,
        transparent: true,
        opacity: opacity,
        depthWrite: false
      });
      return new THREE.Line(geom, mat);
    }

    /**
     * Build exact 3D golden radial nodal spheres at roots of R_{nl}(r) = 0
     */
    _rebuildRadialNodes() {
      this._clearGroup(this.radialNodesGroup);
      const { n, l } = this.state;
      const dist = global.HydrogenMath.getRadialDistribution(n, l, 320);

      dist.nodes.forEach((rNode) => {
        // Fresnel glass-bubble shader: ultra-clear center + crisp golden silhouette rim
        const sGeom = new THREE.SphereGeometry(rNode, 48, 32);
        const sMat = new THREE.ShaderMaterial({
          vertexShader: `
            varying vec3 vNormalDir;
            varying vec3 vViewDir;
            void main() {
              vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
              vNormalDir = normalize(normalMatrix * normal);
              vViewDir = normalize(-mvPos.xyz);
              gl_Position = projectionMatrix * mvPos;
            }
          `,
          fragmentShader: `
            varying vec3 vNormalDir;
            varying vec3 vViewDir;
            void main() {
              float ndotv = abs(dot(normalize(vNormalDir), normalize(vViewDir)));
              float fresnel = pow(1.0 - ndotv, 2.3);
              float alpha = mix(0.025, 0.38, fresnel);
              gl_FragColor = vec4(0.985, 0.75, 0.14, alpha);
            }
          `,
          transparent: true,
          side: THREE.FrontSide,
          depthWrite: false
        });
        const sphere = new THREE.Mesh(sGeom, sMat);
        sphere.renderOrder = 3;
        this.radialNodesGroup.add(sphere);
      });
    }

    /**
     * Build exact 3D angular nodal planes & cones from P_l^{|m|}(cos theta) = 0 and trig(m phi) = 0
     */
    _rebuildAngularNodes() {
      this._clearGroup(this.angularNodesGroup);
      const { l, m, isComplex } = this.state;
      if (l === 0) return;

      const extent = this.currentRMax * 0.88;
      const mAbs = Math.abs(m);
      const planeColor = 0x7dd3fc;

      const makeSurfaceMat = () =>
        new THREE.MeshBasicMaterial({
          color: planeColor,
          transparent: true,
          opacity: 0.16,
          side: THREE.DoubleSide,
          depthWrite: false
        });

      // 1. Find all polar nodal roots u = cos(theta) in (-1, 1) where P_l^{|m|}(u) = 0
      const SAMPLES = 240;
      const polarRoots = [];
      let prevU = -0.999;
      let prevP = global.HydrogenMath.assocLegendre(l, mAbs, prevU);
      for (let i = 1; i <= SAMPLES; i++) {
        const u = -0.999 + (1.998 * i) / SAMPLES;
        const p = global.HydrogenMath.assocLegendre(l, mAbs, u);
        if (Math.abs(p) < 1e-9) {
          polarRoots.push(u);
        } else if (prevP * p < 0) {
          let a = prevU;
          let b = u;
          let fa = prevP;
          for (let iter = 0; iter < 18; iter++) {
            const mid = 0.5 * (a + b);
            const fm = global.HydrogenMath.assocLegendre(l, mAbs, mid);
            if (fa * fm <= 0) b = mid;
            else {
              a = mid;
              fa = fm;
            }
          }
          polarRoots.push(0.5 * (a + b));
        }
        prevU = u;
        prevP = p;
      }

      polarRoots.forEach((uRoot) => {
        if (Math.abs(uRoot) < 1e-3) {
          // Horizontal XY equatorial nodal plane (z = 0)
          const diskGeom = new THREE.CircleGeometry(extent, 56);
          const disk = new THREE.Mesh(diskGeom, makeSurfaceMat());
          disk.rotation.x = -Math.PI / 2;
          disk.renderOrder = 3;
          this.angularNodesGroup.add(disk);

          const rim = this._makeCircleRing(extent, planeColor, 0.65);
          this.angularNodesGroup.add(rim);
        } else {
          // Nodal cone with apex at origin, polar angle theta = acos(uRoot)
          const h = extent * Math.abs(uRoot);
          const rBase = extent * Math.sqrt(Math.max(0, 1 - uRoot * uRoot));
          const coneGeom = new THREE.ConeGeometry(rBase, h, 48, 1, true);
          const cone = new THREE.Mesh(coneGeom, makeSurfaceMat());
          cone.position.y = uRoot > 0 ? h * 0.5 : -h * 0.5;
          cone.rotation.x = uRoot > 0 ? Math.PI : 0;
          cone.renderOrder = 3;
          this.angularNodesGroup.add(cone);

          const rim = this._makeCircleRing(rBase, planeColor, 0.65);
          rim.position.y = uRoot > 0 ? h : -h;
          this.angularNodesGroup.add(rim);
        }
      });

      // 2. Azimuthal nodal planes (Real mode) OR 1D Z-axis nodal vortex line (Complex mode with m != 0)
      if (!isComplex && m !== 0) {
        for (let k = 0; k < mAbs; k++) {
          const phi = m > 0 ? ((k + 0.5) * Math.PI) / mAbs : (k * Math.PI) / mAbs;
          const diskGeom = new THREE.CircleGeometry(extent, 56);
          const disk = new THREE.Mesh(diskGeom, makeSurfaceMat());
          disk.rotation.y = phi;
          disk.renderOrder = 3;
          this.angularNodesGroup.add(disk);

          const rim = this._makeCircleRing(extent, planeColor, 0.65);
          rim.rotation.x = Math.PI / 2;
          rim.rotation.y = phi;
          this.angularNodesGroup.add(rim);
        }
      } else if (isComplex && m !== 0) {
        // In complex eigenstates with m != 0, sin^|m|(theta) = 0 along the Z-axis (1D nodal vortex line)
        const rodGeom = new THREE.CylinderGeometry(extent * 0.012, extent * 0.012, extent * 2, 16);
        const rodMat = new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.72,
          depthWrite: false
        });
        const rod = new THREE.Mesh(rodGeom, rodMat);
        rod.renderOrder = 3;
        this.angularNodesGroup.add(rod);
      }
    }

    _updateAxesScale(rMax) {
      const len = rMax * 0.92;
      this.axesGroup.scale.set(len, len, len);
      // Keep sprite labels constant relative visual size
      const spriteScale = 0.14;
      this.labelX.scale.set(spriteScale, spriteScale, 1);
      this.labelY.scale.set(spriteScale, spriteScale, 1);
      this.labelZ.scale.set(spriteScale, spriteScale, 1);
      this.nucleus.scale.setScalar(Math.max(0.65, rMax / 36));
      this._updateSpinGroupScale();
    }

    _sliceModeToInt(mode) {
      if (mode === 'xy') return 1;
      if (mode === 'xz') return 2;
      if (mode === 'yz') return 3;
      return 0;
    }

    /**
     * Rebuild the analytical 2D cross-section texture for XY, XZ, or YZ plane
     */
    _updateSlicePlane() {
      const { n, l, m, isComplex, showFullShell, sliceMode } = this.state;
      if (sliceMode === 'none') {
        this.sliceMesh.visible = false;
        this.isCurrentSliceNodal = false;
        return;
      }

      const res = this.sliceRes;
      const extent = this.currentRMax * 0.92;
      const probs = new Float32Array(res * res);
      const phases = new Float32Array(res * res);
      const signs = new Float32Array(res * res);
      let maxProb = 0;

      for (let j = 0; j < res; j++) {
        const v = (j / (res - 1)) * 2 - 1; // [-1, 1]
        for (let i = 0; i < res; i++) {
          const u = (i / (res - 1)) * 2 - 1; // [-1, 1]
          let px = 0, py = 0, pz = 0;
          if (sliceMode === 'xy') {
            px = u * extent;
            py = v * extent;
            pz = 0;
          } else if (sliceMode === 'xz') {
            px = u * extent;
            py = 0;
            pz = v * extent;
          } else if (sliceMode === 'yz') {
            px = 0;
            py = u * extent;
            pz = v * extent;
          }

          const idx = j * res + i;
          if (showFullShell) {
            const p = global.HydrogenMath.evaluateFullShellProb(n, px, py, pz);
            probs[idx] = p;
            phases[idx] = 0;
            signs[idx] = 1;
            if (p > maxProb) maxProb = p;
          } else {
            const ev = global.HydrogenMath.evaluatePsi(n, l, m, px, py, pz, isComplex);
            probs[idx] = ev.prob;
            phases[idx] = ev.phase;
            signs[idx] = ev.sign;
            if (ev.prob > maxProb) maxProb = ev.prob;
          }
        }
      }

      this.isCurrentSliceNodal = maxProb < 1e-10;
      const safeMax = Math.max(maxProb, 1e-10);

      const buf = this.sliceBuffer;
      // Perceptual log-power compression reveals outer shells (e.g. 3s/4s) clearly while keeping nodes pure dark
      const logScale = 1200.0;
      const logDenom = Math.log(1 + logScale);
      for (let k = 0; k < res * res; k++) {
        const rel = this.isCurrentSliceNodal ? 0 : probs[k] / safeMax;
        const normP = Math.pow(Math.log(1 + rel * logScale) / logDenom, 0.75);
        const o = k * 4;
        buf[o] = Math.min(255, Math.round(normP * 255));
        buf[o + 1] = Math.min(255, Math.round((phases[k] / (Math.PI * 2)) * 255));
        buf[o + 2] = signs[k] >= 0 ? 255 : 0;
        buf[o + 3] = 255;
      }

      this.sliceTex.needsUpdate = true;
      this.sliceMesh.scale.set(extent, extent, 1);

      // Orient plane in Three.js coordinates matching (x, z, -y)
      this.sliceMesh.rotation.set(0, 0, 0);
      if (sliceMode === 'xy') {
        // Plane local u->+X, v->+Y_phys (which is -Z_three) => rotate X by -PI/2
        this.sliceMesh.rotation.x = -Math.PI / 2;
      } else if (sliceMode === 'xz') {
        // Plane local u->+X, v->+Z_phys (+Y_three) => identity!
      } else if (sliceMode === 'yz') {
        // Plane local u->+Y_phys (-Z_three), v->+Z_phys (+Y_three) => rotate Y by +PI/2
        this.sliceMesh.rotation.y = Math.PI / 2;
      }

      this.sliceMat.uniforms.uIsComplex.value = !showFullShell && isComplex ? 1 : 0;
      this.sliceMesh.visible = true;
    }

    /**
     * Regenerate the 3D orbital point cloud for new quantum numbers, real/complex mode, or full shell
     */
    updateOrbital(params, adjustCamera) {
      const prevN = this.state.n;
      Object.assign(this.state, params);
      const { n, l, m, isComplex, showFullShell, particleCount, sliceMode } = this.state;

      const sampleCount = Math.max(this.maxSampleCount, particleCount);
      const sampled = showFullShell
        ? global.HydrogenMath.sampleFullShellPoints(n, isComplex, sampleCount)
        : global.HydrogenMath.sampleOrbitalPoints(n, l, m, isComplex, sampleCount);
      this.currentRMax = sampled.rMax;

      // Map physics (x, y, z) -> Three.js (x, z, -y) so physics +Z points UP
      const threePositions = new Float32Array(sampleCount * 3);
      for (let i = 0; i < sampleCount; i++) {
        const px = sampled.positions[i * 3];
        const py = sampled.positions[i * 3 + 1];
        const pz = sampled.positions[i * 3 + 2];
        threePositions[i * 3] = px;
        threePositions[i * 3 + 1] = pz;
        threePositions[i * 3 + 2] = -py;
      }

      if (this.pointsMesh) {
        this.scene.remove(this.pointsMesh);
        this.pointsMesh.geometry.dispose();
        this.pointsMesh.material.dispose();
      }

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(threePositions, 3));
      geom.setAttribute('aPhysPos', new THREE.BufferAttribute(sampled.positions, 3));
      geom.setAttribute('aPhase', new THREE.BufferAttribute(sampled.phases, 1));
      geom.setAttribute('aSign', new THREE.BufferAttribute(sampled.signs, 1));
      geom.setAttribute(
        'aSubM',
        new THREE.BufferAttribute(sampled.subM || new Float32Array(sampleCount), 1)
      );
      geom.setDrawRange(0, Math.min(particleCount, sampleCount));

      const colorMode = showFullShell ? 2 : isComplex ? 1 : 0;
      const activeDecompL = this.state.focusedSubshell >= 1 ? this.state.focusedSubshell : 1;
      this.flowTime = 0;
      const mat = new THREE.ShaderMaterial({
        vertexShader: PARTICLE_VERT,
        fragmentShader: PARTICLE_FRAG,
        uniforms: {
          uPointSize: { value: 2.35 + (n - 1) * 0.25 },
          uPixelRatio: { value: this.renderer.getPixelRatio() },
          uColorMode: { value: colorMode },
          uFocusedSubshell: { value: showFullShell ? this.state.focusedSubshell : -1 },
          uDecompose: { value: showFullShell && this.state.decomposeSubshell ? 1.0 : 0.0 },
          uVisibleMs: { value: this.state.visibleMs.slice(0, 9) },
          uDecomposeColors: { value: buildColorVec3Array(activeDecompL) },
          uPhaseShift: { value: this.phaseShift },
          uFlowTime: { value: 0 },
          uMVal: { value: !showFullShell && isComplex ? m : 0 },
          uRMax: { value: this.state.lockScale ? this.lockedRMax : this.currentRMax },
          uOpacity: { value: Math.min(0.95, 0.66 + (n - 1) * 0.07) },
          uCloudBoost: { value: this._getMobileCloudBoost() },
          uSliceMode: { value: this._sliceModeToInt(sliceMode) }
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.SrcAlphaFactor,
        blendDst: THREE.OneFactor,
        blendEquationAlpha: THREE.AddEquation,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor
      });

      this.pointsMesh = new THREE.Points(geom, mat);
      this.pointsMesh.renderOrder = 2;
      this.scene.add(this.pointsMesh);

      this.cachedIsoField = null;
      this.decomposedIsoCache = {};
      this._updateAxesScale(this.state.lockScale ? this.lockedRMax : this.currentRMax);
      this._updateSlicePlane();
      this._rebuildRadialNodes();
      this._rebuildAngularNodes();
      this._rebuildIsosurface(true);
      this._rebuildFlowArrows(sampled.positions, sampled.signs, this.currentRMax);
      this._syncVisibility();

      if (!this.state.lockScale && (adjustCamera || prevN !== n)) {
        this.fitCameraToOrbital(false);
      }
    }

    setSliceMode(sliceMode) {
      this.state.sliceMode = sliceMode;
      if (this.pointsMesh) {
        this.pointsMesh.material.uniforms.uSliceMode.value = this._sliceModeToInt(sliceMode);
      }
      this._updateSlicePlane();
      this._rebuildIsosurface(false);
      this._syncVisibility();
    }

    setShowCutawayCloud(show) {
      this.state.showCutawayCloud = show;
      this._syncVisibility();
      if (this.sliceMat) {
        this.sliceMat.uniforms.uBgAlpha.value = show ? 0.24 : 0.88;
        this.sliceMat.depthWrite = !show;
        this.sliceMat.needsUpdate = true;
      }
    }

    setDisplayMode(displayMode) {
      this.state.displayMode = displayMode;
      this._rebuildIsosurface(false);
      this._syncVisibility();
    }

    setFlowMode(flowMode) {
      this.state.flowMode = flowMode === 'arrows' ? 'arrows' : 'particles';
      if (this.state.flowMode === 'arrows') {
        // Keep electron cloud positions strictly stationary (stationary state |psi|^2)
        // while phase color evolution continues smoothly and curved streamlines glide along J
        this.flowTime = 0;
        if (this.pointsMesh) {
          this.pointsMesh.material.uniforms.uFlowTime.value = 0;
        }
      }
      this._syncVisibility();
    }

    setIsoProb(prob) {
      this.state.isoProb = prob;
      if (this.state.displayMode !== 'cloud' && this.state.sliceMode === 'none') {
        this._rebuildIsosurface(false);
      }
    }

    setIsoOpacity(opacity) {
      this.state.isoOpacity = Math.max(0.1, Math.min(1.0, opacity));
      const isOpaque = this.state.isoOpacity >= 0.98;
      for (let i = 0; i < this.isoMaterials.length; i++) {
        const mat = this.isoMaterials[i];
        mat.uniforms.uOpacity.value = this.state.isoOpacity;
        mat.transparent = !isOpaque;
        mat.depthWrite = isOpaque;
        mat.needsUpdate = true;
      }
      for (let i = 0; i < this.isoGroup.children.length; i++) {
        const child = this.isoGroup.children[i];
        const ord = child.userData && typeof child.userData.shellOrder === 'number' ? child.userData.shellOrder : 0;
        child.renderOrder = isOpaque ? 1 : 3 + ord;
      }
    }

    setShowRadialNodes(show) {
      this.state.showRadialNodes = show;
      this.radialNodesGroup.visible = show;
    }

    setShowAngularNodes(show) {
      this.state.showAngularNodes = show;
      this.angularNodesGroup.visible = show;
    }

    setFocusedSubshell(subIndex) {
      this.state.focusedSubshell = subIndex;
      if (subIndex < 1) {
        this.state.decomposeSubshell = false;
      }
      if (this.pointsMesh && this.pointsMesh.material.uniforms.uFocusedSubshell) {
        const u = this.pointsMesh.material.uniforms;
        u.uFocusedSubshell.value = this.state.showFullShell ? subIndex : -1;
        u.uDecompose.value = this.state.showFullShell && this.state.decomposeSubshell ? 1.0 : 0.0;
        if (subIndex >= 1) {
          u.uDecomposeColors.value = buildColorVec3Array(subIndex);
        }
      }
      if (this.state.showFullShell && this.state.displayMode !== 'cloud' && this.state.sliceMode === 'none') {
        this._rebuildIsosurface(false);
      }
    }

    setDecomposeSubshell(enabled, visibleMaskArr) {
      this.state.decomposeSubshell = !!enabled;
      if (Array.isArray(visibleMaskArr)) {
        for (let i = 0; i < 9; i++) {
          this.state.visibleMs[i] = visibleMaskArr[i] ? 1 : 0;
        }
      }
      if (this.pointsMesh && this.pointsMesh.material.uniforms.uDecompose) {
        const u = this.pointsMesh.material.uniforms;
        const activeL = this.state.focusedSubshell >= 1 ? this.state.focusedSubshell : 1;
        u.uDecompose.value = this.state.showFullShell && this.state.decomposeSubshell ? 1.0 : 0.0;
        u.uVisibleMs.value = this.state.visibleMs.slice(0, 9);
        u.uDecomposeColors.value = buildColorVec3Array(activeL);
      }
      if (this.state.showFullShell && this.state.displayMode !== 'cloud' && this.state.sliceMode === 'none') {
        this._rebuildIsosurface(false);
      }
    }

    setParticleCount(count) {
      this.state.particleCount = count;
      if (this.pointsMesh && this.pointsMesh.geometry) {
        this.pointsMesh.geometry.setDrawRange(0, Math.min(count, this.maxSampleCount));
      }
    }

    setShowAxes(show) {
      this.state.showAxes = show;
      this.axesGroup.visible = show;
    }

    setAutoRotate(enabled) {
      this.state.autoRotate = enabled;
      this.controls.autoRotate = enabled;
    }

    setLockScale(enabled) {
      this.state.lockScale = enabled;
      if (enabled) {
        this.lockedRMax = this.currentRMax;
        this.controls.minDistance = 2.5;
        this.controls.maxDistance = 540;
        this.controls.update();
      } else {
        this._updateAxesScale(this.currentRMax);
        if (this.pointsMesh) {
          this.pointsMesh.material.uniforms.uRMax.value = this.currentRMax;
        }
        this.fitCameraToOrbital(false);
      }
    }

    fitCameraToOrbital(resetAngle) {
      const dist = this.currentRMax * 2.85 * (this._mobileZoomScale || 1.0);
      if (resetAngle) {
        this.camera.position.set(dist * 0.62, dist * 0.45, dist * 0.72);
        this.controls.target.set(0, 0, 0);
      } else {
        const dir = this.camera.position.clone().sub(this.controls.target).normalize();
        if (dir.lengthSq() < 0.001) dir.set(0.62, 0.45, 0.72).normalize();
        this.camera.position.copy(this.controls.target).add(dir.multiplyScalar(dist));
      }
      if (this.state.lockScale) {
        this.lockedRMax = this.currentRMax;
        this._updateAxesScale(this.lockedRMax);
        if (this.pointsMesh) {
          this.pointsMesh.material.uniforms.uRMax.value = this.lockedRMax;
        }
        this.controls.minDistance = 2.5;
        this.controls.maxDistance = 540;
      } else {
        this.controls.minDistance = this.currentRMax * 0.45;
        this.controls.maxDistance = this.currentRMax * 6.5;
      }
      this._applyCameraViewOffset();
      this.controls.update();
    }

    _applyCameraViewOffset() {
      const w = this.container.clientWidth || 1;
      const h = this.container.clientHeight || 1;
      if (this._mobileSheetOffset > 0 && w <= 900) {
        // Positive X view offset shifts the frustum right so the orbital appears centered in the left visible area
        // while keeping OrbitControls rotation centered exactly on the nucleus.
        this.camera.setViewOffset(w, h, Math.round(this._mobileSheetOffset * 0.48), 0, w, h);
      } else {
        this.camera.clearViewOffset();
      }
      this.camera.updateProjectionMatrix();
    }

    setMobileSheetOpen(open, sheetSizePx) {
      this._targetSheetOffset = open ? Math.max(0, sheetSizePx || 0) : 0;
      this._targetZoomScale = open ? 1.65 : 1.0;
    }

    _getMobileCloudBoost() {
      const w = this.container.clientWidth || window.innerWidth || 1000;
      return w <= 640 ? 1.32 : 1.0;
    }

    _bindResize() {
      this._onResize = () => {
        if (this.disposed) return;
        const w = this.container.clientWidth || 1;
        const h = this.container.clientHeight || 1;
        if (w === this._lastW && h === this._lastH) return;
        this._lastW = w;
        this._lastH = h;
        this.camera.aspect = w / h;
        this._applyCameraViewOffset();
        this.renderer.setSize(w, h);
        if (this.pointsMesh) {
          this.pointsMesh.material.uniforms.uPixelRatio.value = this.renderer.getPixelRatio();
          this.pointsMesh.material.uniforms.uCloudBoost.value = this._getMobileCloudBoost();
        }
      };
      window.addEventListener('resize', this._onResize);
      if (typeof ResizeObserver !== 'undefined') {
        this._ro = new ResizeObserver(this._onResize);
        this._ro.observe(this.container);
      }
    }

    _animate() {
      if (this.disposed) return;
      requestAnimationFrame(() => this._animate());

      const dt = Math.min(this.clock.getDelta(), 0.05);
      // Smoothly animate complex phase wave (always evolves as e^{-iEt/hbar}) and probability current
      if (!this.state.showFullShell && this.state.isComplex && this.state.m !== 0) {
        const mVal = this.state.m;
        if (this.pointsMesh) {
          this.pointsMesh.material.uniforms.uMVal.value = mVal;
        }
        if (this.state.animatePhase) {
          // Quantum time evolution e^{i(m_l*phi - omega*t)}: phase color always evolves smoothly
          this.phaseShift = (this.phaseShift + dt * 1.5) % (Math.PI * 2);
          if (this.pointsMesh) {
            this.pointsMesh.material.uniforms.uPhaseShift.value = this.phaseShift;
          }
          if (this.sliceMat) {
            this.sliceMat.uniforms.uPhaseShift.value = this.phaseShift;
          }
          for (let i = 0; i < this.isoMaterials.length; i++) {
            this.isoMaterials[i].uniforms.uPhaseShift.value = this.phaseShift;
          }

          if (this.state.flowMode === 'particles') {
            this.flowTime += dt * 0.55;
            if (this.pointsMesh) {
              this.pointsMesh.material.uniforms.uFlowTime.value = this.flowTime;
            }
          } else {
            this.streamTime += dt * 0.65;
            if (this.streamlinesMesh) {
              this.streamlinesMesh.material.uniforms.uStreamTime.value = this.streamTime;
            }
          }
        }
      } else if (this.pointsMesh) {
        this.pointsMesh.material.uniforms.uMVal.value = 0;
      }

      if (this.spinGroup && this.spinGroup.visible) {
        if (this.spinPulse > 0.001) {
          this.spinPulse = Math.max(0, this.spinPulse - dt * 2.6);
          this._updateSpinGroupScale();
          const expand = 1 + (1 - this.spinPulse) * 0.9;
          this.spinPulseRing.scale.setScalar(expand);
          this.spinPulseMat.opacity = this.spinPulse * 0.65;
        } else {
          this.spinPulseMat.opacity = 0;
        }
        if (this.spinHalo.visible) {
          const dir = this.spinVisualState.ms > 0 ? 1 : -1;
          this.spinHalo.rotation.z += dt * 1.4 * dir;
        }
      }

      // Smoothly animate mobile bottom-sheet camera pan (viewOffset) & zoom transition
      const dOffset = this._targetSheetOffset - this._mobileSheetOffset;
      const dZoom = this._targetZoomScale - this._mobileZoomScale;
      if (Math.abs(dOffset) > 0.25 || Math.abs(dZoom) > 0.001) {
        const smooth = 1 - Math.exp(-dt * 11.5);
        if (Math.abs(dOffset) > 0.25) {
          this._mobileSheetOffset += dOffset * smooth;
        } else {
          this._mobileSheetOffset = this._targetSheetOffset;
        }
        this._applyCameraViewOffset();

        if (Math.abs(dZoom) > 0.001) {
          const prevZoom = this._mobileZoomScale;
          const nextZoom = prevZoom + dZoom * smooth;
          this._mobileZoomScale = nextZoom;
          const ratio = nextZoom / prevZoom;
          const offset = this.camera.position.clone().sub(this.controls.target);
          const targetLen = Math.max(
            this.controls.minDistance,
            Math.min(this.controls.maxDistance, offset.length() * ratio)
          );
          offset.setLength(targetLen);
          this.camera.position.copy(this.controls.target).add(offset);
        } else {
          this._mobileZoomScale = this._targetZoomScale;
        }
      }

      this.controls.update();

      // Notify user gently if True-Scale camera is inside or too close for a large n=4/5 orbital
      const camDist = this.camera.position.length();
      const rawInside =
        this.state.lockScale &&
        this.state.sliceMode === 'none' &&
        camDist < this.currentRMax * 1.45;
      if (!rawInside) {
        this._insideBadgeDismissed = false;
      }
      const isInside = rawInside && !this._insideBadgeDismissed;
      if (isInside !== this._wasInsideShell) {
        this._wasInsideShell = isInside;
        const badge = document.getElementById('inside-shell-badge');
        if (badge) badge.classList.toggle('visible', isInside);
      }

      this.renderer.render(this.scene, this.camera);
    }

    dispose() {
      this.disposed = true;
      window.removeEventListener('resize', this._onResize);
      if (this._ro) this._ro.disconnect();
      this._clearFlowArrows();
      this.renderer.dispose();
    }
  }

  OrbitalScene.getDecomposeColorsHex = getDecomposeColorsHex;
  global.OrbitalScene = OrbitalScene;
})(window);
