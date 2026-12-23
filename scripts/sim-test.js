"use strict";

const { spawn } = require("child_process");
const path = require("path");
const WebSocket = require("ws");
const {
  CONFIG,
  createMatch,
  applyInput,
  tickMatch,
  snapshot,
} = require("../server/game");
const { createBrain, think, observe } = require("../server/ai");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function step(match, seconds, inputs) {
  const dt = 1 / CONFIG.tickHz;
  const ticks = Math.round(seconds * CONFIG.tickHz);
  for (let i = 0; i < ticks; i += 1) {
    if (inputs) {
      applyInput(match.fighters[0], inputs[0] || {});
      applyInput(match.fighters[1], inputs[1] || {});
    }
    tickMatch(match, dt);
  }
}

function skipCountdown(match) {
  step(match, CONFIG.startCountdown + 0.05);
  assert(match.phase === "fight", "countdown should enter fight");
}

function closeIn(match) {
  match.fighters[0].x = 470;
  match.fighters[1].x = 530;
}

function testGuardDurability() {
  const match = createMatch();
  skipCountdown(match);
  closeIn(match);

  applyInput(match.fighters[1], { defend: true });
  step(match, 0.05, [{}, { defend: true }]);
  assert(match.fighters[1].guarding, "defender should be guarding");

  applyInput(match.fighters[0], { attack: true });
  step(match, 0.25, [{ attack: true }, { defend: true }]);
  assert(match.fighters[1].hp === CONFIG.maxHp, "guarded hit should deal no HP damage");
  assert(
    Math.abs(match.fighters[1].guard - (CONFIG.guardMax - CONFIG.guardHitCost)) < 0.2,
    `first block should cost ${CONFIG.guardHitCost}, got ${match.fighters[1].guard}`
  );

  applyInput(match.fighters[0], { attack: false });
  step(match, CONFIG.attackCooldown, [{}, { defend: true }]);
  applyInput(match.fighters[0], { attack: true });
  step(match, 0.25, [{ attack: true }, { defend: true }]);
  applyInput(match.fighters[0], { attack: false });
  step(match, CONFIG.attackCooldown, [{}, { defend: true }]);
  applyInput(match.fighters[0], { attack: true });
  step(match, 0.25, [{ attack: true }, { defend: true }]);

  assert(match.fighters[1].guardBroken, "three blocks should break guard");
  assert(match.fighters[1].guard === 0, "broken guard durability should be 0");
  assert(!match.fighters[1].guarding, "broken guard cannot stay up");
  assert(match.fighters[1].hp === CONFIG.maxHp, "blocks should still prevent HP loss");

  applyInput(match.fighters[1], { defend: true });
  step(match, 0.2, [{}, { defend: true }]);
  assert(!match.fighters[1].guarding, "cannot defend while broken");

  applyInput(match.fighters[1], { defend: false });
  step(match, CONFIG.guardRecoverDelay + 0.6);
  assert(match.fighters[1].guard > 0, "durability should recover when not defending");
  const snap = snapshot(match);
  assert(typeof snap.fighters[1].guard === "number", "snapshot exposes guard durability");
}

function testUnguardedHitAndWin() {
  const match = createMatch();
  skipCountdown(match);
  closeIn(match);
  for (let i = 0; i < 9; i += 1) {
    applyInput(match.fighters[0], { attack: true });
    step(match, 0.25, [{ attack: true }, {}]);
    applyInput(match.fighters[0], { attack: false });
    step(match, CONFIG.attackCooldown + 0.05, [{}, {}]);
    closeIn(match);
  }
  assert(match.fighters[1].hp === 0, `expected KO, hp=${match.fighters[1].hp}`);
  assert(match.phase === "ended", "match should end at 0 HP");
  assert(match.winner === 0, "attacker should win");
}

