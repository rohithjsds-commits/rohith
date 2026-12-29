(() => {
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const statLevel = document.getElementById("stat-level");
  const statTime = document.getElementById("stat-time");
  const statProgress = document.getElementById("stat-progress");
  const statTension = document.getElementById("stat-tension");
  const statBrake = document.getElementById("stat-brake");
  const statSluice = document.getElementById("stat-sluice");
  const statWater = document.getElementById("stat-water");
  const statLane = document.getElementById("stat-lane");
  const statBarge = document.getElementById("stat-barge");
  const statMode = document.getElementById("stat-mode");
  const controlsHint = document.getElementById("controls-hint");
  const winOverlay = document.getElementById("win-overlay");
  const winTitle = document.getElementById("win-title");
  const winDesc = document.getElementById("win-desc");
  const winStats = document.getElementById("win-stats");
  const nextLevelBtn = document.getElementById("next-level-btn");
  const replayBtn = document.getElementById("replay-btn");
  const restartBtn = document.getElementById("restart-btn");

  // Lightweight Web Audio API sound effects
  let audioCtx = null;
  function playTone(freq, duration = 0.06, type = "triangle", gainVal = 0.08) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
      gain.gain.setValueAtTime(gainVal, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch (_) {}
  }

  // Logical coordinate space (16:9) scaled to fit any screen
  const WORLD_W = 1280;
  const WORLD_H = 720;

  let viewScale = 1;
  let viewOffsetX = 0;
  let viewOffsetY = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const scaleX = window.innerWidth / WORLD_W;
    const scaleY = window.innerHeight / WORLD_H;
    viewScale = Math.min(scaleX, scaleY);
    viewOffsetX = (window.innerWidth - WORLD_W * viewScale) * 0.5;
    viewOffsetY = (window.innerHeight - WORLD_H * viewScale) * 0.5;
  }
  window.addEventListener("resize", resize);
  resize();

  // Channel spline points from lower-left basin up through terraced levels to upper-right quay
  const channelPoints = [
    { x: 110, y: 615 },
    { x: 260, y: 595 },
    { x: 420, y: 530 },
    { x: 560, y: 475 },
    { x: 720, y: 395 },
    { x: 875, y: 325 },
    { x: 1030, y: 245 },
    { x: 1140, y: 220 },
  ];

  // Precompute channel arc-length table for smooth 1D-along-channel barge movement
  const channelSamples = [];
  let totalChannelLen = 0;
  (function buildChannelTable() {
    const stepsPerSeg = 24;
    let prev = channelPoints[0];
    channelSamples.push({ x: prev.x, y: prev.y, s: 0, angle: 0 });
    for (let i = 0; i < channelPoints.length - 1; i++) {
      const p0 = channelPoints[Math.max(0, i - 1)];
      const p1 = channelPoints[i];
      const p2 = channelPoints[i + 1];
      const p3 = channelPoints[Math.min(channelPoints.length - 1, i + 2)];
      for (let step = 1; step <= stepsPerSeg; step++) {
        const t = step / stepsPerSeg;
        const pt = catmullRom(p0, p1, p2, p3, t);
        const dx = pt.x - prev.x;
        const dy = pt.y - prev.y;
        totalChannelLen += Math.hypot(dx, dy);
        channelSamples.push({
          x: pt.x,
          y: pt.y,
          s: totalChannelLen,
          angle: Math.atan2(dy, dx),
        });
        prev = pt;
      }
    }
  })();

  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return {
      x:
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y:
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    };
  }

  function sampleChannelAt(s) {
    const clamped = Math.max(0, Math.min(totalChannelLen, s));
    let lo = 0;
    let hi = channelSamples.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (channelSamples[mid].s <= clamped) lo = mid;
      else hi = mid;
    }
    const a = channelSamples[lo];
    const b = channelSamples[hi];
    const span = b.s - a.s || 1;
    const t = (clamped - a.s) / span;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: a.angle + (b.angle - a.angle) * t,
    };
  }

  // Sluice gate & destination positions along channel
  const sluicePos = sampleChannelAt(totalChannelLen * 0.82);
  const startS = 70;
  const destS = totalChannelLen - 55;

  // Interaction points along the upper hillside path
  const interactionPoints = [
    {
      id: "sluice",
      label: "Sluice Gate",
      x: sluicePos.x - 10,
      y: sluicePos.y - 44,
      actionText: "Toggle Sluice",
    },
    {
      id: "mirrorSwitch1",
      label: "Mirror Switch 1",
      mirrorIndex: 0,
      x: 910,
      y: 215,
      actionText: "Rotate Mirror 1 (+45°)",
    },
    {
      id: "mirrorSwitch2",
      label: "Mirror Switch 2",
      mirrorIndex: 1,
      x: 990,
      y: 190,
      actionText: "Rotate Mirror 2 (+45°)",
    },
    {
      id: "mirrorSwitch3",
      label: "Mirror Switch 3",
      mirrorIndex: 2,
      x: 1060,
      y: 165,
      actionText: "Rotate Mirror 3 (+45°)",
    },
    {
      id: "capstan",
      label: "Capstan",
      x: 1125,
      y: 145,
      actionText: "Operate Capstan",
    },
  ];

  // Level definitions
  const levels = [
    {
      id: 1,
      name: "Calm Terraces",
      currentBase: -16,
      currentSurge: 4,
      barriers: [],
    },
    {
      id: 2,
      name: "Timber Narrows",
      currentBase: -28,
      currentSurge: 8,
      barriers: [
        { s: totalChannelLen * 0.36, blockedSide: -1 },
        { s: totalChannelLen * 0.62, blockedSide: 1 },
      ],
    },
    {
      id: 3,
      name: "Monsoon Gorge",
      currentBase: -36,
      currentSurge: 12,
      barriers: [
        { s: totalChannelLen * 0.28, blockedSide: -1 },
        { s: totalChannelLen * 0.50, blockedSide: 1 },
        { s: totalChannelLen * 0.72, blockedSide: -1 },
      ],
    },
    {
      id: 4,
      name: "Solar Lock",
      currentBase: -44,
      currentSurge: 16,
      barriers: [
        { s: totalChannelLen * 0.25, blockedSide: 1 },
        { s: totalChannelLen * 0.48, blockedSide: -1 },
        { s: totalChannelLen * 0.68, blockedSide: 1 },
        { s: totalChannelLen * 0.84, blockedSide: -1 },
      ],
    },
    {
      id: 5,
      name: "Twin Lock",
      currentBase: -50,
      currentSurge: 18,
      timeLimit: 0,
      barriers: [
        { s: totalChannelLen * 0.22, blockedSide: -1 },
        { s: totalChannelLen * 0.42, blockedSide: 1 },
        { s: totalChannelLen * 0.62, blockedSide: -1 },
        { s: totalChannelLen * 0.80, blockedSide: 1 },
      ],
    },
    {
      id: 6,
      name: "Grand Monsoon (Final)",
      currentBase: -56,
      currentSurge: 20,
      timeLimit: 120,
      barriers: [
        { s: totalChannelLen * 0.22, blockedSide: 1 },
        { s: totalChannelLen * 0.44, blockedSide: -1 },
        { s: totalChannelLen * 0.64, blockedSide: 1 },
        { s: totalChannelLen * 0.82, blockedSide: -1 },
      ],
    },
  ];

  // Game state
  const state = {
    time: 0,
    levelIndex: 1, // Start on Level 2 (combines moving currents, chain resistance, and obstacles)
    unlockedLevel: 2,
    activeBargeIndex: 0,
    barges: [
      { id: 1, name: "Barge 1", s: startS, v: 0, offset: -11, ropeLength: 0, ropeTension: 0, color: "#6e472b" },
      { id: 2, name: "Barge 2", s: startS + 45, v: 0, offset: 11, ropeLength: 0, ropeTension: 0, color: "#4e5d6c" },
    ],
    bargeS: startS, // synced with active barge
    bargeV: 0,
    bargeOffset: -11,
    player: {
      x: 1030,
      y: 165,
      speed: 210,
      facing: 1,
      engaged: null, // null | "capstan"
    },
    capstan: {
      x: 1125,
      y: 145,
      radius: 34,
      angle: 0,
      angVel: 0,
      brake: true,
      teeth: 16,
      lastTooth: 0,
      pawlKick: 0,
    },
    ropeLength: 0,
    ropeTension: 0,
    sluiceOpen: true,
    waterLevel: 0.55, // 0.35 to 1.0 (monsoon runoff)
    timeLeft: 0,
    elapsedTime: 0,
    switchesUsed: 0,
    failed: false,
    won: false,
    mirrors: [
      { x: 905, y: 145, angle: 0, targetAngle: 0 },
      { x: 985, y: 120, angle: Math.PI / 4, targetAngle: Math.PI / 4 },
      { x: 1060, y: 95, angle: Math.PI / 2, targetAngle: Math.PI / 2 },
    ],
    keys: new Set(),
    mouseDragging: false,
    lastMouseAngle: 0,
    waterParticles: [],
  };

  function resetGame() {
    state.activeBargeIndex = 0;
    state.barges[0].s = startS;
    state.barges[0].v = 0;
    state.barges[0].offset = -11;
    state.barges[1].s = startS + 45;
    state.barges[1].v = 0;
    state.barges[1].offset = 11;
    state.bargeS = startS;
    state.bargeV = 0;
    state.bargeOffset = -11;
    state.won = false;
    state.failed = false;
    state.elapsedTime = 0;
    state.switchesUsed = 0;
    state.timeLeft = levels[state.levelIndex].timeLimit || 0;
    winStats.textContent = "";
    replayBtn.style.display = "none";
    winOverlay.classList.add("hidden");
    state.player.x = 1030;
    state.player.y = 165;
    state.player.engaged = null;
    state.capstan.angle = 0;
    state.capstan.angVel = 0;
    state.capstan.brake = true;
    state.capstan.lastTooth = 0;
    state.capstan.pawlKick = 0;
    state.sluiceOpen = true;
    state.waterLevel = 0.55;
    for (const b of state.barges) {
      const bPos = sampleChannelAt(b.s);
      b.ropeLength = Math.hypot(state.capstan.x - bPos.x, state.capstan.y - bPos.y);
      b.ropeTension = 0;
    }
    state.ropeLength = state.barges[0].ropeLength;
    state.ropeTension = 0;
  }
  resetGame();
  restartBtn.addEventListener("click", resetGame);
  replayBtn.addEventListener("click", () => {
    state.levelIndex = 0;
    resetGame();
  });
  nextLevelBtn.addEventListener("click", () => {
    if (state.levelIndex < levels.length - 1) {
      state.levelIndex++;
      resetGame();
    }
  });

  // Initialize water flow particles
  for (let i = 0; i < 48; i++) {
    state.waterParticles.push({
      s: Math.random() * totalChannelLen,
      offset: (Math.random() - 0.5) * 26,
      speed: 28 + Math.random() * 24,
      size: 1.5 + Math.random() * 2.2,
    });
  }

  function getNearestInteractionPoint(maxDist = 85) {
    let best = null;
    let bestDist = maxDist;
    for (const pt of interactionPoints) {
      const d = Math.hypot(state.player.x - pt.x, state.player.y - pt.y);
      if (d < bestDist) {
        bestDist = d;
        best = pt;
      }
    }
    return best;
  }

  // Input handling
  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) {
      e.preventDefault();
    }
    if (k === " " && !state.keys.has(" ")) {
      state.capstan.brake = !state.capstan.brake;
    }
    if ((k === "f" || k === "enter") && !state.keys.has(k)) {
      if (state.player.engaged === "capstan") {
        state.player.engaged = null;
      } else {
        const near = getNearestInteractionPoint();
        if (near) {
          if (near.id === "capstan") {
            state.player.engaged = "capstan";
            state.player.x = near.x - 44;
            state.player.y = near.y + 12;
          } else if (near.id === "sluice") {
            state.sluiceOpen = !state.sluiceOpen;
            state.switchesUsed++;
            playTone(220, 0.08, "square", 0.05);
          } else if (near.mirrorIndex !== undefined) {
            const m = state.mirrors[near.mirrorIndex];
            m.targetAngle += Math.PI / 4;
            state.switchesUsed++;
            playTone(440, 0.07, "sine", 0.06);
          }
        }
      }
    }
    if (k === "escape" && state.player.engaged) {
      state.player.engaged = null;
    }
    if ((k === "q" || k === "tab") && !state.keys.has(k)) {
      e.preventDefault();
      state.activeBargeIndex = (state.activeBargeIndex + 1) % state.barges.length;
      const active = state.barges[state.activeBargeIndex];
      state.bargeS = active.s;
      state.bargeV = active.v;
      state.bargeOffset = active.offset;
      state.ropeLength = active.ropeLength;
      state.ropeTension = active.ropeTension;
    }
    if (k === "r") {
      resetGame();
  restartBtn.addEventListener("click", resetGame);
  replayBtn.addEventListener("click", () => {
    state.levelIndex = 0;
    resetGame();
  });
  nextLevelBtn.addEventListener("click", () => {
    if (state.levelIndex < levels.length - 1) {
      state.levelIndex++;
      resetGame();
    }
  });
    }
    state.keys.add(k);
  });

  window.addEventListener("keyup", (e) => {
    state.keys.delete(e.key.toLowerCase());
  });

  function screenToWorld(clientX, clientY) {
    return {
      x: (clientX - viewOffsetX) / viewScale,
      y: (clientY - viewOffsetY) / viewScale,
    };
  }

  canvas.addEventListener("pointerdown", (e) => {
    const pt = screenToWorld(e.clientX, e.clientY);
    const dist = Math.hypot(pt.x - state.capstan.x, pt.y - state.capstan.y);
    if (dist <= state.capstan.radius * 2.1) {
      state.mouseDragging = true;
      state.lastMouseAngle = Math.atan2(
        pt.y - state.capstan.y,
        pt.x - state.capstan.x
      );
      canvas.setPointerCapture(e.pointerId);
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!state.mouseDragging) return;
    const pt = screenToWorld(e.clientX, e.clientY);
    const angle = Math.atan2(pt.y - state.capstan.y, pt.x - state.capstan.x);
    let delta = angle - state.lastMouseAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    state.lastMouseAngle = angle;

    // Winding clockwise/counter-clockwise adjusts rope
    state.capstan.angle += delta;
    state.ropeLength = Math.max(
      55,
      Math.min(totalChannelLen + 100, state.ropeLength - delta * 28)
    );
  });

  canvas.addEventListener("pointerup", () => {
    state.mouseDragging = false;
  });

  function getCurrentAt(s, laneOffset = state.bargeOffset) {
    const lvl = levels[state.levelIndex];
    // Sluice direction: when open (CHANNEL), full current flows; when diverted, current is calmed
    const base = state.sluiceOpen ? lvl.currentBase : lvl.currentBase * 0.25;
    const surge = Math.sin(state.time * 1.4 - s * 0.012) * (state.sluiceOpen ? lvl.currentSurge : lvl.currentSurge * 0.25);
    const sluiceBoost = s > totalChannelLen * 0.65 && state.sluiceOpen ? -10 : 0;

    // Panel positions modulate local water flow (angled panels deflect/calm current)
    let panelFactor = 1.0;
    const pos = sampleChannelAt(s);
    for (const m of state.mirrors) {
      const d = Math.hypot(pos.x - m.x, pos.y - m.y);
      if (d < 220) {
        const align = Math.abs(Math.sin(m.angle));
        panelFactor *= 0.45 + align * 0.8;
      }
    }

    // Cross-lane displacement: a heavy barge in one lane displaces water into the other lane
    let crossLaneFactor = 1.0;
    const isLane1 = laneOffset < 0;
    for (const other of state.barges) {
      const otherIsLane1 = other.offset < 0;
      if (otherIsLane1 !== isLane1 && Math.abs(other.s - s) < 130) {
        // Presence of a heavy barge in the opposite lane intensifies flow in this lane
        crossLaneFactor += 0.35;
      }
    }

    // Dynamic water level intensifies currents during monsoon runoff
    const runoffMult = 0.75 + state.waterLevel * 0.75;

    // Two separate water lanes with opposite current directions:
    // Lane 1 (offset < 0): Downstream (-s); Lane 2 (offset >= 0): Upstream eddy (+s)
    const laneDir = isLane1 ? 1 : -0.45;
    return (base + surge + sluiceBoost) * panelFactor * crossLaneFactor * runoffMult * laneDir;
  }

  function update(dt) {
    if (state.won || state.failed) return;
    state.time += dt;
    state.elapsedTime += dt;

    // Countdown timer for timed final challenge
    const lvl = levels[state.levelIndex];
    if (lvl.timeLimit > 0) {
      state.timeLeft = Math.max(0, state.timeLeft - dt);
      if (state.timeLeft <= 0) {
        state.failed = true;
        winTitle.textContent = "Time's Up!";
        winDesc.textContent = "The monsoon surge overwhelmed the schedule. Try again!";
        nextLevelBtn.style.display = "none";
        winOverlay.classList.remove("hidden");
        return;
      }
    }

    // Monsoon runoff: periodic heavy surges raise water level; open sluice drains it faster
    const monsoonInflow = 0.045 + Math.max(0, Math.sin(state.time * 0.55)) * 0.055;
    const drainRate = state.sluiceOpen ? 0.075 : 0.025;
    state.waterLevel = Math.max(0.35, Math.min(1.0, state.waterLevel + (monsoonInflow - drainRate) * dt));

    // Smoothly rotate mirror panels toward their target 45-degree increments
    for (const m of state.mirrors) {
      m.angle += (m.targetAngle - m.angle) * Math.min(1, dt * 10);
    }

    // Player movement between interaction points when not engaged
    if (!state.player.engaged) {
      const moveX =
        (state.keys.has("d") || state.keys.has("arrowright") ? 1 : 0) -
        (state.keys.has("a") || state.keys.has("arrowleft") ? 1 : 0);
      if (moveX !== 0) {
        state.player.facing = moveX;
        state.player.x = Math.max(880, Math.min(1170, state.player.x + moveX * state.player.speed * dt));
        // Follow gentle hillside slope between sluice and quay
        const t = (state.player.x - 880) / (1170 - 880);
        state.player.y = 225 - t * 75;
      }
    }

    // Capstan keyboard control (only when engaged at capstan)
    const windInput =
      state.player.engaged === "capstan"
        ? (state.keys.has("w") || state.keys.has("arrowup") ? 1 : 0) -
          (state.keys.has("s") || state.keys.has("arrowdown") ? 1 : 0)
        : 0;

    // Lateral barge steering while engaged at capstan
    if (state.player.engaged === "capstan") {
      const steerInput =
        (state.keys.has("d") || state.keys.has("arrowright") ? 1 : 0) -
        (state.keys.has("a") || state.keys.has("arrowleft") ? 1 : 0);
      state.bargeOffset = Math.max(
        -14,
        Math.min(14, state.bargeOffset + steerInput * 26 * dt)
      );
    }

    if (windInput !== 0) {
      // Anchor chain resistance: winding against high tension slows the capstan
      const loadResistance = windInput > 0 ? Math.max(0.22, 1 - state.ropeTension * 0.78) : 1;
      const targetVel = windInput * 3.0 * loadResistance;
      if (windInput < 0 && state.capstan.brake) {
        // Ratchet pawl prevents unwinding while engaged
        state.capstan.angVel = 0;
      } else {
        state.capstan.angVel += (targetVel - state.capstan.angVel) * Math.min(1, dt * 8);
      }
    } else {
      state.capstan.angVel *= Math.pow(0.05, dt);
      // If ratchet is off and chain is taut, tension slowly unwinds the drum
      if (!state.capstan.brake && state.ropeTension > 0.05) {
        state.capstan.angVel -= state.ropeTension * 1.4 * dt;
      }
    }

    state.capstan.angle += state.capstan.angVel * dt;
    // Detect ratchet tooth clicks for visual pawl kick
    const toothStep = (Math.PI * 2) / state.capstan.teeth;
    const currentTooth = Math.floor(state.capstan.angle / toothStep);
    if (currentTooth !== state.capstan.lastTooth) {
      state.capstan.lastTooth = currentTooth;
      if (state.capstan.brake) {
        state.capstan.pawlKick = 1;
        playTone(320, 0.03, "triangle", 0.04);
      }
    }
    state.capstan.pawlKick = Math.max(0, state.capstan.pawlKick - dt * 8);

    state.ropeLength = Math.max(
      55,
      Math.min(totalChannelLen + 120, state.ropeLength - state.capstan.angVel * 30 * dt)
    );

    // Sync active barge from capstan/steering
    const activeBarge = state.barges[state.activeBargeIndex];
    activeBarge.offset = state.bargeOffset;
    activeBarge.ropeLength = state.ropeLength;

    // Physics for both heavy barges
    const activeBarriers = levels[state.levelIndex].barriers;
    for (let i = 0; i < state.barges.length; i++) {
      const b = state.barges[i];
      const bPos = sampleChannelAt(b.s);
      const dx = state.capstan.x - bPos.x;
      const dy = state.capstan.y - bPos.y;
      const distToCapstan = Math.hypot(dx, dy);

      const currentForce = getCurrentAt(b.s, b.offset);
      let totalForce = currentForce * 0.85; // heavy barge inertia

      if (i === state.activeBargeIndex) {
        const stretch = distToCapstan - b.ropeLength;
        if (stretch > 0) {
          totalForce += stretch * 220;
          b.ropeTension = Math.min(1, stretch / 45);
        } else {
          b.ropeTension *= Math.pow(0.02, dt);
        }
        state.ropeTension = b.ropeTension;
      } else {
        b.ropeTension *= Math.pow(0.02, dt);
      }

      totalForce += -b.v * 4.2; // heavy barge water drag
      b.v += totalForce * dt;
      let nextS = Math.max(40, Math.min(totalChannelLen - 35, b.s + b.v * dt));

      for (const bar of activeBarriers) {
        if (Math.abs(nextS - bar.s) < 20) {
          const isBlocked =
            (bar.blockedSide < 0 && b.offset < 3) ||
            (bar.blockedSide > 0 && b.offset > -3);
          if (isBlocked && b.s < bar.s && nextS >= bar.s - 18) {
            nextS = bar.s - 18;
            b.v = Math.min(0, b.v);
          }
        }
      }
      b.s = nextS;
    }

    state.bargeS = activeBarge.s;
    state.bargeV = activeBarge.v;

    // Update water particles: Lane 1 (offset < 0) flows downstream, Lane 2 (offset >= 0) flows upstream
    const flowMult = state.sluiceOpen ? 1.0 : 0.3;
    for (const p of state.waterParticles) {
      const dir = p.offset < 0 ? -1 : 0.65;
      p.s += dir * p.speed * flowMult * dt;
      if (p.s < 0) {
        p.s = totalChannelLen;
        p.offset = (Math.random() - 0.5) * 26;
      } else if (p.s > totalChannelLen) {
        p.s = 0;
        p.offset = (Math.random() - 0.5) * 26;
      }
    }

    // Check destination arrival (both heavy barges must reach destS)
    const allDocked = state.barges.every((b) => b.s >= destS);
    if (!state.won && allDocked) {
      state.won = true;
      playTone(523.25, 0.14, "sine", 0.08);
      setTimeout(() => playTone(659.25, 0.18, "sine", 0.08), 110);
      setTimeout(() => playTone(783.99, 0.25, "sine", 0.08), 220);

      if (state.levelIndex + 1 > state.unlockedLevel - 1 && state.levelIndex + 1 < levels.length) {
        state.unlockedLevel = state.levelIndex + 2;
      }
      winTitle.textContent =
        state.levelIndex === levels.length - 1
          ? "Final Victory!"
          : `Level ${lvl.id} Complete!`;
      winStats.textContent = `Time: ${state.elapsedTime.toFixed(1)}s • Switches: ${state.switchesUsed} • Water: ${Math.round(state.waterLevel * 100)}%`;
      if (state.levelIndex < levels.length - 1) {
        winDesc.textContent = `You conquered ${lvl.name}. Level ${lvl.id + 1} (${levels[state.levelIndex + 1].name}) is now unlocked!`;
        nextLevelBtn.style.display = "inline-block";
        replayBtn.style.display = "none";
      } else {
        winDesc.textContent = `You mastered ${lvl.name} and completed all levels!`;
        nextLevelBtn.style.display = "none";
        replayBtn.style.display = "inline-block";
      }
      winOverlay.classList.remove("hidden");
    }

    // Fail if sluice overflows completely on timed final challenge
    if (lvl.timeLimit > 0 && state.waterLevel >= 0.99) {
      state.failed = true;
      winTitle.textContent = "Sluice Overflow!";
      winDesc.textContent = "The terrace bunds overflowed! Keep the sluice open to drain excess runoff.";
      nextLevelBtn.style.display = "none";
      winOverlay.classList.remove("hidden");
      return;
    }

    // Update HUD
    statLevel.textContent = `${lvl.id} - ${lvl.name}`;
    statTime.textContent = lvl.timeLimit > 0 ? `${Math.ceil(state.timeLeft)}s` : "--";
    statTime.style.color = lvl.timeLimit > 0 && state.timeLeft <= 20 ? "#e06d53" : "#f6f8ee";
    const p1 = Math.round(Math.max(0, Math.min(100, ((state.barges[0].s - startS) / (destS - startS)) * 100)));
    const p2 = Math.round(Math.max(0, Math.min(100, ((state.barges[1].s - startS) / (destS - startS)) * 100)));
    const progress = Math.round((p1 + p2) * 0.5);
    statProgress.textContent = `B1:${p1}% B2:${p2}% (${progress}%)`;
    const activePct = state.activeBargeIndex === 0 ? p1 : p2;
    statBarge.textContent = `BARGE ${state.activeBargeIndex + 1} (${activePct}%)`;
    const tensionPct = Math.round(state.ropeTension * 100);
    statTension.textContent = tensionPct >= 75 ? `${tensionPct}% (HIGH)` : `${tensionPct}%`;
    statTension.style.color = tensionPct >= 75 ? "#e6a85c" : "#f6f8ee";
    statBrake.textContent = state.capstan.brake ? "ON" : "OFF";
    statSluice.textContent = state.sluiceOpen ? "CHANNEL" : "DIVERTED";
    const waterPct = Math.round(state.waterLevel * 100);
    const isOverflow = state.waterLevel >= 0.88;
    statWater.textContent = isOverflow ? `${waterPct}% OVERFLOW!` : `${waterPct}%`;
    statWater.style.color = isOverflow ? "#e06d53" : "#f6f8ee";
    statLane.textContent = state.bargeOffset < 0 ? "LANE 1 (DOWN)" : "LANE 2 (UP)";
    statMode.textContent = state.player.engaged === "capstan" ? "CAPSTAN" : "WALKING";

    if (state.player.engaged === "capstan") {
      controlsHint.innerHTML =
        '<span><kbd>W</kbd>/<kbd>↑</kbd> Wind</span>' +
        '<span><kbd>S</kbd>/<kbd>↓</kbd> Unwind</span>' +
        '<span><kbd>A</kbd>/<kbd>D</kbd> Switch Lane</span>' +
        '<span><kbd>Q</kbd> Switch Barge</span>' +
        '<span><kbd>Space</kbd> Brake</span>' +
        '<span><kbd>F</kbd> Leave</span>';
    } else {
      controlsHint.innerHTML =
        '<span><kbd>A</kbd>/<kbd>D</kbd> or <kbd>←</kbd>/<kbd>→</kbd> Move</span>' +
        '<span><kbd>F</kbd> Interact</span>' +
        '<span><kbd>Space</kbd> Brake</span>' +
        '<span><kbd>R</kbd> Reset</span>';
    }
  }

  function drawSkyAndHills() {
    const skyGrad = ctx.createLinearGradient(0, 0, 0, WORLD_H);
    skyGrad.addColorStop(0, "#87a99b");
    skyGrad.addColorStop(0.45, "#b7cca8");
    skyGrad.addColorStop(1, "#2c462f");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    // Distant misty mountains
    ctx.fillStyle = "#5f7d68";
    ctx.beginPath();
    ctx.moveTo(0, 260);
    ctx.quadraticCurveTo(220, 150, 480, 220);
    ctx.quadraticCurveTo(760, 120, 1020, 185);
    ctx.quadraticCurveTo(1160, 150, WORLD_W, 190);
    ctx.lineTo(WORLD_W, WORLD_H);
    ctx.lineTo(0, WORLD_H);
    ctx.closePath();
    ctx.fill();
  }

  function drawTerraces() {
    const terraces = [
      { y: 180, color: "#4d7845", water: "#5d8c78", curve: 35 },
      { y: 270, color: "#456e3f", water: "#55826f", curve: 45 },
      { y: 365, color: "#3d6539", water: "#4c7866", curve: 50 },
      { y: 465, color: "#345932", water: "#446e5d", curve: 55 },
      { y: 565, color: "#2a4b2a", water: "#3b6253", curve: 45 },
    ];

    terraces.forEach((t, idx) => {
      // Terrace paddy water surface
      ctx.fillStyle = t.water;
      ctx.beginPath();
      ctx.moveTo(0, t.y);
      ctx.bezierCurveTo(
        WORLD_W * 0.3,
        t.y + t.curve,
        WORLD_W * 0.65,
        t.y - t.curve * 0.7,
        WORLD_W,
        t.y - 40
      );
      ctx.lineTo(WORLD_W, WORLD_H);
      ctx.lineTo(0, WORLD_H);
      ctx.closePath();
      ctx.fill();

      // Lush green rice shoots band
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.moveTo(0, t.y + 18);
      ctx.bezierCurveTo(
        WORLD_W * 0.3,
        t.y + t.curve + 18,
        WORLD_W * 0.65,
        t.y - t.curve * 0.7 + 18,
        WORLD_W,
        t.y - 22
      );
      ctx.lineTo(WORLD_W, WORLD_H);
      ctx.lineTo(0, WORLD_H);
      ctx.closePath();
      ctx.fill();

      // Stone/earth retaining bund along terrace edge
      ctx.strokeStyle = idx % 2 === 0 ? "#6d5f47" : "#5e513c";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(0, t.y);
      ctx.bezierCurveTo(
        WORLD_W * 0.3,
        t.y + t.curve,
        WORLD_W * 0.65,
        t.y - t.curve * 0.7,
        WORLD_W,
        t.y - 40
      );
      ctx.stroke();
    });
  }

  function drawWaterChannel() {
    // Channel stone banks
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#5b5342";
    ctx.lineWidth = 64;
    ctx.beginPath();
    channelSamples.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();

    // Channel water (widens & brightens during high monsoon water level)
    ctx.strokeStyle = state.waterLevel >= 0.88 ? "#347c8a" : "#2d6a76";
    ctx.lineWidth = 46 + state.waterLevel * 10;
    ctx.stroke();

    // Overflow indicator ripples along banks when water level is critical
    if (state.waterLevel >= 0.88) {
      ctx.save();
      ctx.strokeStyle = `rgba(224, 109, 83, ${0.35 + Math.sin(state.time * 6) * 0.2})`;
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 12]);
      ctx.stroke();
      ctx.restore();
    }

    // Subtle lighter water center
    ctx.strokeStyle = "#3c8391";
    ctx.lineWidth = 26;
    ctx.stroke();

    // Center divider separating the two water lanes
    ctx.save();
    ctx.strokeStyle = "rgba(180, 170, 145, 0.55)";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 8]);
    ctx.stroke();
    ctx.restore();

    // Flowing water streaks & directional chevrons
    for (const p of state.waterParticles) {
      const pos = sampleChannelAt(p.s);
      const nx = -Math.sin(pos.angle);
      const ny = Math.cos(pos.angle);
      const px = pos.x + nx * p.offset;
      const py = pos.y + ny * p.offset;

      ctx.save();
      ctx.translate(px, py);
      // Lane 1 (offset < 0) points downstream; Lane 2 (offset >= 0) points upstream
      ctx.rotate(p.offset < 0 ? pos.angle + Math.PI : pos.angle);
      ctx.strokeStyle = state.sluiceOpen
        ? "rgba(215, 248, 255, 0.55)"
        : "rgba(215, 248, 255, 0.3)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-6, 0);
      ctx.lineTo(4, 0);
      ctx.moveTo(1, -2.5);
      ctx.lineTo(5, 0);
      ctx.lineTo(1, 2.5);
      ctx.stroke();
      ctx.restore();
    }

    // Destination marker at upper quay
    const destPos = sampleChannelAt(destS);
    ctx.save();
    ctx.translate(destPos.x, destPos.y);
    ctx.strokeStyle = state.won ? "#8cc979" : "rgba(230, 240, 200, 0.85)";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // Mooring flag
    ctx.fillStyle = "#5c4632";
    ctx.fillRect(18, -42, 3, 36);
    ctx.fillStyle = state.won ? "#78b865" : "#e6a85c";
    ctx.beginPath();
    ctx.moveTo(21, -42);
    ctx.lineTo(42, -35);
    ctx.lineTo(21, -28);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Narrow water passages & wooden barriers
    for (const b of levels[state.levelIndex].barriers) {
      const bPos = sampleChannelAt(b.s);
      ctx.save();
      ctx.translate(bPos.x, bPos.y);
      ctx.rotate(bPos.angle);

      // Stone/timber pilings narrowing the passage
      ctx.fillStyle = "#4f4739";
      ctx.fillRect(-10, -34, 20, 10);
      ctx.fillRect(-10, 24, 20, 10);

      // Wooden barrier boom blocking one side
      ctx.fillStyle = "#7a4e2d";
      ctx.strokeStyle = "#3d2616";
      ctx.lineWidth = 2;
      if (b.blockedSide < 0) {
        ctx.fillRect(-5, -26, 10, 28);
        ctx.strokeRect(-5, -26, 10, 28);
      } else {
        ctx.fillRect(-5, -2, 10, 28);
        ctx.strokeRect(-5, -2, 10, 28);
      }
      ctx.restore();
    }

    // Sluice gate near upper terrace
    const gatePos = sampleChannelAt(totalChannelLen * 0.82);
    ctx.save();
    ctx.translate(gatePos.x, gatePos.y);
    ctx.rotate(gatePos.angle);
    ctx.fillStyle = "#4b382a";
    ctx.fillRect(-6, -32, 12, 64);
    ctx.fillStyle = state.sluiceOpen ? "#78b865" : "#d96b43";
    ctx.fillRect(-3, state.sluiceOpen ? -28 : -16, 6, state.sluiceOpen ? 16 : 32);
    ctx.restore();
  }

  function drawMirrorsAndSwitch() {
    // Draw each switch and its connection to its corresponding mirror panel
    for (const sw of interactionPoints) {
      if (sw.mirrorIndex === undefined) continue;
      const m = state.mirrors[sw.mirrorIndex];

      // Connecting cable between switch and mirror panel
      ctx.save();
      ctx.strokeStyle = "rgba(216, 230, 195, 0.35)";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(sw.x, sw.y);
      ctx.lineTo(m.x, m.y);
      ctx.stroke();
      ctx.restore();

      // Switch lever
      ctx.save();
      ctx.translate(sw.x, sw.y);
      ctx.fillStyle = "#5b5342";
      ctx.fillRect(-10, 4, 20, 10);
      ctx.strokeStyle = "#d8e6c3";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.lineTo(0, -10);
      ctx.stroke();
      ctx.fillStyle = "#e6a85c";
      ctx.beginPath();
      ctx.arc(0, -12, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Rotating mirror panels
    for (const m of state.mirrors) {
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.fillStyle = "#4f4739";
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(m.angle);
      // Reflected light beam
      ctx.strokeStyle = "rgba(255, 245, 190, 0.28)";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -90);
      ctx.stroke();

      // Mirror frame & glass
      ctx.fillStyle = "#5c4632";
      ctx.fillRect(-22, -4, 44, 8);
      ctx.fillStyle = "#bfe6f2";
      ctx.fillRect(-20, -2, 40, 4);
      ctx.restore();
    }
  }

  function drawQuayAndCapstan() {
    const cx = state.capstan.x;
    const cy = state.capstan.y;

    // Stone quay platform
    ctx.fillStyle = "#7a705c";
    ctx.strokeStyle = "#4f4739";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(cx - 58, cy - 50, 116, 100, 10);
    ctx.fill();
    ctx.stroke();

    // Capstan base & ratchet gear
    ctx.fillStyle = "#4a3828";
    ctx.beginPath();
    ctx.arc(cx, cy, state.capstan.radius + 7, 0, Math.PI * 2);
    ctx.fill();

    // Ratchet teeth ring
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(state.capstan.angle);
    ctx.fillStyle = "#8a9499";
    const teeth = state.capstan.teeth;
    for (let i = 0; i < teeth; i++) {
      ctx.rotate((Math.PI * 2) / teeth);
      ctx.beginPath();
      ctx.moveTo(state.capstan.radius + 1, -3);
      ctx.lineTo(state.capstan.radius + 8, 0);
      ctx.lineTo(state.capstan.radius + 1, 3);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Ratchet pawl on quay
    ctx.save();
    ctx.translate(cx - state.capstan.radius - 12, cy - 10);
    ctx.rotate(state.capstan.brake ? -0.15 + state.capstan.pawlKick * 0.25 : -0.65);
    ctx.fillStyle = state.capstan.brake ? "#d96b43" : "#7c8589";
    ctx.fillRect(0, -3, 18, 6);
    ctx.restore();

    // Capstan drum
    ctx.fillStyle = "#7d5938";
    ctx.beginPath();
    ctx.arc(cx, cy, state.capstan.radius, 0, Math.PI * 2);
    ctx.fill();

    // Rotating capstan bars
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(state.capstan.angle);
    ctx.strokeStyle = "#c99a64";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(state.capstan.radius + 18, 0);
      ctx.stroke();
    }
    ctx.restore();

    // Center pin
    ctx.fillStyle = state.capstan.brake ? "#d96b43" : "#d8e6c3";
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawBargeAndRope() {
    for (let i = 0; i < state.barges.length; i++) {
      const b = state.barges[i];
      const isActive = i === state.activeBargeIndex;
      const pos = sampleChannelAt(b.s);
      const nx = -Math.sin(pos.angle);
      const ny = Math.cos(pos.angle);
      const bx = pos.x + nx * b.offset;
      const by = pos.y + ny * b.offset;
      const bob = Math.sin(state.time * 2.8 + i * 1.5) * 2.2;

      if (isActive) {
        // Anchor chain from capstan to active barge bow
        const bowX = bx + Math.cos(pos.angle) * 28;
        const bowY = by + Math.sin(pos.angle) * 28 + bob;
        const dist = Math.hypot(state.capstan.x - bowX, state.capstan.y - bowY);
        const slack = Math.max(0, b.ropeLength - dist);

        const midX = (state.capstan.x + bowX) * 0.5;
        const midY = (state.capstan.y + bowY) * 0.5 + Math.min(48, slack * 0.35);

        const linkCount = Math.max(8, Math.floor(dist / 14));
        const linkColor =
          b.ropeTension > 0.75
            ? "#e06d53"
            : b.ropeTension > 0.4
            ? "#e6a85c"
            : b.ropeTension > 0.15
            ? "#b8c0c4"
            : "#7e888c";

        ctx.strokeStyle = linkColor;
        ctx.lineWidth = 2.2;
        for (let k = 0; k < linkCount; k++) {
          const t = (k + 0.5) / linkCount;
          const omt = 1 - t;
          const lx = omt * omt * state.capstan.x + 2 * omt * t * midX + t * t * bowX;
          const ly = omt * omt * state.capstan.y + 2 * omt * t * midY + t * t * bowY;
          const tx = 2 * omt * (midX - state.capstan.x) + 2 * t * (bowX - midX);
          const ty = 2 * omt * (midY - state.capstan.y) + 2 * t * (bowY - midY);
          const ang = Math.atan2(ty, tx);

          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.ellipse(0, 0, 5.5, k % 2 === 0 ? 2.6 : 1.8, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      // Barge hull
      ctx.save();
      ctx.translate(bx, by + bob);
      ctx.rotate(pos.angle);

      // Water wake
      ctx.fillStyle = "rgba(215, 245, 250, 0.22)";
      ctx.beginPath();
      ctx.ellipse(-6, 0, 38, 17, 0, 0, Math.PI * 2);
      ctx.fill();

      // Wooden/stone hull
      ctx.fillStyle = b.color;
      ctx.strokeStyle = isActive ? "#f6f8ee" : "#3d2616";
      ctx.lineWidth = isActive ? 2.8 : 2;
      ctx.beginPath();
      ctx.moveTo(32, 0);
      ctx.lineTo(18, -13);
      ctx.lineTo(-28, -13);
      ctx.lineTo(-32, 0);
      ctx.lineTo(-28, 13);
      ctx.lineTo(18, 13);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Cargo crates
      ctx.fillStyle = "#b58952";
      ctx.fillRect(-18, -8, 14, 16);
      ctx.fillStyle = "#9c7240";
      ctx.fillRect(0, -7, 12, 14);

      ctx.restore();
    }
  }

  function render() {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    ctx.save();
    ctx.translate(viewOffsetX, viewOffsetY);
    ctx.scale(viewScale, viewScale);

    drawSkyAndHills();
    drawTerraces();
    drawWaterChannel();
    drawMirrorsAndSwitch();
    drawQuayAndCapstan();
    drawBargeAndRope();
    drawPlayerAndPrompts();

    ctx.restore();
  }

  function drawPlayerAndPrompts() {
    // Draw interaction point markers
    const near = state.player.engaged ? null : getNearestInteractionPoint();
    for (const pt of interactionPoints) {
      const isNear = near && near.id === pt.id;
      ctx.save();
      ctx.strokeStyle = isNear ? "#f6f8ee" : "rgba(216, 230, 195, 0.4)";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isNear ? 44 : 36, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (isNear) {
        drawWorldPrompt(pt.x, pt.y - 54, `[F] ${pt.actionText}`);
      }
    }

    if (state.player.engaged === "capstan") {
      drawWorldPrompt(state.capstan.x, state.capstan.y - 58, "W / S: Wind • F: Leave");
    }

    // Draw player character
    const px = state.player.x;
    const py = state.player.y;
    ctx.save();
    ctx.translate(px, py);

    // Shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
    ctx.beginPath();
    ctx.ellipse(0, 14, 11, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Body
    ctx.fillStyle = "#3f6a8a";
    ctx.fillRect(-7, -8, 14, 20);

    // Head
    ctx.fillStyle = "#e6c39c";
    ctx.beginPath();
    ctx.arc(0, -14, 7, 0, Math.PI * 2);
    ctx.fill();

    // Straw hat
    ctx.fillStyle = "#d9b96a";
    ctx.beginPath();
    ctx.moveTo(-13, -16);
    ctx.lineTo(0, -25);
    ctx.lineTo(13, -16);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  function drawWorldPrompt(x, y, text) {
    ctx.save();
    ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText(text).width + 18;
    ctx.fillStyle = "rgba(20, 28, 22, 0.85)";
    ctx.strokeStyle = "rgba(216, 230, 195, 0.5)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x - w * 0.5, y - 14, w, 24, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#f6f8ee";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y - 2);
    ctx.restore();
  }

  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
