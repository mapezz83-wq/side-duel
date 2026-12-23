"use strict";

const CONFIG = {
  tickHz: 30,
  arenaWidth: 1000,
  minX: 58,
  maxX: 942,
  bodyRadius: 30,
  moveSpeed: 255,
  guardMoveFactor: 0.42,
  maxHp: 100,
  attackDamage: 12,
  attackRange: 94,
  attackCooldown: 0.5,
  attackStartup: 0.06,
  attackActive: 0.12,
  attackRecover: 0.16,
  guardMax: 100,
  guardHitCost: 34,
  guardRecoverDelay: 0.55,
  guardRecoverRate: 22,
  guardUnlockAt: 34,
  guardBreakStun: 0.5,
  startCountdown: 3,
  gravity: 1650,
  jumpSpeed: 620,
  bodyHeight: 108,
  slashBottom: 18,
  slashTop: 78,
  crossClearance: 86,
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function createFighter(slot) {
  const left = slot === 0;
  return {
    slot,
    x: left ? 250 : 750,
    y: 0,
    facing: left ? 1 : -1,
    hp: CONFIG.maxHp,
    vx: 0,
    vy: 0,
    grounded: true,
    input: { left: false, right: false, attack: false, defend: false, jump: false },
    prevAttack: false,
    attackQueued: false,
    prevJump: false,
    jumpQueued: false,
    attackPhase: "idle",
    attackTimer: 0,
    attackCooldown: 0,
    attackHit: false,
    guarding: false,
    guard: CONFIG.guardMax,
    guardBroken: false,
    recoverWait: 0,
    stun: 0,
    hitFlash: 0,
    blockFlash: 0,
  };
}

function createMatch() {
  return {
    phase: "countdown",
    countdown: CONFIG.startCountdown,
    tick: 0,
    time: 0,
    winner: null,
    endReason: null,
    rematch: [false, false],
    fighters: [createFighter(0), createFighter(1)],
    events: [],
    eventSeq: 0,
  };
}

function pushEvent(match, type, extra) {
  match.eventSeq += 1;
  match.events.push({ id: match.eventSeq, type, ...extra });
  if (match.events.length > 24) match.events.shift();
}

function applyInput(fighter, raw) {
  const attack = Boolean(raw && raw.attack);
  const jump = Boolean(raw && raw.jump);
  fighter.input = {
    left: Boolean(raw && raw.left),
    right: Boolean(raw && raw.right),
    attack,
    defend: Boolean(raw && raw.defend),
    jump,
  };
  if (attack) fighter.attackQueued = true;
  if (jump) fighter.jumpQueued = true;
}

function startAttack(fighter) {
  fighter.attackPhase = "startup";
  fighter.attackTimer = CONFIG.attackStartup;
  fighter.attackHit = false;
  fighter.attackCooldown = CONFIG.attackCooldown;
  fighter.guarding = false;
}

function breakGuard(match, fighter) {
  fighter.guarding = false;
  fighter.guard = 0;
  fighter.guardBroken = true;
  fighter.stun = CONFIG.guardBreakStun;
  fighter.recoverWait = CONFIG.guardRecoverDelay;
  pushEvent(match, "guardBreak", { slot: fighter.slot, x: fighter.x });
}

function canRaiseGuard(fighter) {
  if (fighter.guardBroken) return fighter.guard >= CONFIG.guardUnlockAt;
  return fighter.guard > 0;
}

function updateFighter(match, fighter, dt) {
  fighter.hitFlash = Math.max(0, fighter.hitFlash - dt);
  fighter.blockFlash = Math.max(0, fighter.blockFlash - dt);
  fighter.stun = Math.max(0, fighter.stun - dt);
  fighter.attackCooldown = Math.max(0, fighter.attackCooldown - dt);

  if (fighter.attackPhase !== "idle") {
    fighter.attackTimer -= dt;
    if (fighter.attackTimer <= 0) {
      if (fighter.attackPhase === "startup") {
        fighter.attackPhase = "active";
        fighter.attackTimer = CONFIG.attackActive;
      } else if (fighter.attackPhase === "active") {
        fighter.attackPhase = "recover";
        fighter.attackTimer = CONFIG.attackRecover;
      } else {
        fighter.attackPhase = "idle";
        fighter.attackTimer = 0;
      }
    }
  }

  const stunned = fighter.stun > 0;
  const busy = fighter.attackPhase !== "idle";
  const jumpPressed = fighter.jumpQueued || (fighter.input.jump && !fighter.prevJump);
  fighter.jumpQueued = false;
  fighter.prevJump = fighter.input.jump;
  if (jumpPressed && fighter.grounded && !stunned && !busy) {
    fighter.vy = CONFIG.jumpSpeed;
    fighter.grounded = false;
    fighter.guarding = false;
  }

  if (!fighter.grounded) {
    fighter.vy -= CONFIG.gravity * dt;
    fighter.y += fighter.vy * dt;
    if (fighter.y <= 0) {
      fighter.y = 0;
      fighter.vy = 0;
      fighter.grounded = true;
    }
  }

  const wantDefend =
    fighter.input.defend &&
    !stunned &&
    !busy &&
    fighter.grounded &&
    canRaiseGuard(fighter);

  if (wantDefend) {
    fighter.guarding = true;
    fighter.recoverWait = CONFIG.guardRecoverDelay;
  } else {
    fighter.guarding = false;
    if (fighter.recoverWait > 0) {
      fighter.recoverWait = Math.max(0, fighter.recoverWait - dt);
    } else if (fighter.guard < CONFIG.guardMax) {
      fighter.guard = Math.min(
        CONFIG.guardMax,
        fighter.guard + CONFIG.guardRecoverRate * dt
      );
    }
    if (fighter.guardBroken && fighter.guard >= CONFIG.guardUnlockAt) {
      fighter.guardBroken = false;
      pushEvent(match, "guardReady", { slot: fighter.slot });
    }
  }

  const attackPressed = fighter.attackQueued || (fighter.input.attack && !fighter.prevAttack);
  fighter.attackQueued = false;
  fighter.prevAttack = fighter.input.attack;
  if (
    attackPressed &&
    !stunned &&
    !fighter.guarding &&
    fighter.attackPhase === "idle" &&
    fighter.attackCooldown <= 0
  ) {
    startAttack(fighter);
    pushEvent(match, "attack", { slot: fighter.slot, x: fighter.x });
  }

  let dir = 0;
  if (!stunned) {
    if (fighter.input.left) dir -= 1;
    if (fighter.input.right) dir += 1;
  }
  const speed =
    CONFIG.moveSpeed * (fighter.guarding ? CONFIG.guardMoveFactor : 1) * (busy ? 0.35 : 1);
  fighter.vx = dir * speed;
  fighter.x = clamp(fighter.x + fighter.vx * dt, CONFIG.minX, CONFIG.maxX);
}

function canPassOver(a, b) {
  if (!a.grounded && a.y >= b.y + CONFIG.crossClearance) return true;
  if (!b.grounded && b.y >= a.y + CONFIG.crossClearance) return true;
  return false;
}

function separate(a, b) {
  if (canPassOver(a, b)) return;
  const minDist = CONFIG.bodyRadius * 2;
  const dx = b.x - a.x;
  const dist = Math.abs(dx) || 0.0001;
  if (dist >= minDist) return;
  const push = (minDist - dist) / 2;
  const sign = dx >= 0 ? 1 : -1;
  a.x = clamp(a.x - sign * push, CONFIG.minX, CONFIG.maxX);
  b.x = clamp(b.x + sign * push, CONFIG.minX, CONFIG.maxX);
  const dx2 = b.x - a.x;
  if (Math.abs(dx2) < minDist) {
    if (a.x < b.x) {
      a.x = clamp(b.x - minDist, CONFIG.minX, CONFIG.maxX);
      b.x = clamp(a.x + minDist, CONFIG.minX, CONFIG.maxX);
    } else {
      b.x = clamp(a.x - minDist, CONFIG.minX, CONFIG.maxX);
      a.x = clamp(b.x + minDist, CONFIG.minX, CONFIG.maxX);
    }
  }
}

function faceEachOther(a, b) {
  if (a.x <= b.x) {
    a.facing = 1;
    b.facing = -1;
  } else {
    a.facing = -1;
    b.facing = 1;
  }
}

function tryHit(match, attacker, defender) {
  if (attacker.attackPhase !== "active" || attacker.attackHit) return;
  const dist = Math.abs(defender.x - attacker.x);
  if (dist > CONFIG.attackRange) return;
  const toward = Math.sign(defender.x - attacker.x) || attacker.facing;
  if (toward !== attacker.facing) return;

  const slashLo = attacker.y + CONFIG.slashBottom;
  const slashHi = attacker.y + CONFIG.slashTop;
  const bodyLo = defender.y;
  const bodyHi = defender.y + CONFIG.bodyHeight;
  if (bodyHi < slashLo || bodyLo > slashHi) return;

  attacker.attackHit = true;
  if (defender.guarding) {
    defender.blockFlash = 0.22;
    defender.guard = Math.max(0, defender.guard - CONFIG.guardHitCost);
    defender.recoverWait = CONFIG.guardRecoverDelay;
    pushEvent(match, "block", {
      slot: defender.slot,
      from: attacker.slot,
      x: (attacker.x + defender.x) / 2,
      guard: defender.guard,
    });
    if (defender.guard <= 0) breakGuard(match, defender);
    return;
  }

  defender.hp = Math.max(0, defender.hp - CONFIG.attackDamage);
  defender.hitFlash = 0.2;
  pushEvent(match, "hit", {
    slot: defender.slot,
    from: attacker.slot,
    damage: CONFIG.attackDamage,
    x: defender.x,
    hp: defender.hp,
  });
}

function resetMatch(match) {
  const next = createMatch();
  match.phase = next.phase;
  match.countdown = next.countdown;
  match.tick = 0;
  match.time = 0;
  match.winner = null;
  match.endReason = null;
  match.rematch = [false, false];
  match.fighters = next.fighters;
  match.events = [];
  pushEvent(match, "reset", {});
}

function tickMatch(match, dt) {
  match.tick += 1;
  match.time += dt;

  if (match.phase === "countdown") {
    match.countdown -= dt;
    if (match.countdown <= 0) {
      match.phase = "fight";
      match.countdown = 0;
      pushEvent(match, "fight", {});
    }
    return;
  }

  if (match.phase !== "fight") return;

  const [a, b] = match.fighters;
  updateFighter(match, a, dt);
  updateFighter(match, b, dt);
  separate(a, b);
  faceEachOther(a, b);
  tryHit(match, a, b);
  tryHit(match, b, a);

  if (a.hp <= 0 || b.hp <= 0) {
    match.phase = "ended";
    if (a.hp <= 0 && b.hp <= 0) {
      match.winner = null;
      match.endReason = "draw";
    } else {
      match.winner = a.hp <= 0 ? 1 : 0;
      match.endReason = "ko";
    }
    pushEvent(match, "end", { winner: match.winner, reason: match.endReason });
  }
}

function publicFighter(f) {
  return {
    slot: f.slot,
    x: Math.round(f.x * 10) / 10,
    y: Math.round(f.y * 10) / 10,
    vy: Math.round(f.vy),
    grounded: f.grounded,
    facing: f.facing,
    hp: f.hp,
    vx: Math.round(f.vx),
    attackPhase: f.attackPhase,
    attackCooldown: Math.round(f.attackCooldown * 100) / 100,
    guarding: f.guarding,
    guard: Math.round(f.guard * 10) / 10,
    guardMax: CONFIG.guardMax,
    guardBroken: f.guardBroken,
    recovering: !f.guarding && f.guard < CONFIG.guardMax && f.recoverWait <= 0,
    stun: Math.round(f.stun * 100) / 100,
    hitFlash: f.hitFlash > 0,
    blockFlash: f.blockFlash > 0,
  };
}

function snapshot(match) {
  return {
    phase: match.phase,
    countdown: Math.max(0, Math.round(match.countdown * 10) / 10),
    tick: match.tick,
    winner: match.winner,
    endReason: match.endReason,
    rematch: match.rematch.slice(),
    fighters: match.fighters.map(publicFighter),
    events: match.events.slice(-8),
    config: {
      maxHp: CONFIG.maxHp,
      guardMax: CONFIG.guardMax,
      guardHitCost: CONFIG.guardHitCost,
      attackDamage: CONFIG.attackDamage,
      arenaWidth: CONFIG.arenaWidth,
    },
  };
}

module.exports = {
  CONFIG,
  createMatch,
  applyInput,
  tickMatch,
  resetMatch,
  snapshot,
};