function testCrossOverAndFacing() {
  const ground = createMatch();
  skipCountdown(ground);
  ground.fighters[0].x = 470;
  ground.fighters[1].x = 500;
  step(ground, 0.4, [{ right: true }, { left: true }]);
  assert(
    ground.fighters[1].x - ground.fighters[0].x >= CONFIG.bodyRadius * 2 - 0.5,
    "grounded fighters should not walk through each other"
  );
  assert(ground.fighters[0].facing === 1 && ground.fighters[1].facing === -1, "fighters face each other");

  const low = createMatch();
  skipCountdown(low);
  low.fighters[0].x = 470;
  low.fighters[1].x = 530;
  applyInput(low.fighters[0], { jump: true, right: true });
  step(low, 0.05, [{ jump: true, right: true }, {}]);
  assert(low.fighters[0].y < CONFIG.crossClearance, "early jump is still below clearance");
  step(low, 0.08, [{ right: true }, {}]);
  assert(low.fighters[0].x < low.fighters[1].x, "a low jump should still be blocked");

  const cross = createMatch();
  skipCountdown(cross);
  cross.fighters[0].x = 455;
  cross.fighters[1].x = 530;
  applyInput(cross.fighters[0], { jump: true });
  for (let i = 0; i < 12 && cross.fighters[0].y < CONFIG.crossClearance; i += 1) {
    step(cross, 1 / CONFIG.tickHz, [{ right: true }, {}]);
  }
  assert(cross.fighters[0].y >= CONFIG.crossClearance, "jump should reach clearance, y=" + cross.fighters[0].y);
  let crossed = false;
  let sawAirborneOverlap = false;
  for (let i = 0; i < 24; i += 1) {
    step(cross, 1 / CONFIG.tickHz, [{ right: true }, {}]);
    if (!cross.fighters[0].grounded && Math.abs(cross.fighters[0].x - cross.fighters[1].x) < CONFIG.bodyRadius) {
      sawAirborneOverlap = true;
    }
    if (cross.fighters[0].x > cross.fighters[1].x + CONFIG.bodyRadius) {
      crossed = true;
      break;
    }
  }
  assert(sawAirborneOverlap, "high jump should be able to overlap the opponent");
  assert(crossed, "fighter should land on the other side");
  step(cross, 0.45, [{}, {}]);
  assert(cross.fighters[0].grounded, "jumper should land");
  assert(cross.fighters[0].x > cross.fighters[1].x, "jumper stays on the far side after landing");
  assert(
    cross.fighters[1].x + CONFIG.bodyRadius * 2 <= cross.fighters[0].x + 0.6,
    "landed fighters should separate"
  );
  assert(cross.fighters[0].facing === -1, "after crossing, left starter should face left toward opponent");
  assert(cross.fighters[1].facing === 1, "opponent should turn to face the crossed fighter");
}

function waitFor(ws, pred, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout waiting for message")), timeout);
    const onMsg = (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (pred(msg)) {
        clearTimeout(timer);
        ws.off("message", onMsg);
        resolve(msg);
      }
    };
    ws.on("message", onMsg);
  });
}

function openClient(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on("open", () => resolve(ws));
    ws.on("error", reject);
  });
}

function testJumpAndDodge() {
  const match = createMatch();
  skipCountdown(match);
  closeIn(match);

  applyInput(match.fighters[1], { jump: true });
  step(match, 0.05, [{}, { jump: true }]);
  assert(!match.fighters[1].grounded, "jump should leave the ground");
  assert(match.fighters[1].y > 8, "jump should rise");

  applyInput(match.fighters[1], { jump: true });
  const risen = match.fighters[1].y;
  step(match, 0.05, [{}, { jump: true }]);
  assert(match.fighters[1].vy < CONFIG.jumpSpeed, "holding jump must not add a second jump");
  assert(match.fighters[1].y !== risen || match.fighters[1].vy < CONFIG.jumpSpeed, "no double jump");

  let peak = match.fighters[1].y;
  for (let i = 0; i < 40; i += 1) {
    step(match, 1 / CONFIG.tickHz);
    peak = Math.max(peak, match.fighters[1].y);
    if (match.fighters[1].grounded && i > 4) break;
  }
  assert(peak > 40, "jump arc should reach a useful height, peak=" + peak);
  assert(match.fighters[1].grounded, "fighter should land");
  assert(match.fighters[1].y === 0, "landed height should be 0");

  closeIn(match);
  applyInput(match.fighters[1], { jump: true });
  step(match, 0.18, [{}, {}]);
  assert(match.fighters[1].y > 48, "defender should be high enough to dodge");
  applyInput(match.fighters[0], { attack: true });
  step(match, 0.22, [{ attack: true }, {}]);
  assert(match.fighters[1].hp === CONFIG.maxHp, "high jump should dodge a grounded slash");

  const grounded = createMatch();
  skipCountdown(grounded);
  closeIn(grounded);
  applyInput(grounded.fighters[0], { attack: true });
  step(grounded, 0.22, [{ attack: true }, {}]);
  assert(grounded.fighters[1].hp === CONFIG.maxHp - CONFIG.attackDamage, "grounded slash still hits");
}

