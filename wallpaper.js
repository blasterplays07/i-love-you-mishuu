(() => {
  'use strict';

  const DATA = window.PORTRAIT_DATA;
  if (!DATA || !DATA.cells) {
    console.error('Portrait data missing.');
    return;
  }

  // Region identifiers matching portrait-data.js
  const R_HAIR  = 1;
  const R_FACE  = 2;
  const R_EYE_L = 3;
  const R_EYE_R = 4;
  const R_BINDI = 5;
  const R_HAND  = 6;
  const R_BODY  = 7;
  const R_ROSE  = 8;

  const COLS = DATA.cols;
  const ROWS = DATA.rows;
  const SRC_W = DATA.srcW;
  const SRC_H = DATA.srcH;
  const CELL_W = SRC_W / COLS;
  const CELL_H = SRC_H / ROWS;

  // Tight repeating "ILOVEYOU" text with zero blank spaces for razor-sharp portrait detail
  const PHRASE = DATA.phrase || 'ILOVEYOU';
  const PHRASE_LEN = PHRASE.length;
  const LOVE_GLYPHS = ['I', 'L', 'O', 'V', 'E', 'Y', 'O', 'U'];
  // Subtle micro-kerning offsets (in cell widths) so "I LOVE YOU" has a tiny, clean word gap
  // without leaving blank holes in her portrait!
  // Indices: 0:I, 1:L, 2:O, 3:V, 4:E, 5:Y, 6:O, 7:U
  const WORD_KERN = [-0.24, 0.04, 0.00, -0.04, -0.08, 0.16, 0.12, 0.08];

  const FACE_CX = DATA.faceCenter[0] * SRC_W;
  const FACE_CY = DATA.faceCenter[1] * SRC_H;
  const EYE_MID_X = ((DATA.eyes.left.cx + DATA.eyes.right.cx) * 0.5) * SRC_W;
  const EYE_MID_Y = ((DATA.eyes.left.cy + DATA.eyes.right.cy) * 0.5) * SRC_H;

  // Timeline constants (seconds)
  const PHASE1_END = 5.0;     // 0-5s: top-to-bottom portrait materialization
  const REVEAL_END = 7.4;     // 5-7.4s: full portrait reveal hold
  const ZOOM_END   = 10.8;    // 7.4-10.8s: smooth cinematic zoom toward face

  const canvas = document.getElementById('wallpaper');
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });

  // Build boosted full-color palette from portrait-data.js (80 quantized photo colors)
  // Plus a dim shadow tier (for blinking eyelids / materializing) & bright highlight tier
  const rawPalette = DATA.palette || ['#ffffff'];
  const BASE_COLORS = rawPalette.length;
  const PALETTE_NORMAL = new Array(BASE_COLORS);
  const PALETTE_BRIGHT = new Array(BASE_COLORS);
  const PALETTE_DIM    = new Array(BASE_COLORS);

  for (let i = 0; i < BASE_COLORS; i++) {
    const hex = rawPalette[i];
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    // Boost slightly (+15%) so full-color characters pop vividly on pure black
    const nr = Math.min(255, Math.round(r * 1.15));
    const ng = Math.min(255, Math.round(g * 1.15));
    const nb = Math.min(255, Math.round(b * 1.15));
    PALETTE_NORMAL[i] = `rgb(${nr},${ng},${nb})`;

    const br = Math.min(255, Math.round(nr * 1.24 + 22));
    const bg = Math.min(255, Math.round(ng * 1.24 + 22));
    const bb = Math.min(255, Math.round(nb * 1.24 + 22));
    PALETTE_BRIGHT[i] = `rgb(${br},${bg},${bb})`;

    const dr = Math.round(nr * 0.36);
    const dg = Math.round(ng * 0.36);
    const db = Math.round(nb * 0.36);
    PALETTE_DIM[i] = `rgb(${dr},${dg},${db})`;
  }

  // Eyelid skin tone for natural blinking
  const LID_SKIN_COLOR = 'rgb(192,148,128)';
  const LASH_COLOR     = 'rgb(28,22,22)';
  const CATCH_COLOR    = 'rgb(255,248,246)';
  const PINK_DUST_PAL  = [
    'rgb(255,110,160)',
    'rgb(255,155,190)',
    'rgb(255,205,222)',
    'rgb(255,70,130)'
  ];

  // Bucket layout:
  // 0 .. BASE_COLORS-1                  -> PALETTE_NORMAL
  // BASE_COLORS .. 2*BASE_COLORS-1      -> PALETTE_BRIGHT (gleam/ripples)
  // 2*BASE_COLORS .. 3*BASE_COLORS-1    -> PALETTE_DIM (fade-in/shadow)
  // Extra special buckets: lidSkin, lash, catchlight, 4 pink dust shades
  const IDX_LID   = BASE_COLORS * 3;
  const IDX_LASH  = IDX_LID + 1;
  const IDX_CATCH = IDX_LID + 2;
  const IDX_DUST0 = IDX_LID + 3;
  const TOTAL_BUCKETS = IDX_DUST0 + PINK_DUST_PAL.length;

  const BUCKET_COLORS = new Array(TOTAL_BUCKETS);
  for (let i = 0; i < BASE_COLORS; i++) {
    BUCKET_COLORS[i]                   = PALETTE_NORMAL[i];
    BUCKET_COLORS[BASE_COLORS + i]     = PALETTE_BRIGHT[i];
    BUCKET_COLORS[BASE_COLORS * 2 + i] = PALETTE_DIM[i];
  }
  BUCKET_COLORS[IDX_LID]   = LID_SKIN_COLOR;
  BUCKET_COLORS[IDX_LASH]  = LASH_COLOR;
  BUCKET_COLORS[IDX_CATCH] = CATCH_COLOR;
  for (let i = 0; i < PINK_DUST_PAL.length; i++) {
    BUCKET_COLORS[IDX_DUST0 + i] = PINK_DUST_PAL[i];
  }

  function hash01(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function smootherstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  // =========================================================================
  // CELL STORAGE (Typed arrays for zero-GC 60 FPS performance)
  // =========================================================================
  const rawCells = DATA.cells;
  const N = rawCells.length;

  const baseX       = new Float32Array(N);
  const baseY       = new Float32Array(N);
  const baseColor   = new Uint8Array(N);
  const baseLum     = new Uint8Array(N);
  const regionArr   = new Uint8Array(N);
  const hairWeight  = new Float32Array(N);
  const hairStrand  = new Uint8Array(N);
  const hairZone    = new Uint8Array(N);
  const eyeU        = new Float32Array(N);
  const eyeV        = new Float32Array(N);
  const cellChar    = new Array(N);

  const seedA       = new Float32Array(N);
  const seedB       = new Float32Array(N);
  const seedC       = new Float32Array(N);

  const spawnTime   = new Float32Array(N);
  const lockTime    = new Float32Array(N);
  const fallStartY  = new Float32Array(N);
  const fallDriftX  = new Float32Array(N);
  const floatHold   = new Float32Array(N);

  const curOffX     = new Float32Array(N);
  const curOffY     = new Float32Array(N);
  const curVelX     = new Float32Array(N);
  const curVelY     = new Float32Array(N);

  const hairEdgeIndices = [];

  for (let i = 0; i < N; i++) {
    const cell = rawCells[i];
    const col = cell[0];
    const row = cell[1];
    const cidx = cell[2];
    const lum = cell[3];
    const reg = cell[4];
    const hw  = cell[5] / 100;
    const hs  = cell[6];
    const hz  = cell[7];
    const uOrEdge = cell[8];
    const vInt    = cell[9];

    const pIdx    = (col + row * 3) % PHRASE_LEN;
    baseX[i]      = (col + 0.5 + (WORD_KERN[pIdx] || 0)) * CELL_W;
    baseY[i]      = (row + 0.5) * CELL_H;
    baseColor[i]  = clamp(cidx, 0, BASE_COLORS - 1);
    baseLum[i]    = lum;
    regionArr[i]  = reg;
    hairWeight[i] = hw;
    hairStrand[i] = hs;
    hairZone[i]   = hz;

    cellChar[i]   = PHRASE[pIdx];

    if (reg === R_EYE_L || reg === R_EYE_R) {
      eyeU[i] = uOrEdge / 100;
      eyeV[i] = vInt / 100;
    } else if (reg === R_HAIR && uOrEdge === 1) {
      hairEdgeIndices.push(i);
    }

    const r1 = hash01(i * 1.13 + row * 7.3 + col * 3.1);
    const r2 = hash01(i * 2.71 + col * 11.9 + row * 1.7);
    const r3 = hash01(i * 4.37 + row * 5.9 + col * 13.3);
    seedA[i] = r1;
    seedB[i] = r2;
    seedC[i] = r3;

    const rowFrac = row / (ROWS - 1);
    const colWave = Math.sin(col * 0.065 + row * 0.035) * 0.14 + (r1 - 0.5) * 0.24;
    const targetT = 0.52 + rowFrac * 4.08 + colWave;
    const fallDur = 0.55 + r2 * 0.65;

    lockTime[i]   = clamp(targetT, 0.32, PHASE1_END - 0.06);
    spawnTime[i]  = Math.max(0.02, lockTime[i] - fallDur);
    fallStartY[i] = -(120 + r3 * 240 + (1 - rowFrac) * 60);
    fallDriftX[i] = (r1 - 0.5) * 52;
    floatHold[i]  = r3 > 0.78 ? (0.14 + (r3 - 0.78) * 0.68) : 0;
  }

  // Dynamic compact draw lists per bucket (pre-allocated once, grown if needed)
  const bucketChar = Array.from({ length: TOTAL_BUCKETS }, () => []);
  const bucketX    = Array.from({ length: TOTAL_BUCKETS }, () => []);
  const bucketY    = Array.from({ length: TOTAL_BUCKETS }, () => []);
  const bucketCnt  = new Int32Array(TOTAL_BUCKETS);

  // Silhouette backing positions (prevents glowing background text from bleeding through her face)
  const maskX = new Float32Array(N);
  const maskY = new Float32Array(N);
  let maskCnt = 0;

  // =========================================================================
  // 1. VIEWPORT & CAMERA SYSTEM
  // =========================================================================
  let vw = window.innerWidth;
  let vh = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  // Offscreen cached glowing background canvases (re-rendered only on resize for 60 FPS):
  // 1) bgTextCanvas: clean upper-header "I LOVE YOU SO MUCH MISHUU" during full-portrait view
  // 2) bgWallCanvas: giant edge-to-edge glowing "I LOVE YOU SO MUCH" + "MISHUU" wall that expands to fill all blank space during zoom
  const bgTextCanvas = document.createElement('canvas');
  const bgTextCtx = bgTextCanvas.getContext('2d', { alpha: true });

  const bgWallCanvas = document.createElement('canvas');
  const bgWallCtx = bgWallCanvas.getContext('2d', { alpha: true });

  function buildGlowingBackgroundText() {
    const cw = Math.max(1, Math.round(vw * dpr));
    const ch = Math.max(1, Math.round(vh * dpr));

    bgTextCanvas.width = cw;
    bgTextCanvas.height = ch;
    bgTextCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bgTextCtx.clearRect(0, 0, vw, vh);

    bgWallCanvas.width = cw;
    bgWallCanvas.height = ch;
    bgWallCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bgWallCtx.clearRect(0, 0, vw, vh);

    const isWide = vw / Math.max(1, vh) > 1.15;
    const serifFamily = '"Georgia", "Times New Roman", "Trebuchet MS", system-ui, serif';
    const sansFamily = '"Helvetica Neue", "Segoe UI", system-ui, sans-serif';

    // Romantic Rose-Pink Neon palette for "I LOVE YOU SO MUCH"
    const roseTheme = (sz) => ({
      outerShadow: 'rgba(255, 38, 118, 0.95)',
      outerBlur: Math.max(20, sz * 0.44),
      outerFill: 'rgba(255, 55, 130, 0.55)',
      midShadow: 'rgba(255, 92, 158, 0.95)',
      midBlur: Math.max(10, sz * 0.19),
      midFill: 'rgba(255, 128, 178, 0.88)',
      coreShadow: 'rgba(255, 210, 230, 0.95)',
      coreFill: '#ffe3ef',
    });

    // Radiant Champagne-Gold Neon palette for "MISHUU"
    const goldTheme = (sz) => ({
      outerShadow: 'rgba(255, 162, 0, 0.98)',
      outerBlur: Math.max(24, sz * 0.50),
      outerFill: 'rgba(255, 180, 36, 0.62)',
      midShadow: 'rgba(255, 212, 92, 0.96)',
      midBlur: Math.max(11, sz * 0.21),
      midFill: 'rgba(255, 224, 128, 0.92)',
      coreShadow: 'rgba(255, 248, 214, 0.98)',
      coreFill: '#fff9e0',
    });

    function drawGlowSegment(targetCtx, text, x, y, fontStr, align, theme) {
      targetCtx.save();
      targetCtx.font = fontStr;
      targetCtx.textAlign = align;
      targetCtx.textBaseline = 'middle';

      targetCtx.shadowColor = theme.outerShadow;
      targetCtx.shadowBlur = theme.outerBlur;
      targetCtx.fillStyle = theme.outerFill;
      targetCtx.fillText(text, x, y);

      targetCtx.shadowColor = theme.midShadow;
      targetCtx.shadowBlur = theme.midBlur;
      targetCtx.fillStyle = theme.midFill;
      targetCtx.fillText(text, x, y);

      targetCtx.shadowColor = theme.coreShadow;
      targetCtx.shadowBlur = 5;
      targetCtx.fillStyle = theme.coreFill;
      targetCtx.fillText(text, x, y);
      targetCtx.restore();
    }

    // ---- 1) HEADER LAYER (Full-portrait view before zoom) ----
    const rad1 = bgTextCtx.createRadialGradient(
      vw * 0.5, vh * 0.42, Math.min(vw, vh) * 0.04,
      vw * 0.5, vh * 0.42, Math.max(vw, vh) * 0.50
    );
    rad1.addColorStop(0, 'rgba(255, 62, 128, 0.14)');
    rad1.addColorStop(0.55, 'rgba(255, 170, 65, 0.05)');
    rad1.addColorStop(1, 'rgba(0, 0, 0, 0)');
    bgTextCtx.fillStyle = rad1;
    bgTextCtx.fillRect(0, 0, vw, vh);

    if (isWide) {
      const baseSz = Math.round(clamp(vw * 0.052, 26, 78));
      const nameSz = Math.round(baseSz * 1.14);
      const fLove = `800 ${baseSz}px ${sansFamily}`;
      const fName = `900 italic ${nameSz}px ${serifFamily}`;
      const part1 = 'I LOVE YOU SO MUCH ';
      const part2 = 'MISHUU';

      bgTextCtx.font = fLove;
      const w1 = bgTextCtx.measureText(part1).width;
      bgTextCtx.font = fName;
      const w2 = bgTextCtx.measureText(part2).width;
      const startX = (vw - (w1 + w2)) * 0.5;
      const yPos = vh * 0.095;

      drawGlowSegment(bgTextCtx, part1, startX, yPos, fLove, 'left', roseTheme(baseSz));
      drawGlowSegment(bgTextCtx, part2, startX + w1 + 4, yPos, fName, 'left', goldTheme(nameSz));
    } else {
      const baseSz = Math.round(clamp(vw * 0.072, 20, 56));
      const nameSz = Math.round(baseSz * 1.28);
      const fLove = `800 ${baseSz}px ${sansFamily}`;
      const fName = `900 italic ${nameSz}px ${serifFamily}`;

      drawGlowSegment(bgTextCtx, 'I LOVE YOU SO MUCH', vw * 0.5, vh * 0.068, fLove, 'center', roseTheme(baseSz));
      drawGlowSegment(bgTextCtx, 'MISHUU', vw * 0.5, vh * 0.145, fName, 'center', goldTheme(nameSz));
    }

    // ---- 2) FULL-SCREEN EXPANDING WALL LAYER (Fills all blank space when zoomed!) ----
    const rad2 = bgWallCtx.createRadialGradient(
      vw * 0.5, vh * 0.5, Math.min(vw, vh) * 0.05,
      vw * 0.5, vh * 0.5, Math.max(vw, vh) * 0.72
    );
    rad2.addColorStop(0, 'rgba(255, 48, 120, 0.20)');
    rad2.addColorStop(0.55, 'rgba(255, 165, 50, 0.09)');
    rad2.addColorStop(1, 'rgba(120, 12, 55, 0.06)');
    bgWallCtx.fillStyle = rad2;
    bgWallCtx.fillRect(0, 0, vw, vh);

    // Fill entire height & width with large glowing rows of "I LOVE YOU SO MUCH" & "MISHUU"
    const rowCount = isWide ? 6 : 8;
    const rowH = vh / rowCount;
    const loveSz = Math.round(clamp(rowH * 0.66, 26, isWide ? 118 : 74));
    const nameSz = Math.round(loveSz * 1.12);
    const fLoveWall = `800 ${loveSz}px ${sansFamily}`;
    const fNameWall = `900 italic ${nameSz}px ${serifFamily}`;
    const rTheme = roseTheme(loveSz);
    const gTheme = goldTheme(nameSz);

    // Measure unit widths so every row tiles edge-to-edge seamlessly across all blank space
    bgWallCtx.font = fLoveWall;
    const wLove = bgWallCtx.measureText('I LOVE YOU SO MUCH   ').width;
    bgWallCtx.font = fNameWall;
    const wName = bgWallCtx.measureText('MISHUU   ').width;
    const pairW = wLove + wName;

    for (let r = 0; r < rowCount; r++) {
      const y = (r + 0.5) * rowH;
      // Stagger alternate rows so "MISHUU" and "I LOVE YOU SO MUCH" appear symmetrically on both left & right sides!
      const stagger = (r % 2 === 0) ? -pairW * 0.12 : -pairW * 0.58;
      let x = stagger - pairW;
      // Subtle row alpha variation for rich cinematic depth
      const rowAlpha = (r === 0 || r === rowCount - 1) ? 0.84 : 0.92;
      bgWallCtx.save();
      bgWallCtx.globalAlpha = rowAlpha;
      while (x < vw + pairW) {
        drawGlowSegment(bgWallCtx, 'I LOVE YOU SO MUCH', x, y, fLoveWall, 'left', rTheme);
        drawGlowSegment(bgWallCtx, 'MISHUU', x + wLove, y, fNameWall, 'left', gTheme);
        x += pairW;
      }
      bgWallCtx.restore();
    }
  }

  const camera = {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    baseScale: 1,
    baseOffsetX: 0,
    baseOffsetY: 0,
    zoomProgress: 0,

    resize() {
      vw = window.innerWidth;
      vh = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      canvas.style.width = vw + 'px';
      canvas.style.height = vh + 'px';

      buildGlowingBackgroundText();

      // Leave gentle breathing room at the top so the glowing "I LOVE YOU SO MUCH" shines cleanly above/behind her
      const topReserve = vw / Math.max(1, vh) > 1.15 ? 0.88 : 0.80;
      const sH = (vh * topReserve) / SRC_H;
      const sW = (vw * 0.94) / SRC_W;
      this.baseScale = Math.min(sH, sW);
      this.baseOffsetX = (vw - SRC_W * this.baseScale) * 0.5;
      this.baseOffsetY = vh - SRC_H * this.baseScale;
    },

    update(elapsed) {
      const zp = smootherstep(REVEAL_END, ZOOM_END, elapsed);
      this.zoomProgress = zp;

      const desiredCloseHeight = 450;
      const desiredCloseWidth  = 510;
      const closeScale = Math.min(vh / desiredCloseHeight, vw / desiredCloseWidth);
      const targetScale = Math.max(this.baseScale * 1.40, Math.min(this.baseScale * 1.92, closeScale));

      const postZoom = smoothstep(ZOOM_END, ZOOM_END + 2.5, elapsed);
      const breathZoom = postZoom * (Math.sin((elapsed - ZOOM_END) * 0.34) * 0.02);
      const breathPanX = postZoom * (Math.sin((elapsed - ZOOM_END) * 0.23) * 4.0);
      const breathPanY = postZoom * (Math.cos((elapsed - ZOOM_END) * 0.29) * 2.8);

      const focusX = FACE_CX + 6 + breathPanX;
      const focusY = FACE_CY + 12 + breathPanY;

      const curScale = this.baseScale + (targetScale - this.baseScale) * zp;
      const finalScale = curScale * (1 + breathZoom);

      const closeOffsetX = vw * 0.50 - focusX * finalScale;
      const closeOffsetY = vh * 0.53 - focusY * finalScale;

      this.scale = finalScale;
      this.offsetX = this.baseOffsetX + (closeOffsetX - this.baseOffsetX) * zp;
      this.offsetY = this.baseOffsetY + (closeOffsetY - this.baseOffsetY) * zp;
    },

    screenToPortraitX(sx) {
      return (sx - this.offsetX) / this.scale;
    },

    screenToPortraitY(sy) {
      return (sy - this.offsetY) / this.scale;
    }
  };

  // =========================================================================
  // 2. FALLING AMBIENT "ILOVEYOU" DUST (Phase 1 Materialization)
  // =========================================================================
  const INTRO_PARTICLES = 135;
  const introP = Array.from({ length: INTRO_PARTICLES }, (_, k) => ({
    x: 40 + hash01(k * 9.1) * (SRC_W - 80),
    y: -hash01(k * 5.7) * 420,
    speed: 95 + hash01(k * 3.3) * 165,
    swayAmp: 3 + hash01(k * 7.9) * 8,
    swayFreq: 1.2 + hash01(k * 2.1) * 1.8,
    phase: hash01(k * 13.7) * Math.PI * 2,
    glyph: LOVE_GLYPHS[k % LOVE_GLYPHS.length],
    dustBucket: IDX_DUST0 + (k % PINK_DUST_PAL.length),
  }));

  // =========================================================================
  // 3. CONTINUOUS FLOWING HAIR + STRAY DRIFTING PARTICLES
  // =========================================================================
  const STRAY_COUNT = 48;
  const strayParticles = [];
  if (hairEdgeIndices.length > 0) {
    for (let k = 0; k < STRAY_COUNT; k++) {
      const homeIdx = hairEdgeIndices[Math.floor(hash01(k * 11.7 + 3.1) * hairEdgeIndices.length)];
      strayParticles.push({
        homeIdx,
        phase: hash01(k * 6.3 + 1.9) * 14.0,
        period: 4.8 + hash01(k * 8.9) * 4.4,
        driftX: (baseX[homeIdx] < SRC_W * 0.48 ? -1 : 1) * (12 + hash01(k * 4.7) * 28),
        driftY: -8 + hash01(k * 15.1) * 28,
        curlFreq: 1.4 + hash01(k * 3.9) * 1.6,
        glyph: LOVE_GLYPHS[k % LOVE_GLYPHS.length],
      });
    }
  }

  function computeWindState(t) {
    const gust = 0.72
      + 0.28 * Math.sin(t * 0.41)
      + 0.18 * Math.sin(t * 0.73 + 1.4)
      + 0.12 * Math.cos(t * 0.19 - 0.8);
    const crossDraft = Math.sin(t * 0.33 + 0.6) * 0.55 + Math.cos(t * 0.58) * 0.3;
    return { gust, crossDraft };
  }

  // =========================================================================
  // 4. REALISTIC EYES (BLINKING + CURSOR GAZE TRACKING)
  // =========================================================================
  const eyeSystem = {
    blink: 0,
    blinkState: 'idle',
    blinkTimer: 0,
    nextBlinkIn: 6.2,
    doubleBlinkPending: false,
    forcedBlink: null,

    gazeX: 0,
    gazeY: 0,
    targetGazeX: 0,
    targetGazeY: 0,
    idleSaccadeTimer: 2.2,
    idleTargetX: 0,
    idleTargetY: 0,

    update(dt, elapsed, cursor) {
      if (this.forcedBlink !== null) {
        this.blink = this.forcedBlink;
      } else if (elapsed > 4.6) {
        if (this.blinkState === 'idle') {
          this.nextBlinkIn -= dt;
          if (this.nextBlinkIn <= 0) {
            this.blinkState = 'closing';
            this.blinkTimer = 0;
          }
        } else if (this.blinkState === 'closing') {
          const closeDur = 0.078;
          this.blinkTimer += dt;
          const p = clamp(this.blinkTimer / closeDur, 0, 1);
          this.blink = p * p * (2.2 - 1.2 * p);
          if (p >= 1) {
            this.blink = 1;
            this.blinkState = 'hold';
            this.blinkTimer = 0;
          }
        } else if (this.blinkState === 'hold') {
          const holdDur = 0.036;
          this.blinkTimer += dt;
          this.blink = 1;
          if (this.blinkTimer >= holdDur) {
            this.blinkState = 'opening';
            this.blinkTimer = 0;
          }
        } else if (this.blinkState === 'opening') {
          const openDur = 0.145;
          this.blinkTimer += dt;
          const p = clamp(this.blinkTimer / openDur, 0, 1);
          const inv = 1 - p;
          this.blink = inv * inv * inv;
          if (p >= 1) {
            this.blink = 0;
            this.blinkState = 'idle';
            if (this.doubleBlinkPending) {
              this.doubleBlinkPending = false;
              this.nextBlinkIn = 0.19 + Math.random() * 0.11;
            } else {
              this.nextBlinkIn = 2.7 + Math.random() * 3.7;
              this.doubleBlinkPending = Math.random() < 0.17;
            }
          }
        }
      }

      this.idleSaccadeTimer -= dt;
      if (this.idleSaccadeTimer <= 0) {
        this.idleSaccadeTimer = 2.2 + Math.random() * 3.6;
        this.idleTargetX = (Math.random() - 0.5) * 0.14;
        this.idleTargetY = (Math.random() - 0.5) * 0.08;
      }

      const cursorActiveWeight = cursor.active ? clamp(1 - cursor.idleTime / 4.5, 0, 1) : 0;
      if (cursorActiveWeight > 0.02 && elapsed > 4.2) {
        const dx = cursor.px - EYE_MID_X;
        const dy = cursor.py - EYE_MID_Y;
        const cx = Math.atan(dx / 155) * (2 / Math.PI) * 0.25;
        const cy = Math.atan(dy / 135) * (2 / Math.PI) * 0.16;
        this.targetGazeX = cx * cursorActiveWeight + this.idleTargetX * (1 - cursorActiveWeight);
        this.targetGazeY = cy * cursorActiveWeight + this.idleTargetY * (1 - cursorActiveWeight);
      } else {
        this.targetGazeX = this.idleTargetX;
        this.targetGazeY = this.idleTargetY;
      }

      const lerpRate = 1 - Math.exp(-dt * 5.8);
      this.gazeX += (this.targetGazeX - this.gazeX) * lerpRate;
      this.gazeY += (this.targetGazeY - this.gazeY) * lerpRate;
    },

    evaluateEyeBucket(i, origColorIdx) {
      const u = eyeU[i];
      const v = eyeV[i];
      const b = this.blink;

      const lidTop = -1.06 + b * 1.76;
      const lidBot =  1.06 - b * 0.18;

      if (v < lidTop - 0.18) {
        return IDX_LID;
      }
      if (b > 0.05 && v <= lidTop + 0.18) {
        return IDX_LASH;
      }
      if (b > 0.18 && v > lidBot) {
        return IDX_LID;
      }

      // Subtle moving catchlight glint inside open eye
      const catchU = -0.02 + this.gazeX + 0.16;
      const catchV = -0.02 + this.gazeY - 0.18;
      const dCatch = Math.hypot((u - catchU) / 0.22, (v - catchV) / 0.34);
      if (dCatch < 0.85 && b < 0.25) {
        return IDX_CATCH;
      }

      return origColorIdx;
    }
  };

  // =========================================================================
  // 5. INTERACTIVE CURSOR DISPLACEMENT + CONCENTRIC RIPPLES
  // =========================================================================
  const MAX_RIPPLES = 8;
  const ripples = [];

  // Silky Rose-Gold Ribbon Wake + Floating Rose Petals & Mini-Hearts (no circle rings)
  const MAX_TRAIL = 22;
  const trail = [];
  const MAX_SPARKS = 95;
  const sparks = [];
  const SPARK_COLORS = [
    [255, 92, 158],   // rose pink
    [255, 165, 200],  // blush pink
    [255, 214, 112],  // champagne gold
    [255, 244, 210],  // warm starlight
  ];

  function spawnSpark(x, y, isBurst) {
    if (sparks.length >= MAX_SPARKS) sparks.shift();
    const angle = Math.random() * Math.PI * 2;
    const spd = isBurst ? (38 + Math.random() * 110) : (8 + Math.random() * 28);
    const col = SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)];
    sparks.push({
      x: x + (Math.random() - 0.5) * (isBurst ? 6 : 10),
      y: y + (Math.random() - 0.5) * (isBurst ? 6 : 10),
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd - (isBurst ? 18 : 22),
      size: isBurst ? (6 + Math.random() * 8) : (4 + Math.random() * 6.5),
      age: 0,
      life: isBurst ? (0.75 + Math.random() * 0.55) : (0.55 + Math.random() * 0.45),
      kind: Math.random() < (isBurst ? 0.42 : 0.30) ? 1 : (Math.random() < 0.55 ? 2 : 0),
      rot: (Math.random() - 0.5) * 0.7,
      rotSpd: (Math.random() - 0.5) * 1.8,
      r: col[0],
      g: col[1],
      b: col[2],
    });
  }

  function drawMiniHeart(c, x, y, sz, rot) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.beginPath();
    const s = sz * 0.55;
    c.moveTo(0, s * 0.35);
    c.bezierCurveTo(-s, -s * 0.35, -s * 0.55, -s * 1.15, 0, -s * 0.45);
    c.bezierCurveTo(s * 0.55, -s * 1.15, s, -s * 0.35, 0, s * 0.35);
    c.fill();
    c.restore();
  }

  function drawRosePetal(c, x, y, sz, rot) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.beginPath();
    c.moveTo(0, -sz * 0.7);
    c.bezierCurveTo(sz * 0.65, -sz * 0.35, sz * 0.55, sz * 0.45, 0, sz * 0.72);
    c.bezierCurveTo(-sz * 0.55, sz * 0.45, -sz * 0.65, -sz * 0.35, 0, -sz * 0.7);
    c.closePath();
    c.fill();
    c.restore();
  }

  function drawFourPointStar(c, x, y, sz, rot) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.beginPath();
    const outer = sz * 0.72;
    const inner = sz * 0.20;
    for (let k = 0; k < 8; k++) {
      const rad = (k % 2 === 0) ? outer : inner;
      const a = (k * Math.PI) / 4;
      if (k === 0) c.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else c.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    c.closePath();
    c.fill();
    c.restore();
  }

  const cursor = {
    sx: -9999,
    sy: -9999,
    px: -9999,
    py: -9999,
    prevPx: -9999,
    prevPy: -9999,
    vx: 0,
    vy: 0,
    speed: 0,
    active: false,
    idleTime: 10,
    rippleCooldown: 0,
    sparkCooldown: 0,
    haloX: -9999,
    haloY: -9999,
    haloAlpha: 0,

    onMove(clientX, clientY) {
      if (this.haloX < -5000) {
        this.haloX = clientX;
        this.haloY = clientY;
      }
      this.sx = clientX;
      this.sy = clientY;
      this.active = true;
      this.idleTime = 0;
    },

    onLeave() {
      this.active = false;
      this.vx = 0;
      this.vy = 0;
      this.speed = 0;
    },

    update(dt) {
      this.idleTime += dt;
      this.rippleCooldown = Math.max(0, this.rippleCooldown - dt);
      this.sparkCooldown = Math.max(0, this.sparkCooldown - dt);

      // Smooth spring-lag halo follower
      const haloLerp = 1 - Math.exp(-dt * 16);
      if (this.active) {
        this.haloX += (this.sx - this.haloX) * haloLerp;
        this.haloY += (this.sy - this.haloY) * haloLerp;
        this.haloAlpha += (clamp(1 - this.idleTime / 3.5, 0.25, 1) - this.haloAlpha) * (1 - Math.exp(-dt * 10));
      } else {
        this.haloAlpha *= Math.exp(-dt * 8);
      }

      // Record & age silky rose-gold ribbon trail points
      if (this.active && this.haloX > -1000) {
        const lastPt = trail[trail.length - 1];
        if (!lastPt || Math.hypot(this.haloX - lastPt.x, this.haloY - lastPt.y) > 2.5) {
          trail.push({ x: this.haloX, y: this.haloY, age: 0 });
          if (trail.length > MAX_TRAIL) trail.shift();
        }
      }
      for (let t = trail.length - 1; t >= 0; t--) {
        trail[t].age += dt;
        if (trail[t].age > 0.34) trail.splice(t, 1);
      }

      // Advance floating rose petals, stardust & mini-heart particles
      for (let k = sparks.length - 1; k >= 0; k--) {
        const sp = sparks[k];
        sp.age += dt;
        if (sp.age >= sp.life) {
          sparks.splice(k, 1);
        } else {
          const drag = Math.exp(-dt * 2.4);
          sp.vx *= drag;
          sp.vy = sp.vy * drag - 14 * dt; // gentle romantic upward float
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.rot += sp.rotSpd * dt;
        }
      }

      if (this.active) {
        const newPx = camera.screenToPortraitX(this.sx);
        const newPy = camera.screenToPortraitY(this.sy);
        if (this.prevPx < -5000) {
          this.prevPx = newPx;
          this.prevPy = newPy;
        }
        const rawVx = (newPx - this.prevPx) / Math.max(dt, 0.008);
        const rawVy = (newPy - this.prevPy) / Math.max(dt, 0.008);
        const damp = 1 - Math.exp(-dt * 12);
        this.vx += (clamp(rawVx, -900, 900) - this.vx) * damp;
        this.vy += (clamp(rawVy, -900, 900) - this.vy) * damp;
        this.speed = Math.hypot(this.vx, this.vy);
        this.px = newPx;
        this.py = newPy;
        this.prevPx = newPx;
        this.prevPy = newPy;

        if (this.speed > 18 && this.sparkCooldown <= 0) {
          spawnSpark(this.sx, this.sy, false);
          if (this.speed > 180) spawnSpark(this.sx, this.sy, false);
          this.sparkCooldown = 0.026;
        }


      } else {
        const decay = Math.exp(-dt * 7);
        this.vx *= decay;
        this.vy *= decay;
        this.speed *= decay;
        this.prevPx = -9999;
        this.prevPy = -9999;
      }

      for (let r = ripples.length - 1; r >= 0; r--) {
        const rp = ripples[r];
        rp.age += dt;
        const p = rp.age / rp.life;
        if (p >= 1) {
          ripples.splice(r, 1);
        } else {
          rp.radius = 10 + (rp.maxRadius - 10) * (1 - (1 - p) * (1 - p));
        }
      }
    }
  };

  window.addEventListener('pointermove', (e) => cursor.onMove(e.clientX, e.clientY), { passive: true });
  window.addEventListener('pointerdown', (e) => {
    cursor.onMove(e.clientX, e.clientY);
    for (let b = 0; b < 14; b++) {
      spawnSpark(e.clientX, e.clientY, true);
    }

  }, { passive: true });
  window.addEventListener('pointerleave', () => cursor.onLeave(), { passive: true });
  window.addEventListener('blur', () => cursor.onLeave(), { passive: true });

  // =========================================================================
  // MAIN SIMULATION & RENDER LOOP (60 FPS)
  // =========================================================================
  camera.resize();
  window.addEventListener('resize', () => camera.resize());

  let startTime = performance.now();
  let lastTime = startTime;
  let manualElapsed = null;

  function pushDraw(bIdx, ch, sx, sy) {
    const pos = bucketCnt[bIdx]++;
    bucketChar[bIdx][pos] = ch;
    bucketX[bIdx][pos] = sx;
    bucketY[bIdx][pos] = sy;
  }

  function renderFrame(now) {
    const rawDt = (now - lastTime) * 0.001;
    const dt = clamp(rawDt, 0.001, 0.05);
    lastTime = now;

    const elapsed = manualElapsed !== null ? manualElapsed : (now - startTime) * 0.001;

    camera.update(elapsed);
    cursor.update(dt);
    eyeSystem.update(dt, elapsed, cursor);

    const wind = computeWindState(elapsed);
    const hairFlowStrength = smoothstep(0.6, 5.4, elapsed);
    const liveRamp = smoothstep(3.8, 6.2, elapsed);
    const breathPhase = elapsed * 1.15;
    const bodyBreathY = Math.sin(breathPhase) * 0.70 * liveRamp;
    const handBreathY = Math.sin(breathPhase - 0.35) * 0.45 * liveRamp;
    const faceBreathY = Math.sin(breathPhase - 0.55) * 0.25 * liveRamp;
    const faceBreathX = Math.sin(elapsed * 0.42) * 0.14 * liveRamp;

    bucketCnt.fill(0);
    maskCnt = 0;

    const scale = camera.scale;
    const offX = camera.offsetX;
    const offY = camera.offsetY;
    const interactRamp = smoothstep(2.5, 5.2, elapsed);
    const curRadius = 92;
    const curRadiusSq = curRadius * curRadius;

    const springK = 28.0;
    const damping = Math.exp(-dt * 7.8);

    for (let i = 0; i < N; i++) {
      const tSpawn = spawnTime[i];
      if (elapsed < tSpawn) continue;

      const reg = regionArr[i];
      const bx = baseX[i];
      const by = baseY[i];
      const tLock = lockTime[i];

      let px = bx;
      let py = by;
      let ch = cellChar[i];
      let bIdx = baseColor[i];
      let isLocked = elapsed >= tLock;

      // ---- PHASE 1: PORTRAIT MATERIALIZATION ----
      if (!isLocked) {
        const dur = tLock - tSpawn;
        const p = clamp((elapsed - tSpawn) / dur, 0, 1);
        const hold = floatHold[i];

        if (hold > 0 && p > 1 - hold) {
          const hp = (p - (1 - hold)) / hold;
          const hoverEase = 1 - smootherstep(0, 1, hp);
          px += Math.sin(elapsed * 9.5 + seedA[i] * 20) * 3.6 * hoverEase;
          py += Math.cos(elapsed * 7.5 + seedB[i] * 20) * 3.0 * hoverEase - 5.0 * hoverEase;
        } else {
          const fp = hold > 0 ? p / (1 - hold) : p;
          const inv = 1 - fp;
          const fallEase = inv * inv * inv;
          py += fallStartY[i] * fallEase;
          px += fallDriftX[i] * fallEase + Math.sin(fp * Math.PI * 2 + seedA[i] * 6.28) * 4.5 * inv;
        }

        if (p < 0.78) {
          const gStep = Math.floor(elapsed * 12 + seedB[i] * 10) % LOVE_GLYPHS.length;
          ch = LOVE_GLYPHS[gStep];
        }
        if (p < 0.35) {
          bIdx = BASE_COLORS * 2 + baseColor[i]; // dim fade-in
        } else if (p > 0.88) {
          bIdx = BASE_COLORS + baseColor[i]; // arrival gleam
        }
      } else {
        const sinceLock = elapsed - tLock;
        if (sinceLock < 0.34) {
          bIdx = BASE_COLORS + baseColor[i];
        }
      }

      // ---- LAYER 1: CONTINUOUS FLOWING HAIR ----
      if (reg === R_HAIR) {
        const hw = hairWeight[i] * hairFlowStrength;
        const hs = hairStrand[i];
        const hz = hairZone[i];
        const strandPhase = hs * 0.78 + seedA[i] * 0.35;

        let waveX = 0;
        let waveY = 0;

        if (hz === 0) {
          const w1 = Math.sin(by * 0.022 - elapsed * 1.45 + strandPhase);
          waveX = w1 * 2.8 * hw * wind.gust;
          waveY = Math.cos(by * 0.022 - elapsed * 1.45 + strandPhase) * 1.0 * hw;
        } else if (hz === 1) {
          const w1 = Math.sin(by * 0.0175 - elapsed * 1.85 + strandPhase);
          const w2 = Math.sin(by * 0.036  - elapsed * 2.95 + strandPhase * 1.65);
          const w3 = Math.sin(by * 0.0105 - elapsed * 1.02 + hs * 0.42);
          waveX = (w1 * 7.2 + w2 * 2.7 + w3 * 4.2 * wind.gust + wind.crossDraft * 2.4) * hw;
          waveY = (Math.cos(by * 0.0175 - elapsed * 1.85 + strandPhase) * 2.0 + w2 * 0.9) * hw;
        } else if (hz === 2) {
          const w1 = Math.sin(by * 0.0195 - elapsed * 1.62 + strandPhase + 1.9);
          const w2 = Math.sin(by * 0.039  - elapsed * 2.68 + strandPhase * 1.4);
          waveX = (w1 * 6.4 + w2 * 2.4 + wind.crossDraft * 2.1) * hw * wind.gust;
          waveY = Math.cos(by * 0.0195 - elapsed * 1.62 + strandPhase + 1.9) * 1.8 * hw;
        } else {
          const dirSign = hz === 3 ? -1 : 1;
          const w1 = Math.sin(by * 0.027 - elapsed * 2.28 + strandPhase * 1.25 + dirSign * 0.9);
          const w2 = Math.cos(by * 0.048 - elapsed * 3.35 + seedB[i] * 6.28);
          waveX = (w1 * 5.6 + w2 * 2.2) * hw * wind.gust;
          waveY = (Math.cos(by * 0.027 - elapsed * 2.28 + strandPhase) * 2.0) * hw;
        }

        px += waveX;
        py += waveY;

      // ---- LAYER 2: REALISTIC BLINKING & GAZE-TRACKING EYES ----
      } else if (reg === R_EYE_L || reg === R_EYE_R) {
        px += faceBreathX;
        py += faceBreathY;
        if (isLocked) {
          bIdx = eyeSystem.evaluateEyeBucket(i, baseColor[i]);
        }

      // ---- LAYER 3: SUBTLE LIVING FACE / HAND / ROSE / BODY ----
      } else if (reg === R_FACE || reg === R_BINDI) {
        px += faceBreathX;
        py += faceBreathY;
      } else if (reg === R_HAND || reg === R_ROSE) {
        px += faceBreathX * 0.55;
        py += handBreathY;
        if (reg === R_ROSE && isLocked) {
          const rosePulse = Math.sin(elapsed * 1.9 + seedA[i] * 4.0);
          if (rosePulse > 0.72 && baseLum[i] > 65) {
            bIdx = BASE_COLORS + baseColor[i];
          }
        }
      } else if (reg === R_BODY) {
        py += bodyBreathY;
      }

      // ---- LAYER 4: TACTILE ASCII CURSOR PARTING & RIPPLE WAVE ----
      let forceX = 0;
      let forceY = 0;
      let rippleGlint = false;

      if (interactRamp > 0.01 && isLocked) {
        const resp = reg === R_HAIR ? 1.65
          : (reg === R_EYE_L || reg === R_EYE_R || reg === R_BINDI) ? 0.22
          : reg === R_FACE ? 0.38
          : 0.88;

        if (cursor.active) {
          const dx = px - cursor.px;
          const dy = py - cursor.py;
          const d2 = dx * dx + dy * dy;
          if (d2 < curRadiusSq && d2 > 0.001) {
            const dist = Math.sqrt(d2);
            const falloff = 1 - dist / curRadius;
            const smoothF = falloff * falloff * (3 - 2 * falloff);
            const nx = dx / dist;
            const ny = dy / dist;

            const push = 290 * smoothF * resp * interactRamp;
            forceX += nx * push - ny * push * 0.16;
            forceY += ny * push + nx * push * 0.16;

            if (reg === R_HAIR && cursor.speed > 12) {
              const drag = smoothF * 0.48 * hairWeight[i] * interactRamp;
              forceX += cursor.vx * drag;
              forceY += cursor.vy * drag;
            }
            if (smoothF > 0.45) rippleGlint = true;
          }
        }


      }

      let vx = (curVelX[i] + (forceX - curOffX[i] * springK) * dt) * damping;
      let vy = (curVelY[i] + (forceY - curOffY[i] * springK) * dt) * damping;
      let ox = curOffX[i] + vx * dt;
      let oy = curOffY[i] + vy * dt;

      const maxDisp = reg === R_HAIR ? 30 : (reg === R_FACE || reg === R_EYE_L || reg === R_EYE_R || reg === R_BINDI) ? 6.5 : 18;
      const dMag = Math.hypot(ox, oy);
      if (dMag > maxDisp) {
        const s = maxDisp / dMag;
        ox *= s;
        oy *= s;
      }

      curVelX[i] = vx;
      curVelY[i] = vy;
      curOffX[i] = ox;
      curOffY[i] = oy;

      px += ox;
      py += oy;

      if (rippleGlint && bIdx < BASE_COLORS) {
        bIdx = BASE_COLORS + bIdx;
      }

      const sx = offX + px * scale;
      const sy = offY + py * scale;

      if (sx < -24 || sx > vw + 24 || sy < -24 || sy > vh + 24) continue;

      if (isLocked) {
        maskX[maskCnt] = offX + bx * scale;
        maskY[maskCnt] = offY + by * scale;
        maskCnt++;
      }

      pushDraw(bIdx, ch, sx, sy);
    }

    // ---- PHASE 1 AMBIENT FALLING PINK "ILOVEYOU" DUST ----
    if (elapsed < PHASE1_END + 0.35) {
      const frontierY = clamp((elapsed / (PHASE1_END - 0.25)) * SRC_H, 0, SRC_H);
      for (let k = 0; k < INTRO_PARTICLES; k++) {
        const p = introP[k];
        const py = ((p.y + elapsed * p.speed) % (SRC_H + 140)) - 70;
        const distAhead = py - frontierY;
        if (distAhead > 110 || py < -30) continue;

        const px = p.x + Math.sin(elapsed * p.swayFreq + p.phase) * p.swayAmp;
        const sx = offX + px * scale;
        const sy = offY + py * scale;
        if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;

        pushDraw(p.dustBucket, p.glyph, sx, sy);
      }
    }

    // ---- STRAY DRIFTING HAIR PARTICLES ----
    if (elapsed > 3.2 && strayParticles.length > 0) {
      for (let k = 0; k < strayParticles.length; k++) {
        const sp = strayParticles[k];
        const hi = sp.homeIdx;
        if (elapsed < lockTime[hi]) continue;

        const cycle = ((elapsed + sp.phase) % sp.period) / sp.period;
        if (cycle > 0.68) continue;
        const p = cycle / 0.68;
        const arc = Math.sin(p * Math.PI);
        const arcSmooth = arc * arc;

        const px = baseX[hi] + sp.driftX * arcSmooth * wind.gust
          + Math.sin(p * Math.PI * 2 * sp.curlFreq + sp.phase) * 5.0 * arc;
        const py = baseY[hi] + sp.driftY * arcSmooth
          + Math.cos(p * Math.PI * 2 + sp.phase) * 4.0 * arc;

        const sx = offX + px * scale;
        const sy = offY + py * scale;
        if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;

        pushDraw(baseColor[hi], sp.glyph, sx, sy);
      }
    }

    // =======================================================================
    // RENDER PASS 1: PURE #000000 + PULSING GLOWING "I LOVE YOU SO MUCH" BG
    // =======================================================================
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, vw, vh);

    // Animated glowing background text:
    // - Full portrait view: crisp glowing "I LOVE YOU SO MUCH MISHUU" header
    // - During & after zoom: smoothly expands bigger to fill all blank space in the background!
    const bgFadeIn = smoothstep(0.15, 1.8, elapsed);
    const neonPulse = 0.86 + 0.14 * Math.sin(elapsed * 1.45);
    const zp = camera.zoomProgress;
    const postZoom = smoothstep(ZOOM_END, ZOOM_END + 2.5, elapsed);

    // Header layer scales up and cross-fades cleanly into the full-screen glowing wall as zoom progresses
    const headerAlpha = bgFadeIn * neonPulse * (1 - smoothstep(0.08, 0.72, zp));
    if (headerAlpha > 0.005) {
      const hScale = 1 + zp * 0.48;
      ctx.save();
      ctx.globalAlpha = headerAlpha;
      ctx.translate(vw * 0.5, vh * 0.12);
      ctx.scale(hScale, hScale);
      ctx.translate(-vw * 0.5, -vh * 0.12);
      ctx.drawImage(bgTextCanvas, 0, 0, vw, vh);
      ctx.restore();
    }

    // Expanding full-background glowing wall that grows bigger during zoom and fills every blank corner
    const wallAlpha = bgFadeIn * neonPulse * smoothstep(0.05, 0.92, zp);
    if (wallAlpha > 0.005) {
      const wallBreath = postZoom * (Math.sin((elapsed - ZOOM_END) * 0.42) * 0.025);
      const wallScale = 0.66 + 0.40 * zp + wallBreath;
      ctx.save();
      ctx.globalAlpha = wallAlpha;
      ctx.translate(vw * 0.5, vh * 0.5);
      ctx.scale(wallScale, wallScale);
      ctx.translate(-vw * 0.5, -vh * 0.5);
      ctx.drawImage(bgWallCanvas, 0, 0, vw, vh);
      ctx.restore();
    }

    // =======================================================================
    // RENDER PASS 2: OPAQUE SILHOUETTE BACKING (KEEPS HER FACE 100% CRISP)
    // =======================================================================
    if (maskCnt > 0) {
      const mw = CELL_W * scale * 1.42;
      const mh = CELL_H * scale * 1.42;
      const halfW = mw * 0.5;
      const halfH = mh * 0.5;
      ctx.fillStyle = '#000000';
      for (let m = 0; m < maskCnt; m++) {
        ctx.fillRect(maskX[m] - halfW, maskY[m] - halfH, mw, mh);
      }
    }

    // =======================================================================
    // RENDER PASS 3: SHARP FULL-COLOR "ILOVEYOU" ASCII PORTRAIT
    // =======================================================================
    const fontSize = Math.max(4.6, CELL_H * scale * 1.14);
    ctx.font = `700 ${fontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", "Liberation Mono", "Courier New", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let b = 0; b < TOTAL_BUCKETS; b++) {
      const cnt = bucketCnt[b];
      if (cnt === 0) continue;
      ctx.fillStyle = BUCKET_COLORS[b];
      const chars = bucketChar[b];
      const xs = bucketX[b];
      const ys = bucketY[b];
      for (let j = 0; j < cnt; j++) {
        ctx.fillText(chars[j], xs[j], ys[j]);
      }
    }

    // =======================================================================
    // RENDER PASS 4: SILKY ROSE-GOLD RIBBON WAKE + FLOATING PETALS & HEARTS
    // =======================================================================
    if (cursor.haloAlpha > 0.01 || sparks.length > 0 || trail.length > 1) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // Silky tapered rose-pink to champagne-gold comet ribbon behind cursor
      if (trail.length > 1) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let t = 1; t < trail.length; t++) {
          const p0 = trail[t - 1];
          const p1 = trail[t];
          const frac = t / trail.length;
          const ageFade = clamp(1 - p1.age / 0.34, 0, 1);
          const alpha = frac * ageFade * 0.55;
          if (alpha < 0.01) continue;

          // Soft outer rose-pink silk glow
          ctx.strokeStyle = `rgba(255, 82, 148, ${(alpha * 0.65).toFixed(3)})`;
          ctx.lineWidth = Math.max(1.2, frac * 11 * ageFade);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();

          // Warm champagne-gold inner silk thread
          ctx.strokeStyle = `rgba(255, 224, 150, ${(alpha * 0.92).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.6, frac * 3.4 * ageFade);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      }

      // Soft rose-gold glow & delicate starlight core at pointer
      if (cursor.haloAlpha > 0.01 && cursor.haloX > -1000) {
        const hx = cursor.haloX;
        const hy = cursor.haloY;
        const haloR = 30 + Math.min(22, cursor.speed * 0.05);
        const grad = ctx.createRadialGradient(hx, hy, 1, hx, hy, haloR);
        grad.addColorStop(0, `rgba(255, 242, 212, ${(0.52 * cursor.haloAlpha).toFixed(3)})`);
        grad.addColorStop(0.30, `rgba(255, 108, 168, ${(0.24 * cursor.haloAlpha).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hx, hy, haloR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(255, 246, 222, ${(0.88 * cursor.haloAlpha).toFixed(3)})`;
        drawFourPointStar(ctx, hx, hy, 7.2, elapsed * 1.5);
      }

      // Floating glowing rose petals, mini hearts & stardust
      for (let k = 0; k < sparks.length; k++) {
        const sp = sparks[k];
        const p = sp.age / sp.life;
        const fade = p < 0.18 ? (p / 0.18) : (1 - (p - 0.18) / 0.82);
        const alpha = clamp(fade * fade * 0.90, 0, 1);
        if (alpha < 0.01) continue;

        const curSz = sp.size * (0.75 + 0.35 * Math.sin(p * Math.PI));
        ctx.fillStyle = `rgba(${sp.r},${sp.g},${sp.b},${alpha.toFixed(3)})`;
        if (sp.kind === 1) {
          drawMiniHeart(ctx, sp.x, sp.y, curSz, sp.rot);
        } else if (sp.kind === 2) {
          drawRosePetal(ctx, sp.x, sp.y, curSz * 1.15, sp.rot);
        } else {
          drawFourPointStar(ctx, sp.x, sp.y, curSz, sp.rot);
        }
      }

      ctx.restore();
    }

    requestAnimationFrame(renderFrame);
  }

  window.__WALLPAPER__ = {
    setElapsed(t) { manualElapsed = t; },
    clearElapsed() { manualElapsed = null; startTime = performance.now(); },
    setBlink(b) { eyeSystem.forcedBlink = b; },
    setCursor(x, y) { cursor.onMove(x, y); },
    clearCursor() { cursor.onLeave(); },
    getStats() {
      return {
        cells: N,
        scale: camera.scale,
        zoomProgress: camera.zoomProgress,
        blink: eyeSystem.blink,
        gazeX: eyeSystem.gazeX,
        gazeY: eyeSystem.gazeY,
      };
    }
  };

  const params = new URLSearchParams(window.location.search);
  if (params.has('_t')) {
    manualElapsed = parseFloat(params.get('_t')) || 0;
  }
  if (params.has('_blink')) {
    eyeSystem.forcedBlink = clamp(parseFloat(params.get('_blink')) || 0, 0, 1);
  }
  if (params.has('_cx') && params.has('_cy')) {
    const cx = parseFloat(params.get('_cx')) * window.innerWidth;
    const cy = parseFloat(params.get('_cy')) * window.innerHeight;
    cursor.onMove(cx, cy);
  }

  requestAnimationFrame(renderFrame);
})();
