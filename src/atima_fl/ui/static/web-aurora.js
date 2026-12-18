"use strict";

// Decorative animated backdrop: ten clients in a near-circle around the aggregator.
(function () {
  const canvas = document.getElementById("network");
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d", { alpha: true });
  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const TAU = Math.PI * 2;

  const COLORS = {
    iris:  { main: "#8c82ff", bright: "#ddd9ff", rgb: "140,130,255" },
    aqua:  { main: "#4fe0c8", bright: "#c9fff5", rgb: "79,224,200" },
    ember: { main: "#ff9a6c", bright: "#ffe1d1", rgb: "255,154,108" },
    red:   { main: "#ff5f6d", bright: "#ffd6d9", rgb: "255,95,109" }
  };
  const MAL_ORDER = [2, 7, 4, 9, 0, 5, 1, 6, 3, 8];
  const maliciousCount = 2;

  let W = 0, H = 0, DPR = 1, S = 1;
  const server = { x: 0, y: 0, pulse: 0, spin: 0 };
  const clients = [];
  const packets = [];
  const ripples = [];
  const motes = [];
  let hovered = null;
  let hoverTimer = 0;
  let round = 46;
  let arrivals = 0;
  let clock = 0;
  let last = performance.now();
  let hudClock = 0;

  const pointer = { x: -9999, y: -9999, active: false };
  const tip = document.getElementById("tip");
  const tipDot = document.getElementById("tip-dot");
  const tipText = document.getElementById("tip-text");
  const hudFlight = document.getElementById("hud-flight");
  const hudRound = document.getElementById("hud-round");
  const hudClients = document.getElementById("hud-clients");

  function makeGlow(rgb) {
    const c = document.createElement("canvas");
    c.width = c.height = 96;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(48, 48, 0, 48, 48, 48);
    grad.addColorStop(0, `rgba(${rgb},1)`);
    grad.addColorStop(0.22, `rgba(${rgb},.55)`);
    grad.addColorStop(0.55, `rgba(${rgb},.14)`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 96, 96);
    return c;
  }
  const glow = {
    iris: makeGlow(COLORS.iris.rgb),
    aqua: makeGlow(COLORS.aqua.rgb),
    ember: makeGlow(COLORS.ember.rgb),
    red: makeGlow(COLORS.red.rgb),
    white: makeGlow("255,255,255")
  };

  /* One regular circle of ten clients around the central aggregator, about 5% variance. */
  const RING = { rx: 168, ry: 168, count: 10, phase: -Math.PI / 2, speed: 0.022 };

  function buildClients() {
    clients.length = 0;
    packets.length = 0;
    ripples.length = 0;
    hovered = null;
    document.body.classList.remove("is-hovering-client");
    for (let i = 0; i < RING.count; i++) {
      const color = MAL_ORDER.slice(0, maliciousCount).includes(i) ? "red" : (i % 3 === 0 ? "iris" : "aqua");
      const spread = 1 + 0.05 * Math.sin(i * 1.9);
      clients.push({
        id: i,
        rx: RING.rx * spread, ry: RING.ry * spread, tilt: 0,
        angle: RING.phase + i * (TAU / RING.count),
        speed: RING.speed,
        color,
        phase: i * 0.7,
        nextEmit: 0.2 + i * 0.18,
        hoverMix: 0,
        flash: 0
      });
    }
    if (hudClients) hudClients.textContent = String(clients.length).padStart(2, "0");
  }

  function buildMotes() {
    motes.length = 0;
    const count = W < 700 ? 22 : 44;
    for (let i = 0; i < count; i++) {
      motes.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 0.6 + Math.random() * 1.4,
        vx: (Math.random() - 0.5) * 5,
        vy: -4 - Math.random() * 8,
        a: 0.1 + Math.random() * 0.3,
        tw: Math.random() * TAU
      });
    }
  }

  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    S = Math.max(0.5, Math.min(1.0, Math.min(W / 1500, H / 1000)));
    if (W < 960) {
      server.x = W * 0.5;
      server.y = W < 600 ? Math.min(380, H * 0.46) : Math.min(H * 0.5, 480);
      S = Math.max(0.4, Math.min(0.58, W / 800));
    } else {
      server.x = W * 0.705;
      server.y = Math.max(170, H * 0.235);
    }
    if (!clients.length) buildClients();
    buildMotes();
    if (reducedQuery.matches) draw();
  }

  function clientPosition(c) {
    const a = c.angle;
    const ex = Math.cos(a) * c.rx * S;
    const ey = Math.sin(a) * c.ry * S;
    const ct = Math.cos(c.tilt), st = Math.sin(c.tilt);
    const x = server.x + ex * ct - ey * st;
    const y = server.y + ex * st + ey * ct + Math.sin(clock * 0.8 + c.phase) * 2.2 * S;
    return { x, y, depth: Math.sin(a) };
  }

  function curve(c, pos) {
    const sx = pos.x, sy = pos.y, ex = server.x, ey = server.y;
    const dx = ex - sx, dy = ey - sy;
    const len = Math.hypot(dx, dy) || 1;
    const nx = dy / len, ny = -dx / len;
    const bend = len * 0.16 * (c.id % 2 ? 1 : -1);
    return { sx, sy, cx: (sx + ex) / 2 + nx * bend, cy: (sy + ey) / 2 + ny * bend, ex, ey };
  }
  function curvePoint(k, t) {
    const u = 1 - t;
    return {
      x: u * u * k.sx + 2 * u * t * k.cx + t * t * k.ex,
      y: u * u * k.sy + 2 * u * t * k.cy + t * t * k.ey
    };
  }

  function emit(c, count = 1, spread = 0.2, boost = 1) {
    for (let i = 0; i < count; i++) {
      packets.push({
        client: c,
        p: -i * spread,
        speed: (0.62 + Math.random() * 0.24) * boost,
        size: (0.8 + Math.random() * 0.5) * boost,
        color: c.color,
        wobble: Math.random() * TAU
      });
    }
  }

  function burstAll() {
    for (const c of clients) {
      emit(c, 2, 0.2, 1.2);
      c.flash = 1;
    }
    server.pulse = Math.min(1.4, server.pulse + 0.35);
  }

  function update(dt) {
    clock += dt;
    server.spin += dt * 0.22;
    server.pulse *= Math.exp(-dt * 3.1);

    for (const c of clients) {
      c.angle += c.speed * dt;
      c.flash *= Math.exp(-dt * 4.2);
      c.hoverMix += ((hovered === c ? 1 : 0) - c.hoverMix) * Math.min(1, dt * 10);
    }

    let nextHover = null;
    if (pointer.active && pointer.y - window.scrollY < window.innerHeight) {
      let best = 48 * S + 16;
      for (const c of clients) {
        const pos = clientPosition(c);
        const d = Math.hypot(pos.x - pointer.x, pos.y - pointer.y);
        if (d < best) { best = d; nextHover = c; }
      }
    }
    if (nextHover !== hovered) {
      hovered = nextHover;
      hoverTimer = 0;
      document.body.classList.toggle("is-hovering-client", Boolean(hovered));
      if (hovered) {
        emit(hovered, 2, 0.16, 1.25);
        hovered.flash = 1;
      }
    }
    if (hovered) {
      hoverTimer -= dt;
      if (hoverTimer <= 0) {
        hoverTimer = 0.32;
        emit(hovered, 1, 0, 1.1);
      }
    }

    for (const c of clients) {
      if (clock > c.nextEmit) {
        emit(c, 1, 0, 0.98 + Math.random() * 0.2);
        c.nextEmit = clock + 1.1 + Math.random() * 2.4;
        c.flash = Math.max(c.flash, 0.55);
      }
    }

    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i];
      p.p += p.speed * dt;
      if (p.p >= 1) {
        const pos = clientPosition(p.client);
        const k = curve(p.client, pos);
        const end = curvePoint(k, 1);
        ripples.push({ x: end.x, y: end.y, r: 42 * S, max: (150 + Math.random() * 55) * S, life: 1, color: p.color });
        arrivals++;
        server.pulse = Math.min(1.5, server.pulse + 0.16);
        if (arrivals % 9 === 0) round++;
        packets.splice(i, 1);
      }
    }

    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      r.r += (170 * S) * dt;
      r.life -= dt * 1.55;
      if (r.life <= 0) ripples.splice(i, 1);
    }

    for (const m of motes) {
      m.x += m.vx * dt - (pointer.active ? (pointer.x - W / 2) * 0.0002 : 0);
      m.y += m.vy * dt;
      m.tw += dt * 1.5;
      if (m.y < -10) { m.y = H + 10; m.x = Math.random() * W; }
      if (m.x < -10) m.x = W + 10;
      if (m.x > W + 10) m.x = -10;
    }
  }

  function hexPath(x, y, r, rot = 0) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = rot + i * TAU / 6 - Math.PI / 6;
      const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const halo = 380 * S;
    ctx.globalAlpha = 0.13 + server.pulse * 0.05;
    ctx.drawImage(glow.iris, server.x - halo, server.y - halo, halo * 2, halo * 2);
    ctx.globalAlpha = 0.09;
    ctx.drawImage(glow.aqua, server.x - halo * 0.8, server.y - halo * 0.8, halo * 1.6, halo * 1.6);
    ctx.restore();

    const positions = new Map();
    for (const c of clients) positions.set(c, clientPosition(c));

    ctx.save();
    ctx.beginPath();
    ctx.arc(server.x, server.y, RING.rx * S, 0, TAU);
    ctx.strokeStyle = "rgba(164,174,255,.16)";
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 7]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    /* Dashed links from every client to the aggregator. */
    ctx.save();
    for (const c of clients) {
      const pos = positions.get(c);
      const k = curve(c, pos);
      const mix = c.hoverMix;
      const bad = c.color === "red";
      ctx.beginPath();
      ctx.moveTo(k.sx, k.sy);
      ctx.quadraticCurveTo(k.cx, k.cy, k.ex, k.ey);
      ctx.strokeStyle = `rgba(${COLORS[c.color].rgb},${(bad ? 0.34 : 0.22) + mix * 0.42})`;
      ctx.lineWidth = (bad ? 1.2 : 1) + mix * 1.1;
      ctx.setLineDash([3, 5]);
      ctx.lineDashOffset = -clock * 14;
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();

    ctx.save();
    for (const m of motes) {
      const a = m.a * (0.55 + 0.45 * Math.sin(m.tw));
      ctx.fillStyle = `rgba(172,184,255,${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    const ordered = [...clients].sort((a, b) => positions.get(a).depth - positions.get(b).depth);
    for (const c of ordered) {
      const pos = positions.get(c);
      const col = COLORS[c.color];
      const near = 0.72 + 0.28 * (pos.depth + 1) / 2;
      const hover = c.hoverMix;
      const radius = (8.2 + hover * 3.2 + c.flash * 1.2) * S;
      const alpha = Math.min(1, near + 0.12);

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const gs = (40 + hover * 32) * S;
      ctx.globalAlpha = (0.22 + hover * 0.38 + c.flash * 0.16) * alpha;
      ctx.drawImage(glow[c.color], pos.x - gs, pos.y - gs, gs * 2, gs * 2);
      ctx.restore();

      if (c.flash > 0.02) {
        ctx.save();
        ctx.strokeStyle = `rgba(${col.rgb},${(c.flash * 0.5).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, radius + (1 - c.flash) * 20 * S, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      if (hover > 0.02) {
        ctx.save();
        ctx.strokeStyle = `rgba(${col.rgb},${(hover * 0.85).toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 5]);
        ctx.lineDashOffset = -clock * 22;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, radius + 11 * S, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      ctx.save();
      ctx.globalAlpha = alpha;
      hexPath(pos.x, pos.y, radius, 0);
      ctx.fillStyle = "rgba(9,12,27,.88)";
      ctx.fill();
      ctx.strokeStyle = col.main;
      ctx.lineWidth = 1.5 + hover * 0.8;
      ctx.stroke();
      hexPath(pos.x, pos.y, radius * 0.46, 0);
      ctx.fillStyle = col.bright;
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const p of packets) {
      if (p.p < 0 || p.p > 1) continue;
      const pos = positions.get(p.client);
      const k = curve(p.client, pos);
      const col = COLORS[p.color];
      const trail = [0.10, 0.075, 0.05, 0.025];
      const tailAlpha = [0.05, 0.10, 0.18, 0.34];
      for (let i = 0; i < trail.length; i++) {
        const t = p.p - trail[i];
        if (t < 0) continue;
        const pt = curvePoint(k, t);
        const r = (2.2 + i * 0.9) * S * p.size;
        ctx.globalAlpha = tailAlpha[i];
        ctx.drawImage(glow[p.color], pt.x - r * 2.6, pt.y - r * 2.6, r * 5.2, r * 5.2);
      }
      const head = curvePoint(k, p.p);
      const hs = 24 * S * p.size;
      ctx.globalAlpha = 0.5;
      ctx.drawImage(glow[p.color], head.x - hs, head.y - hs, hs * 2, hs * 2);
      ctx.globalAlpha = 0.95;
      ctx.save();
      ctx.translate(head.x, head.y);
      ctx.rotate(Math.PI / 4 + p.wobble * 0.15);
      const side = (2.4 + p.size * 1.3) * S;
      ctx.fillStyle = col.bright;
      ctx.fillRect(-side, -side, side * 2, side * 2);
      ctx.strokeStyle = col.main;
      ctx.lineWidth = 1.2 * S;
      ctx.strokeRect(-side, -side, side * 2, side * 2);
      ctx.restore();
    }
    ctx.restore();

    ctx.save();
    for (const r of ripples) {
      ctx.strokeStyle = `rgba(${COLORS[r.color].rgb},${(r.life * 0.34).toFixed(3)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();

    /* Aggregator. */
    const pulse = server.pulse;
    const coreR = (35 + pulse * 4) * S;
    ctx.save();
    ctx.translate(server.x, server.y);

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const cs = 176 * S;
    ctx.globalAlpha = 0.28 + pulse * 0.1;
    ctx.drawImage(glow.iris, -cs, -cs, cs * 2, cs * 2);
    ctx.globalAlpha = 0.18 + pulse * 0.12;
    ctx.drawImage(glow.aqua, -cs * 0.7, -cs * 0.7, cs * 1.4, cs * 1.4);
    ctx.restore();

    ctx.save();
    ctx.rotate(server.spin * 0.4);
    ctx.strokeStyle = "rgba(79,224,200,.46)";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 12]);
    ctx.beginPath();
    ctx.arc(0, 0, 74 * S, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(79,224,200,.9)";
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 74 * S, Math.sin(a) * 74 * S, 2.2 * S, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    ctx.save();
    ctx.rotate(-server.spin);
    ctx.strokeStyle = "rgba(140,130,255,.52)";
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, 55 * S, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    const grad = ctx.createLinearGradient(-coreR, -coreR, coreR, coreR);
    grad.addColorStop(0, "#8b80ff");
    grad.addColorStop(0.55, "#5848dd");
    grad.addColorStop(1, "#2c2b7f");
    hexPath(0, 0, coreR, 0);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = "rgba(226,222,255,.9)";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    hexPath(0, 0, coreR * 0.74, 0);
    ctx.strokeStyle = "rgba(226,222,255,.32)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.strokeStyle = "rgba(244,246,255,.92)";
    ctx.lineWidth = 1.5 * S;
    ctx.lineJoin = "round";
    for (let i = 0; i < 3; i++) {
      const yy = (-8 + i * 7.5) * S;
      const ww = (12 - Math.abs(i - 1) * 1.4) * S;
      ctx.beginPath();
      ctx.moveTo(-ww, yy);
      ctx.lineTo(0, yy + 5 * S);
      ctx.lineTo(ww, yy);
      ctx.stroke();
    }

    ctx.font = `700 ${Math.round(9 * Math.max(0.9, S))}px ui-monospace, Consolas, monospace`;
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(185,194,235,.78)";
    ctx.fillText("AGGREGATOR 0", 0, 74 * S + 22);
    ctx.fillStyle = "rgba(79,224,200,.82)";
    ctx.fillText("ROUND " + String(round).padStart(3, "0"), 0, 74 * S + 36);

    ctx.restore();
  }

  function updateHud(force = false) {
    if (!force && hudClock < 0.12) return;
    hudClock = 0;
    if (hudFlight) hudFlight.textContent = String(packets.filter(p => p.p >= 0).length).padStart(2, "0");
    if (hudRound) hudRound.textContent = String(round).padStart(3, "0");
  }

  function updateTip() {
    if (!hovered || !tip || !tipDot || !tipText) {
      if (tip) tip.classList.remove("show");
      return;
    }
    const pos = clientPosition(hovered);
    tip.classList.add("show");
    tipDot.className = hovered.color;
    tipText.textContent = "Client " + String(hovered.id + 1).padStart(2, "0") + " → Aggregator";
    const x = Math.min(W - tip.offsetWidth - 12, Math.max(12, pos.x - window.scrollX + 16 * S));
    const y = Math.max(12, pos.y - window.scrollY - 40 * S);
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    draw();
    hudClock += dt;
    updateHud();
    updateTip();
    if (!reducedQuery.matches) requestAnimationFrame(frame);
  }

  function start() {
    if (reducedQuery.matches) {
      update(0);
      draw();
      updateHud(true);
    } else {
      last = performance.now();
      requestAnimationFrame(frame);
    }
  }

  function onPointerMove(event) {
    pointer.x = event.clientX + window.scrollX;
    pointer.y = event.clientY + window.scrollY;
    pointer.active = true;
    if (reducedQuery.matches) {
      update(0);
      draw();
      updateTip();
    }
  }
  function onPointerLeave() {
    pointer.active = false;
    if (reducedQuery.matches) {
      hovered = null;
      updateTip();
    }
  }
  function onPointerDown(event) {
    if (event.target && event.target.closest && event.target.closest("button,a,input,select,textarea,summary")) return;
    const x = event.clientX + window.scrollX, y = event.clientY + window.scrollY;
    let target = null, best = 56 * S + 18;
    for (const c of clients) {
      const pos = clientPosition(c);
      const d = Math.hypot(pos.x - x, pos.y - y);
      if (d < best) { best = d; target = c; }
    }
    if (target) {
      emit(target, 5, 0.12, 1.35);
      target.flash = 1;
      server.pulse = Math.min(1.5, server.pulse + 0.18);
      if (reducedQuery.matches) { draw(); updateHud(true); }
    }
  }

  window.addEventListener("resize", resize, { passive: true });
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerleave", onPointerLeave, { passive: true });
  window.addEventListener("pointerdown", onPointerDown, { passive: true });
  const openButton = document.querySelector(".fl-open");
  if (openButton) {
    openButton.addEventListener("click", () => {
      burstAll();
      if (reducedQuery.matches) { update(0); draw(); updateHud(true); }
    });
  }
  reducedQuery.addEventListener("change", () => {
    if (reducedQuery.matches) { update(0); draw(); }
    else { last = performance.now(); requestAnimationFrame(frame); }
  });

  resize();
  buildClients();
  start();
})();
