(() => {
  let names = ["青锋", "赤焰"];
  const keys = { left: false, right: false, attack: false, defend: false, jump: false };
  const held = { left: false, right: false, attack: false, defend: false, jump: false };
  const swipe = { id: null, originX: 0, dir: 0 };

  const els = {
    lobby: document.getElementById("lobby"),
    waiting: document.getElementById("waiting"),
    arena: document.getElementById("arena-screen"),
    lobbyStatus: document.getElementById("lobby-status"),
    waitStatus: document.getElementById("wait-status"),
    roomInput: document.getElementById("room-input"),
    roomCode: document.getElementById("room-code"),
    roomChip: document.getElementById("room-chip"),
    result: document.getElementById("result"),
    notice: document.getElementById("notice"),
    banner: document.getElementById("banner"),
    canvas: document.getElementById("stage"),
    phase: document.getElementById("phase-label"),
  };

  const ctx = els.canvas.getContext("2d");
  let ws = null;
  let slot = 0;
  let room = "";
  let state = null;
  let prevState = null;
  let lastStateAt = 0;
  let seenEvents = new Set();
  let floats = [];
  let sparks = [];
  let shards = [];
  let shake = 0;
  let screen = "lobby";
  let rematchSent = false;
  const view = { dpr: 1, scale: 1, ox: 0, oy: 0, cssW: 1, cssH: 1 };

  function wsUrl() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}/ws`;
  }

  function setStatus(text) {
    els.lobbyStatus.textContent = text || "";
    els.waitStatus.textContent = text || "";
  }

  function show(name) {
    screen = name;
    els.lobby.hidden = name !== "lobby";
    els.waiting.hidden = name !== "waiting";
    els.arena.hidden = name !== "arena";
    document.body.classList.toggle("playing", name === "arena");
    if (name !== "arena") els.result.hidden = true;
    updateRotateHint();
  }

  function updateRotateHint() {
    const hint = document.getElementById("rotate-hint");
    const portrait = window.innerHeight > window.innerWidth && window.innerWidth <= 900;
    hint.hidden = !(screen === "arena" && portrait);
  }

  function currentInput() {
    return {
      type: "input",
      left: keys.left || held.left,
      right: keys.right || held.right,
      attack: keys.attack || held.attack,
      defend: keys.defend || held.defend,
      jump: keys.jump || held.jump,
    };
  }

  function send(payload) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
  }

  function sendInput() {
    if (screen === "arena") send(currentInput());
  }

  function connect() {
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    ws = new WebSocket(wsUrl());
    ws.addEventListener("open", () => setStatus("已连接到服务器"));
    ws.addEventListener("close", () => {
      if (screen === "arena" || screen === "waiting") {
        showNotice("连接已断开", "与服务器的连接中断了，请返回大厅重试。");
      } else {
        setStatus("连接断开，正在重试…");
        setTimeout(connect, 800);
      }
    });
    ws.addEventListener("message", (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      onMessage(msg);
    });
  }

  function onMessage(msg) {
    if (msg.type === "hello") return;
    if (msg.type === "error") {
      setStatus(msg.message || "出错了");
      return;
    }
    if (msg.type === "created") {
      room = msg.code;
      slot = msg.slot;
      els.roomCode.textContent = room;
      els.roomChip.textContent = room;
      history.replaceState(null, "", `?room=${room}`);
      show("waiting");
      setStatus("把房间码发给对手即可开始");
      return;
    }
    if (msg.type === "joined") {
      room = msg.code;
      slot = msg.slot;
      els.roomChip.textContent = room;
      setStatus("已加入房间，等待开局");
      return;
    }
    if (msg.type === "start") {
      room = msg.code || room;
      names = Array.isArray(msg.names) && msg.names.length === 2 ? msg.names : ["青锋", "赤焰"];
      els.roomChip.textContent = msg.mode === "ai" ? "人机" : room;
      if (msg.mode === "ai") history.replaceState(null, "", location.pathname);
      seenEvents = new Set();
      floats = [];
      sparks = [];
      shards = [];
      rematchSent = false;
      document.getElementById("btn-rematch").disabled = false;
      applyState(msg.state);
      show("arena");
      els.result.hidden = true;
      els.notice.hidden = true;
      resizeCanvas();
      return;
    }
    if (msg.type === "state") {
      applyState(msg.state);
      return;
    }
    if (msg.type === "opponent_left") {
      showNotice("对手已离开", msg.message || "对手断开了连接，房间已关闭。");
      return;
    }
    if (msg.type === "left") resetToLobby();
  }

  function applyState(next) {
    prevState = state;
    state = next;
    lastStateAt = performance.now();
    consumeEvents(next.events || []);
    updateHud(next);
    if (next.phase === "ended") showResult(next);
    else els.result.hidden = true;
  }

  function burst(x, y, color, n) {
    for (let i = 0; i < n; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const s = 40 + Math.random() * 90;
      sparks.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - 20,
        life: 0.28 + Math.random() * 0.18,
        color,
      });
    }
  }

  function consumeEvents(events) {
    for (const ev of events) {
      if (seenEvents.has(ev.id)) continue;
      seenEvents.add(ev.id);
      if (ev.type === "hit") {
        floats.push({ text: `-${ev.damage}`, x: ev.x, color: "#ffb4a8", life: 0.8 });
        burst(ev.x, 280, "#ffb4a8", 10);
        shake = 6;
      } else if (ev.type === "block") {
        floats.push({ text: "格挡", x: ev.x, color: "#f0d78c", life: 0.7 });
        burst(ev.x, 286, "#f0d78c", 8);
      } else if (ev.type === "guardBreak") {
        floats.push({ text: "防御崩溃", x: ev.x, color: "#ef7b6a", life: 1 });
        burst(ev.x, 280, "#d5dee6", 12);
        for (let i = 0; i < 7; i += 1) {
          shards.push({
            x: ev.x,
            y: 286,
            vx: (Math.random() - 0.5) * 160,
            vy: -40 - Math.random() * 80,
            rot: Math.random() * 6,
            life: 0.55,
          });
        }
        shake = 8;
      }
    }
  }

  function fighterName(i) {
    return names[i] || `玩家${i + 1}`;
  }

  function setBar(fill, text, value, max) {
    const pct = Math.max(0, Math.min(1, value / max));
    fill.style.transform = `scaleX(${pct})`;
    if (text) text.textContent = `${Math.round(value)}/${max}`;
  }

  function guardBarClass(f) {
    if (f.guardBroken) return f.recovering ? "recovering" : "broken";
    if (f.guard <= 34) return "low";
    return "";
  }

  function updateHud(s) {
    const maxHp = (s.config && s.config.maxHp) || 100;
    const maxGuard = (s.config && s.config.guardMax) || 100;
    const left = s.fighters[0];
    const right = s.fighters[1];
    document.getElementById("left-name").textContent = fighterName(0);
    document.getElementById("right-name").textContent = fighterName(1);
    document.getElementById("left-you").hidden = slot !== 0;
    document.getElementById("right-you").hidden = slot !== 1;
    document.querySelector(".hud-side.left").classList.toggle("is-self", slot === 0);
    document.querySelector(".hud-side.right").classList.toggle("is-self", slot === 1);
    setBar(document.getElementById("left-hp-fill"), document.getElementById("left-hp-text"), left.hp, maxHp);
    setBar(document.getElementById("right-hp-fill"), document.getElementById("right-hp-text"), right.hp, maxHp);
    setBar(document.getElementById("left-guard-fill"), document.getElementById("left-guard-text"), left.guard, maxGuard);
    setBar(document.getElementById("right-guard-fill"), document.getElementById("right-guard-text"), right.guard, maxGuard);

    const leftBar = document.querySelector(".hud-side.left .bar.guard");
    const rightBar = document.querySelector(".hud-side.right .bar.guard");
    leftBar.classList.remove("low", "broken", "recovering");
    rightBar.classList.remove("low", "broken", "recovering");
    const lc = guardBarClass(left);
    const rc = guardBarClass(right);
    if (lc) leftBar.classList.add(lc);
    if (rc) rightBar.classList.add(rc);

    if (s.phase === "countdown") {
      els.phase.textContent = "准备";
      els.banner.hidden = false;
      els.banner.textContent = String(Math.max(1, Math.ceil(s.countdown)));
    } else if (s.phase === "fight") {
      els.phase.textContent = "对战中";
      els.banner.hidden = true;
    } else {
      els.phase.textContent = "结束";
      els.banner.hidden = true;
    }
  }

  function showResult(s) {
    els.result.hidden = false;
    const title = document.getElementById("result-title");
    const detail = document.getElementById("result-detail");
    const rematch = document.getElementById("rematch-status");
    if (s.endReason === "draw") {
      title.textContent = "平局";
      detail.textContent = "双方同时倒下。";
    } else if (s.winner === slot) {
      title.textContent = "胜利";
      detail.textContent = "对手生命归零。";
    } else {
      title.textContent = "失败";
      detail.textContent = "你的生命归零。";
    }
    const mine = s.rematch[slot];
    const theirs = s.rematch[slot === 0 ? 1 : 0];
    if (mine && !theirs) rematch.textContent = "已准备再战，等待对手确认";
    else if (!mine && theirs) rematch.textContent = "对手想再来一局";
    else rematch.textContent = "";
    document.getElementById("btn-rematch").disabled = Boolean(mine);
  }

  function showNotice(title, detail) {
    document.getElementById("notice-title").textContent = title;
    document.getElementById("notice-detail").textContent = detail;
    els.notice.hidden = false;
    els.result.hidden = true;
  }

  function resetToLobby() {
    room = "";
    names = ["青锋", "赤焰"];
    state = null;
    prevState = null;
    endSwipe();
    els.notice.hidden = true;
    els.result.hidden = true;
    history.replaceState(null, "", location.pathname);
    show("lobby");
    setStatus("");
    if (!ws || ws.readyState > 1) connect();
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function shieldWear(f) {
    if (f.guardBroken || f.guard <= 0) return 3;
    if (f.guard <= 34) return 2;
    if (f.guard <= 66) return 1;
    return 0;
  }

  function drawSword(phase, palette) {
    let angle = -0.7;
    if (phase === "startup") angle = -1.55;
    else if (phase === "active") angle = 0.02;
    else if (phase === "recover") angle = -0.28;
    ctx.save();
    ctx.translate(16, -60);
    ctx.rotate(angle);
    ctx.fillStyle = "#6b4a2a";
    roundRect(-4, -5, 14, 10, 2);
    ctx.fill();
    ctx.fillStyle = palette.blade;
    ctx.beginPath();
    ctx.moveTo(9, -3.6);
    ctx.lineTo(62, -1.6);
    ctx.lineTo(70, 0);
    ctx.lineTo(62, 1.6);
    ctx.lineTo(9, 3.6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(50, 0);
    ctx.stroke();
    ctx.restore();

    if (phase === "active" || phase === "startup") {
      ctx.strokeStyle = phase === "active" ? "rgba(255, 236, 190, 0.85)" : "rgba(255, 236, 190, 0.28)";
      ctx.lineWidth = phase === "active" ? 4 : 2;
      ctx.beginPath();
      ctx.arc(18, -62, 58, -1.15, 0.45);
      ctx.stroke();
    }
  }

  function drawShield(f, palette) {
    const raised = f.guarding || f.blockFlash;
    const wear = shieldWear(f);
    ctx.save();
    if (raised) ctx.translate(30, -62);
    else ctx.translate(-22, -50);
    ctx.rotate(raised ? 0.02 : 0.55);
    if (!raised) ctx.scale(0.82, 0.82);

    ctx.fillStyle = f.blockFlash ? "#f6e2a8" : palette.shield;
    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.quadraticCurveTo(16, -18, 16, 0);
    ctx.quadraticCurveTo(16, 18, 0, 24);
    ctx.quadraticCurveTo(-16, 18, -16, 0);
    ctx.quadraticCurveTo(-16, -18, 0, -22);
    ctx.fill();
    ctx.strokeStyle = palette.rim;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = palette.boss;
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(40, 28, 16, 0.85)";
    ctx.lineWidth = 2;
    if (wear >= 1) {
      ctx.beginPath();
      ctx.moveTo(-6, -10);
      ctx.lineTo(2, -2);
      ctx.lineTo(-2, 8);
      ctx.stroke();
    }
    if (wear >= 2) {
      ctx.beginPath();
      ctx.moveTo(8, -8);
      ctx.lineTo(3, 2);
      ctx.lineTo(9, 12);
      ctx.stroke();
    }
    if (wear >= 3) {
      ctx.beginPath();
      ctx.moveTo(-10, 4);
      ctx.lineTo(0, 0);
      ctx.lineTo(6, 10);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawFighter(f, palette, t, from) {
    const x = from ? lerp(from.x, f.x, t) : f.x;
    const lift = from ? lerp(from.y || 0, f.y || 0, t) : f.y || 0;
    const ground = 360;
    const airborne = lift > 2;
    const moving = Math.abs(f.vx) > 12 && !airborne;
    const walk = moving ? Math.sin(performance.now() / 90) : 0;
    const bob = airborne ? 0 : moving ? Math.abs(walk) * 2.2 : Math.sin(performance.now() / 420) * 0.8;
    const hitNudge = f.hitFlash ? -6 : 0;

    ctx.save();
    ctx.translate(x + hitNudge * f.facing, ground);
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath();
    ctx.ellipse(0, 2, Math.max(12, 26 - lift * 0.08), 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(x + hitNudge * f.facing, ground - bob - lift);
    ctx.scale(f.facing, 1);

    if (f.hitFlash) {
      ctx.fillStyle = "rgba(255,255,255,0.2)";
      ctx.beginPath();
      ctx.ellipse(0, -62, 40, 68, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = palette.dark;
    roundRect(-16, -28 + walk * 2, 11, 28, 4);
    ctx.fill();
    roundRect(5, -28 - walk * 2, 11, 28, 4);
    ctx.fill();

    ctx.fillStyle = palette.body;
    ctx.beginPath();
    ctx.moveTo(-16, -78);
    ctx.lineTo(16, -78);
    ctx.lineTo(18, -30);
    ctx.lineTo(-18, -30);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = palette.plate;
    roundRect(-12, -72, 24, 22, 6);
    ctx.fill();

    ctx.fillStyle = palette.body;
    ctx.beginPath();
    ctx.arc(0, -96, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette.dark;
    ctx.beginPath();
    ctx.arc(0, -102, 15, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = "#1a140e";
    ctx.beginPath();
    ctx.arc(5, -96, 2.1, 0, Math.PI * 2);
    ctx.fill();

    if (!f.guarding) drawShield(f, palette);
    drawSword(f.attackPhase, palette);
    if (f.guarding || f.blockFlash) drawShield(f, palette);

    if (f.stun > 0) {
      ctx.fillStyle = "#f0d78c";
      ctx.font = "15px sans-serif";
      ctx.fillText("晕", -8, -122);
    }
    ctx.restore();
  }

  function drawArena(now) {
    const sky = ctx.createLinearGradient(0, 0, 0, 460);
    sky.addColorStop(0, "#1a2838");
    sky.addColorStop(0.55, "#15202c");
    sky.addColorStop(1, "#0e151d");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 1000, 460);

    ctx.fillStyle = "rgba(255, 214, 150, 0.08)";
    ctx.beginPath();
    ctx.arc(500, 78, 46, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#1c2a38";
    ctx.beginPath();
    ctx.moveTo(0, 250);
    ctx.lineTo(140, 170);
    ctx.lineTo(280, 230);
    ctx.lineTo(430, 150);
    ctx.lineTo(620, 220);
    ctx.lineTo(790, 160);
    ctx.lineTo(1000, 240);
    ctx.lineTo(1000, 360);
    ctx.lineTo(0, 360);
    ctx.fill();

    ctx.fillStyle = "#243444";
    for (let i = 0; i < 7; i += 1) {
      const x = 70 + i * 140;
      ctx.fillRect(x, 118, 22, 242);
      ctx.fillStyle = "rgba(224, 194, 122, 0.18)";
      ctx.fillRect(x + 6, 132, 10, 16);
      ctx.fillStyle = "#243444";
    }

    const floor = ctx.createLinearGradient(0, 340, 0, 460);
    floor.addColorStop(0, "#2b3b4c");
    floor.addColorStop(1, "#17202a");
    ctx.fillStyle = floor;
    ctx.fillRect(0, 348, 1000, 112);

    ctx.strokeStyle = "rgba(224, 194, 122, 0.18)";
    ctx.lineWidth = 1;
    for (let i = 0; i < 9; i += 1) {
      const y = 360 + i * 10;
      ctx.beginPath();
      ctx.moveTo(40, y);
      ctx.lineTo(960, y);
      ctx.stroke();
    }

    ctx.fillStyle = "#e0c27a";
    ctx.fillRect(36, 356, 928, 4);

    const mist = 0.04 + Math.sin(now / 1400) * 0.015;
    ctx.fillStyle = `rgba(180, 200, 220, ${mist})`;
    ctx.fillRect(0, 300, 1000, 60);
  }

  function draw() {
    const now = performance.now();
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = "#15202c";
    ctx.fillRect(0, 0, view.cssW, view.cssH);
    ctx.setTransform(
      view.dpr * view.scale,
      0,
      0,
      view.dpr * view.scale,
      view.dpr * view.ox,
      view.dpr * view.oy
    );
    ctx.save();
    if (shake > 0) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
      shake *= 0.86;
      if (shake < 0.3) shake = 0;
    }

    drawArena(now);

    if (state) {
      const t = Math.min(1, (now - lastStateAt) / 40);
      const palettes = [
        { body: "#3ec6c0", dark: "#1d6f6c", plate: "#7ee0db", blade: "#e7fffc", shield: "#d7b56d", rim: "#f3e2b0", boss: "#8a6a32" },
        { body: "#e36b5a", dark: "#8a332b", plate: "#f0a095", blade: "#ffe4df", shield: "#d7b56d", rim: "#f3e2b0", boss: "#8a6a32" },
      ];
      const order = [0, 1].sort((i, j) => (state.fighters[i].y || 0) - (state.fighters[j].y || 0));
      for (const i of order) {
        drawFighter(state.fighters[i], palettes[i], t, prevState && prevState.fighters[i]);
      }
    }

    floats = floats.filter((f) => f.life > 0);
    for (const f of floats) {
      f.life -= 0.016;
      ctx.globalAlpha = Math.max(0, f.life / 0.8);
      ctx.fillStyle = f.color;
      ctx.font = "bold 22px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(f.text, f.x, 210 - (0.8 - f.life) * 30);
      ctx.globalAlpha = 1;
      ctx.textAlign = "left";
    }

    sparks = sparks.filter((p) => p.life > 0);
    for (const p of sparks) {
      p.life -= 0.016;
      p.x += p.vx * 0.016;
      p.y += p.vy * 0.016;
      p.vy += 180 * 0.016;
      ctx.globalAlpha = Math.max(0, p.life / 0.3);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, 3, 3);
      ctx.globalAlpha = 1;
    }

    shards = shards.filter((p) => p.life > 0);
    for (const p of shards) {
      p.life -= 0.016;
      p.x += p.vx * 0.016;
      p.y += p.vy * 0.016;
      p.vy += 220 * 0.016;
      p.rot += 0.2;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = Math.max(0, p.life / 0.55);
      ctx.fillStyle = "#d7b56d";
      ctx.fillRect(-5, -3, 10, 6);
      ctx.restore();
    }

    ctx.restore();
    requestAnimationFrame(draw);
  }

  function resizeCanvas() {
    const wrap = els.canvas.parentElement;
    const rect = wrap.getBoundingClientRect();
    const cssW = Math.max(1, rect.width);
    const cssH = Math.max(1, rect.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    els.canvas.width = Math.round(cssW * dpr);
    els.canvas.height = Math.round(cssH * dpr);

    const viewW = 1000;
    const viewH = 460;
    const groundY = 360;
    const jumpHeadY = 118;
    const scale = cssW / viewW;
    const controls = document.getElementById("controls").getBoundingClientRect();
    const overlap = Math.max(0, rect.bottom - controls.top);
    const landscapeShort = window.innerWidth > window.innerHeight && window.innerHeight <= 500;
    const feetLimit = cssH - overlap - (landscapeShort ? 18 : 6);
    let oy = feetLimit - groundY * scale;
    const headY = oy + jumpHeadY * scale;
    if (headY < 4) {
      const shift = 4 - headY;
      if (oy + shift + groundY * scale <= feetLimit + 1) oy += shift;
    }
    if (oy + viewH * scale < cssH && overlap === 0) {
      oy = cssH - viewH * scale;
    }

    view.dpr = dpr;
    view.scale = scale;
    view.ox = 0;
    view.oy = oy;
    view.cssW = cssW;
    view.cssH = cssH;
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * view.ox, dpr * view.oy);
  }

  const pointers = {
    left: new Set(),
    right: new Set(),
    attack: new Set(),
    defend: new Set(),
    jump: new Set(),
  };

  function setSwipe(dir, knob) {
    swipe.dir = dir;
    held.left = dir < 0;
    held.right = dir > 0;
    const zone = document.getElementById("swipe-float");
    const label = document.getElementById("swipe-label");
    zone.hidden = swipe.id === null;
    zone.classList.toggle("dir-left", dir < 0);
    zone.classList.toggle("dir-right", dir > 0);
    zone.style.setProperty("--knob", `${knob}px`);
    label.textContent = dir < 0 ? "向左" : dir > 0 ? "向右" : "左右滑动";
    sendInput();
  }

  function endSwipe(pointerId) {
    if (swipe.id === null || (pointerId !== undefined && pointerId !== swipe.id)) return;
    swipe.id = null;
    setSwipe(0, 0);
  }

  function actionControlFromEvent(e) {
    const node = e.target;
    return node && node.closest ? node.closest("[data-hold], .acts, .pad, button, input, a") : null;
  }

  function bindFullScreenSwipe() {
    const surface = document.getElementById("arena-screen");
    surface.addEventListener("pointerdown", (e) => {
      if (screen !== "arena") return;
      if (e.pointerType === "mouse") return;
      if (actionControlFromEvent(e)) return;
      if (swipe.id !== null) return;
      if (!els.result.hidden || !els.notice.hidden) return;
      e.preventDefault();
      document.body.classList.add("touch-ui");
      swipe.id = e.pointerId;
      swipe.originX = e.clientX;
      const zone = document.getElementById("swipe-float");
      const stage = els.canvas.getBoundingClientRect();
      const hud = document.querySelector(".hud").getBoundingClientRect();
      const acts = document.querySelector(".acts").getBoundingClientRect();
      const half = zone.offsetWidth ? zone.offsetWidth / 2 : 74;
      const minLeft = Math.max(stage.left + half, 8 + half);
      const maxLeft = Math.min(stage.right - half, acts.left - half - 6, window.innerWidth - half - 8);
      const minTop = hud.bottom + 28;
      const maxTop = Math.min(stage.bottom - 20, acts.top - 8, window.innerHeight - 28);
      const left = Math.max(minLeft, Math.min(maxLeft, e.clientX));
      const top = Math.max(minTop, Math.min(Math.max(minTop, maxTop), e.clientY));
      zone.style.left = `${left}px`;
      zone.style.top = `${top}px`;
      try {
        surface.setPointerCapture(e.pointerId);
      } catch {
        /* older browsers */
      }
      setSwipe(0, 0);
    });
    surface.addEventListener("pointermove", (e) => {
      if (e.pointerId !== swipe.id) return;
      const dx = e.clientX - swipe.originX;
      const limit = 46;
      const knob = Math.max(-limit, Math.min(limit, dx));
      const dir = dx <= -16 ? -1 : dx >= 16 ? 1 : 0;
      setSwipe(dir, knob);
    });
    const stop = (e) => {
      if (e.pointerId !== swipe.id) return;
      endSwipe(e.pointerId);
    };
    surface.addEventListener("pointerup", stop);
    surface.addEventListener("pointercancel", stop);
    surface.addEventListener("lostpointercapture", stop);
  }

  bindFullScreenSwipe();
  window.addEventListener(
    "touchstart",
    () => {
      document.body.classList.add("touch-ui");
    },
    { passive: true }
  );

  function syncHeld() {
    for (const action of Object.keys(held)) {
      held[action] = pointers[action].size > 0;
      const btn = document.querySelector(`[data-hold="${action}"]`);
      if (btn) btn.classList.toggle("active", held[action]);
    }
    held.left = held.left || swipe.dir < 0;
    held.right = held.right || swipe.dir > 0;
    sendInput();
  }

  function releasePointer(pointerId) {
    let changed = false;
    for (const action of Object.keys(pointers)) {
      if (pointers[action].delete(pointerId)) changed = true;
    }
    if (changed) syncHeld();
  }

  function releaseAllHolds() {
    let changed = false;
    for (const action of Object.keys(pointers)) {
      if (pointers[action].size) {
        pointers[action].clear();
        changed = true;
      }
    }
    if (changed) syncHeld();
    if (swipe.id !== null) endSwipe();
  }

  function bindHold(btn) {
    const action = btn.getAttribute("data-hold");
    btn.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        /* capture is unavailable in a few older browsers */
      }
      pointers[action].add(e.pointerId);
      syncHeld();
    });
    const end = (e) => {
      e.preventDefault();
      releasePointer(e.pointerId);
    };
    btn.addEventListener("pointerup", end);
    btn.addEventListener("pointercancel", end);
    btn.addEventListener("lostpointercapture", end);
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  document.querySelectorAll("[data-hold]").forEach(bindHold);
  window.addEventListener("pointerup", (e) => releasePointer(e.pointerId));
  window.addEventListener("pointercancel", (e) => releasePointer(e.pointerId));
  window.addEventListener("blur", releaseAllHolds);
  window.addEventListener("pagehide", releaseAllHolds);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releaseAllHolds();
  });
  document.addEventListener("gesturestart", (e) => e.preventDefault());
  document.addEventListener(
    "touchmove",
    (e) => {
      if (document.body.classList.contains("playing")) e.preventDefault();
    },
    { passive: false }
  );

  const keyMap = {
    KeyA: "left",
    ArrowLeft: "left",
    KeyD: "right",
    ArrowRight: "right",
    KeyJ: "attack",
    KeyK: "defend",
    KeyW: "jump",
    Space: "jump",
  };

  window.addEventListener("keydown", (e) => {
    const action = keyMap[e.code];
    if (!action) return;
    e.preventDefault();
    if (!keys[action]) {
      keys[action] = true;
      sendInput();
    }
  });
  window.addEventListener("keyup", (e) => {
    const action = keyMap[e.code];
    if (!action) return;
    keys[action] = false;
    sendInput();
  });

  document.getElementById("btn-ai").addEventListener("click", () => {
    connect();
    const tryAi = () => {
      if (ws && ws.readyState === 1) send({ type: "ai" });
      else setTimeout(tryAi, 80);
    };
    tryAi();
  });

  document.getElementById("btn-create").addEventListener("click", () => {
    connect();
    const tryCreate = () => {
      if (ws && ws.readyState === 1) send({ type: "create" });
      else setTimeout(tryCreate, 80);
    };
    tryCreate();
  });

  document.getElementById("join-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const code = els.roomInput.value.trim().toUpperCase();
    if (code.length < 4) {
      setStatus("请输入 4 位房间码");
      return;
    }
    connect();
    const tryJoin = () => {
      if (ws && ws.readyState === 1) send({ type: "join", code });
      else setTimeout(tryJoin, 80);
    };
    tryJoin();
  });

  document.getElementById("btn-copy").addEventListener("click", async () => {
    const link = `${location.origin}${location.pathname}?room=${room}`;
    try {
      await navigator.clipboard.writeText(link);
      setStatus("邀请链接已复制");
    } catch {
      setStatus(link);
    }
  });

  document.getElementById("btn-cancel").addEventListener("click", () => {
    send({ type: "leave" });
    resetToLobby();
  });
  document.getElementById("btn-lobby").addEventListener("click", () => {
    send({ type: "leave" });
    resetToLobby();
  });
  document.getElementById("btn-notice-lobby").addEventListener("click", resetToLobby);
  document.getElementById("btn-rematch").addEventListener("click", () => {
    if (rematchSent) return;
    rematchSent = true;
    send({ type: "rematch" });
  });

  window.addEventListener("resize", () => {
    resizeCanvas();
    updateRotateHint();
  });
  if (window.ResizeObserver) {
    new ResizeObserver(() => resizeCanvas()).observe(els.canvas.parentElement);
  }
  setInterval(sendInput, 50);

  const params = new URLSearchParams(location.search);
  const preset = (params.get("room") || "").toUpperCase();
  if (preset) els.roomInput.value = preset;

  connect();
  show("lobby");
  requestAnimationFrame(draw);
})();