function testAiUsesVisibleState() {
  const match = createMatch();
  skipCountdown(match);
  const view = observe(match, 1);
  assert(!("input" in view.foe), "AI observation must not include opponent inputs");
  const brain = createBrain();
  match.fighters[0].input.attack = true;
  const plan = think(brain, match, 1, () => 0);
  assert(!plan.defend, "AI should not react before its delay");
}

async function testAiClient() {
  const port = 3457;
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server", "index.js")], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("ai server start timeout")), 4000);
    child.stdout.on("data", (buf) => {
      if (String(buf).includes("一线对决已启动")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on("exit", (code) => reject(new Error(`ai server exited ${code}`)));
  });

  try {
    const a = await openClient(port);
    a.send(JSON.stringify({ type: "ai" }));
    const started = await waitFor(a, (m) => m.type === "start");
    assert(started.mode === "ai", "AI match should start without a second player");
    assert(started.names[1] === "电脑", "AI opponent is named 电脑");
    const fight = await waitFor(a, (m) => m.type === "state" && m.state.phase === "fight", 5000);
    const startX = fight.state.fighters[1].x;
    let moved = false;
    let jumped = false;
    const deadline = Date.now() + 3500;
    while (Date.now() < deadline) {
      const stateMsg = await waitFor(a, (m) => m.type === "state", 1000);
      if (Math.abs(stateMsg.state.fighters[1].x - startX) > 12) moved = true;
      if (stateMsg.state.fighters[1].y > 8) jumped = true;
      if (moved) break;
    }
    assert(moved, "AI should move toward the fight");
    assert(fight.state.fighters[1].hp === 100, "AI uses the same health");
    a.close();
    void jumped;
  } finally {
    child.kill("SIGTERM");
  }
}

async function testTwoClients() {
  const port = 3456;
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server", "index.js")], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server start timeout")), 4000);
    child.stdout.on("data", (buf) => {
      if (String(buf).includes("一线对决已启动")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on("exit", (code) => reject(new Error(`server exited ${code}`)));
  });

  try {
    const a = await openClient(port);
    const b = await openClient(port);
    a.send(JSON.stringify({ type: "create" }));
    const created = await waitFor(a, (m) => m.type === "created");
    assert(created.code && created.code.length === 4, "room code should be 4 chars");
    b.send(JSON.stringify({ type: "join", code: created.code }));
    const startedA = await waitFor(a, (m) => m.type === "start");
    const startedB = await waitFor(b, (m) => m.type === "start");
    assert(startedA.state.fighters.length === 2, "start state has two fighters");
    assert(startedB.state.config.guardMax === 100, "guard max is 100");

    const fight = await waitFor(a, (m) => m.type === "state" && m.state.phase === "fight", 5000);
    assert(fight.state.phase === "fight", "server should enter fight");

    for (let i = 0; i < 20; i += 1) {
      a.send(JSON.stringify({ type: "input", right: true }));
      b.send(JSON.stringify({ type: "input", left: true }));
      await new Promise((r) => setTimeout(r, 40));
    }
    a.send(JSON.stringify({ type: "input", attack: true }));
    const hitState = await waitFor(
      a,
      (m) => m.type === "state" && (m.state.fighters[1].hp < 100 || m.state.events.some((e) => e.type === "hit" || e.type === "block")),
      3000
    );
    assert(hitState.state.fighters[0].hp <= 100, "hp stays capped");

    a.close();
    const left = await waitFor(b, (m) => m.type === "opponent_left");
    assert(left.type === "opponent_left", "remaining player is told about disconnect");
    b.close();
  } finally {
    child.kill("SIGTERM");
  }
}

async function main() {
  testGuardDurability();
  testUnguardedHitAndWin();
  testJumpAndDodge();
  testCrossOverAndFacing();
  testAiUsesVisibleState();
  await testTwoClients();
  await testAiClient();
  console.log("sim-test: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
