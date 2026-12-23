(() => {
  const NAMES = ["青锋", "赤焰"];
  const keys = { left: false, right: false, attack: false, defend: false };
  const held = { left: false, right: false, attack: false, defend: false };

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
    ownGuardText: document.getElementById("own-guard-text"),
    ownGuardFill: document.getElementById("own-guard-fill"),
    ownGuardHint: document.getElementById("own-guard-hint"),
    defendMini: document.getElementById("defend-mini"),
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
  let screen = "lobby";
  let rematchSent = false;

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
    if (name !== "arena") {
      els.result.hidden = true;
    }
  }

  function currentInput() {
    return {
      type: "input",
      left: keys.left || held.left,
      right: keys.right || held.right,
      attack: keys.attack || held.attack,
      defend: keys.defend || held.defend,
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
      seenEvents = new Set();
      floats = [];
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
    if (msg.type === "left") {
      resetToLobby();
    }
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

  function consumeEvents(events) {
    for (const ev of events) {
      if (seenEvents.has(ev.id)) continue;
      seenEvents.add(ev.id);
      if (ev.type === "hit") {
        floats.push({ text: `-${ev.damage}`, x: ev.x, color: "#ffb4a8", life: 0.8 });
      } else if (ev.type === "block") {
        floats.push({ text: "格挡", x: ev.x, color: "#f0d78c", life: 0.7 });
      } else if (ev.type === "guardBreak") {
        floats.push({ text: "防御崩溃", x: ev.x, color: "#ef7b6a", life: 1 });
      }
    }
  }

  function fighterName(i) {
    return NAMES[i] || `玩家${i + 1}`;
  }

  function setBar(fill, text, value, max, suffix) {
    const pct = Math.max(0, Math.min(1, value / max));
    fill.style.transform = `scaleX(${pct})`;
    if (text) text.textContent = `${Math.round(value)}/${max}${suffix || ""}`;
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
    setBar(document.getElementById("left-hp-fill"), document.getElementById("left-hp-text"), left.hp, maxHp);
    setBar(document.getElementById("right-hp-fill"), document.getElementById("right-hp-text"), right.hp, maxHp);
    setBar(document.getElementById("left-guard-fill"), document.getElementById("left-guard-text"), left.guard, maxGuard);
    setBar(document.getElementById("right-guard-fill"), document.getElementById("right-guard-text"), right.guard, maxGuard);
    document.querySelector("#arena-screen .hud-side.left .bar.guard").classList.toggle("broken", left.guardBroken);
    document.querySelector("#arena-screen .hud-side.right .bar.guard").classList.toggle("broken", right.guardBroken);

    const me = s.fighters[slot] || left;
    const shown = Math.round(me.guard);
    els.ownGuardText.textContent = `耐久 ${shown}/${maxGuard}`;
    els.ownGuardFill.style.transform = `scaleX(${Math.max(0, Math.min(1, me.guard / maxGuard))})`;
    els.defendMini.textContent = String(shown);
    document.getElementById("own-guard").querySelector(".bar.guard").classList.toggle("broken", me.guardBroken);
    if (me.guardBroken) {
      els.ownGuardHint.textContent = "防御已崩溃，耐久恢复到 34 后才能再次防御";
    } else if (me.guarding) {
      els.ownGuardHint.textContent = "正在防御：格挡成功不受伤害，但会消耗耐久";
    } else if (me.recovering) {
      els.ownGuardHint.textContent = "未防御，耐久正在恢复";
    } else if (me.guard < maxGuard) {
      els.ownGuardHint.textContent = "稍等片刻后，耐久会开始恢复";
    } else {
      els.ownGuardHint.textContent = "耐久已满。每次成功格挡消耗 34";
    }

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
    state = null;
    prevState = null;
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

  function drawFighter(f, palette, t, from) {
    const x = from ? lerp(from.x, f.x, t) : f.x;
    const ground = 360;
    const facing = f.facing;
    ctx.save();
    ctx.translate(x, ground);
    ctx.scale(facing, 1);

    if (f.hitFlash) {
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.beginPath();
      ctx.ellipse(0, -58, 42, 70, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = palette.body;
    roundRect(-18, -78, 36, 58, 12);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -96, 16, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = palette.dark;
    ctx.fillRect(-16, -22, 12, 22);
    ctx.fillRect(4, -22, 12, 22);

    ctx.strokeStyle = palette.blade;
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (f.attackPhase === "active" || f.attackPhase === "startup") {
      ctx.moveTo(10, -62);
      ctx.lineTo(58, -70);
    } else {
      ctx.moveTo(12, -58);
      ctx.lineTo(34, -40);
    }
    ctx.stroke();

    if (f.guarding || f.blockFlash) {
      ctx.fillStyle = f.blockFlash ? "rgba(240, 215, 140, 0.95)" : "rgba(215, 181, 109, 0.8)";
      ctx.beginPath();
      ctx.moveTo(20, -92);
      ctx.lineTo(38, -78);
      ctx.lineTo(38, -40);
      ctx.lineTo(20, -28);
      ctx.closePath();
      ctx.fill();
    }

    if (f.stun > 0) {
      ctx.fillStyle = "#f0d78c";
      ctx.font = "16px sans-serif";
      ctx.fillText("晕", -8, -118);
    }
    ctx.restore();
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

  function draw() {
    const w = els.canvas.width;
    const h = els.canvas.height;
    ctx.clearRect(0, 0, w, h);

    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#1b2836");
    sky.addColorStop(1, "#10151c");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = "#243140";
    ctx.fillRect(0, 360, w, 100);
    ctx.fillStyle = "#d7b56d";
    ctx.fillRect(40, 358, w - 80, 4);

    ctx.fillStyle = "rgba(255,255,255,0.04)";
    for (let i = 0; i < 8; i += 1) {
      ctx.fillRect(70 + i * 120, 80, 18, 280);
    }

    if (state) {
      const t = Math.min(1, (performance.now() - lastStateAt) / 40);
      const palettes = [
        { body: "#3ec6c0", dark: "#1f6f6c", blade: "#d9fffb" },
        { body: "#e36b5a", dark: "#8a332b", blade: "#ffd2cb" },
      ];
      drawFighter(state.fighters[0], palettes[0], t, prevState && prevState.fighters[0]);
      drawFighter(state.fighters[1], palettes[1], t, prevState && prevState.fighters[1]);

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
    }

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
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const scale = Math.min(cssW / 1000, cssH / 460);
    const ox = (cssW - 1000 * scale) / 2;
    const oy = (cssH - 460 * scale) / 2;
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
  }

  function bindHold(btn) {
    const action = btn.getAttribute("data-hold");
    const down = (e) => {
      e.preventDefault();
      held[action] = true;
      btn.classList.add("active");
      sendInput();
    };
    const up = (e) => {
      e.preventDefault();
      held[action] = false;
      btn.classList.remove("active");
      sendInput();
    };
    btn.addEventListener("pointerdown", down);
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointercancel", up);
    btn.addEventListener("pointerleave", up);
  }

  document.querySelectorAll("[data-hold]").forEach(bindHold);

  const keyMap = {
    KeyA: "left",
    ArrowLeft: "left",
    KeyD: "right",
    ArrowRight: "right",
    KeyJ: "attack",
    KeyK: "defend",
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

  window.addEventListener("resize", resizeCanvas);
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
