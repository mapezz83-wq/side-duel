"use strict";

const { CONFIG } = require("./game");

const REACT_DELAY = 0.24;
const DECIDE_EVERY = 0.11;

function createBrain() {
  return {
    history: [],
    nextDecideAt: 0,
    plan: { left: false, right: false, attack: false, defend: false, jump: false },
  };
}

function observe(match, slot) {
  const me = match.fighters[slot];
  const foe = match.fighters[1 - slot];
  return {
    time: match.time,
    me: {
      x: me.x,
      y: me.y,
      grounded: me.grounded,
      hp: me.hp,
      guard: me.guard,
      guardBroken: me.guardBroken,
      stun: me.stun,
      attackPhase: me.attackPhase,
      attackCooldown: me.attackCooldown,
      guarding: me.guarding,
    },
    foe: {
      x: foe.x,
      y: foe.y,
      grounded: foe.grounded,
      hp: foe.hp,
      guarding: foe.guarding,
      attackPhase: foe.attackPhase,
      stun: foe.stun,
    },
  };
}

function delayedView(brain, now) {
  const target = now - REACT_DELAY;
  let chosen = null;
  for (const view of brain.history) {
    if (view.time <= target) chosen = view;
    else break;
  }
  return chosen;
}

function decide(view, rng) {
  const idle = { left: false, right: false, attack: false, defend: false, jump: false };
  if (!view || view.me.stun > 0) return idle;

  const me = view.me;
  const foe = view.foe;
  const dist = Math.abs(foe.x - me.x);
  const foeOnRight = foe.x >= me.x;
  const toward = foeOnRight ? { right: true } : { left: true };
  const away = foeOnRight ? { left: true } : { right: true };
  const lowGuard = me.guardBroken || me.guard < CONFIG.guardUnlockAt;
  const thinGuard = me.guard < CONFIG.guardHitCost * 2;
  const threat =
    (foe.attackPhase === "startup" || foe.attackPhase === "active") &&
    dist < CONFIG.attackRange + 28;
  const inRange = dist <= CONFIG.attackRange - 6;

  if (lowGuard) {
    if (threat && me.grounded && rng() < 0.45) return { ...idle, ...away, jump: true };
    return { ...idle, ...away };
  }

  if (threat && me.grounded) {
    if (thinGuard) {
      if (rng() < 0.55) return { ...idle, ...away, jump: rng() < 0.4 };
      return { ...idle, defend: me.guard >= CONFIG.guardHitCost };
    }
    if (rng() < 0.74) return { ...idle, defend: true };
    if (rng() < 0.5 && me.grounded) return { ...idle, ...away, jump: true };
    return { ...idle, ...away };
  }

  if (!inRange) {
    const hop = me.grounded && dist < 220 && rng() < 0.04;
    return { ...idle, ...toward, jump: hop };
  }

  if (me.grounded && dist < 78 && rng() < 0.08) {
    return { ...idle, ...toward, jump: true };
  }

  if (me.attackCooldown <= 0 && me.attackPhase === "idle" && rng() < 0.82) {
    return { ...idle, attack: true };
  }

  if (foe.guarding && rng() < 0.35) return { ...idle, ...away };
  if (rng() < 0.2) return idle;
  return { ...idle, ...toward };
}

function think(brain, match, slot, rng = Math.random) {
  const view = observe(match, slot);
  brain.history.push(view);
  while (brain.history.length > 24) brain.history.shift();

  if (match.phase !== "fight") {
    brain.plan = { left: false, right: false, attack: false, defend: false, jump: false };
    return brain.plan;
  }

  if (match.time >= brain.nextDecideAt) {
    brain.nextDecideAt = match.time + DECIDE_EVERY;
    brain.plan = decide(delayedView(brain, match.time), rng);
  } else {
    brain.plan = { ...brain.plan, attack: false, jump: false };
  }
  return brain.plan;
}

module.exports = {
  createBrain,
  observe,
  think,
  REACT_DELAY,
};
