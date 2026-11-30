const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  box = { window: {} };
for (const n of ['species-catalog', 'evolution-routes'])
  vm.runInNewContext(fs.readFileSync(require.resolve('../game/' + n + '.js'), 'utf8'), box);
const base = require('../game/run-core'),
  skills = require('../game/skill-system'),
  C = base.create(box.window.SPECIES_CATALOG, box.window.EVOLUTION_ROUTES, skills),
  W = require('../game/world-rules');
function fresh(name = 'Agumon', stage = 1) {
  const r = new C.Run('Botamon', { seed: 123, id: 'world-test' });
  r.s.hatch = 0;
  Object.assign(r.s.player, { species: name, stage, crit: 0 });
  r.s.spawnClock = 1000;
  r.s.nextBoss = 1000;
  return r;
}
function mob(x = 2, z = 0) {
  return { id: 90, x, z, hp: 200, maxHp: 200, hit: 0, speed: 0, shotClock: 100, stage: 1 };
}
test('directed volleys retarget once and hit elites harder without splash', () => {
  const r = fresh(), p = r.s.player;
  const original = { ...mob(p.x + 3, p.z), id: 91 };
  const elite = { ...mob(p.x + 0.6, p.z), elite: true, id: 92 };
  const bystander = { ...mob(p.x + 1.2, p.z), id: 93 };
  r.s.enemies = [original, elite, bystander];
  r.s.player.basicClock = 10;
  r.castPattern({ pattern: 'volley', id: 'wind-cutter' }, 1, original, 10);
  original.hp = 0;
  const hits = [];
  r.hurt = (enemy, damage) => hits.push([enemy.id, damage]);
  r.update(0.05);
  assert.deepEqual(hits, [[elite.id, 20]]);
});

test('extreme attack speed still increases offensive damage with diminishing returns', () => {
  function simulate(haste, dt) {
    const r = fresh();
    const p = r.s.player;
    Object.assign(p, { haste, weapons: [{ id: 'bubble', rank: 1, clock: 0 }] });
    r.s.enemies = [mob(p.x + 1, p.z)];
    let basic = 0,
      technique = 0,
      casts = 0;
    r.hurt = (_enemy, damage, skill) => {
      if (skill === 'claw') basic += damage;
    };
    r.castTechnique = (_skill, _rank, _enemy, damage) => {
      technique += damage;
      casts++;
    };
    for (let i = 0; i < 18 / dt; i++) r.update(dt);
    return { basic, technique, casts };
  }
  for (const dt of [0.025, 0.05]) {
    const normal = simulate(36, dt),
      faster = simulate(72, dt);
    assert.ok(normal.basic > 0 && normal.technique > 0);
    assert.ok(faster.casts >= normal.casts && faster.casts < normal.casts * 1.1);
    assert.ok(faster.technique > normal.technique && faster.technique < normal.technique * 1.15);
    assert.ok(faster.basic > normal.basic && faster.basic < normal.basic * 1.15);
  }
});
test('automatic chest mode requires the egg level cap and opens only affordable nearby chests once', () => {
  const r = fresh();
  assert.equal(r.toggleAutoPlay(), false);
  r.s.level = 400;
  assert.equal(r.toggleAutoPlay(), true);
  const p = r.s.player;
  r.s.autoPlay = true;
  r.update(0.01, { x: 1, z: 0 });
  assert.equal(r.s.autoPlay, false, 'manual movement cancels automatic movement');
  r.s.autoPlay = true;
  r.map = {
    ...r.map,
    pois: [
      { id: 'merchant-near', type: 'merchant', x: p.x, z: p.z },
      { id: 'expensive', type: 'chest', x: p.x, z: p.z },
    ],
  };
  r.s.coins = 0;
  r.s.droppedChests = [
    { id: 'drop-chest-auto', type: 'chest', x: p.x + 1, z: p.z, expires: r.s.time + 60 },
  ];
  r.autoChestInput();
  assert.ok(r.s.choice?.roll);
  assert.deepEqual(r.s.usedPois, ['drop-chest-auto']);
  const score = r.s.score;
  r.autoChestInput();
  assert.equal(r.s.score, score);
  assert.equal(r.s.coins, 0);
  r.s.choice = null;
  assert.deepEqual(r.autoChestInput(), { x: 0, z: 0 });
  assert.equal(new C.Run(null, { saved: r.snapshot() }).s.autoPlay, false);
  r.s.egg = 'Petitmon';
  r.s.autoPlay = false;
  assert.equal(r.toggleAutoPlay(), false);
  r.s.level = 450;
  assert.equal(r.toggleAutoPlay(), true);
});
test('enemies differ from the player in spawns, evolutions, saved scenes and final bosses', () => {
  const r = fresh();
  r.spawn();
  assert.ok(r.s.enemies.length);
  const original = r.s.enemies[0].species;
  r.s.player.species = original;
  r.s.enemies = [];
  for (let i = 0; i < 10; i++) r.spawn(i % 2 === 0);
  assert.ok(r.s.enemies.length);
  assert.ok(r.s.enemies.every((e) => e.species !== original));
  const e = r.s.enemies[0];
  r.s.player.species = e.species;
  const before = { ...e };
  const loaded = new C.Run(null, { saved: r.snapshot() });
  assert.notEqual(loaded.s.enemies[0].species, loaded.s.player.species);
  assert.deepEqual({ ...loaded.s.enemies[0], species: before.species }, before);
  r.separateEnemySpecies();
  assert.notEqual(e.species, r.s.player.species);
  r.s.player.species = 'Devimon';
  r.spawnDevimon();
  const boss = r.s.enemies.find((e) => e.finalBoss);
  assert.ok(boss);
  assert.notEqual(boss.species, 'Devimon');
  r.s.player.species = 'DemiDevimon';
  boss.summonClock = 0;
  boss.engaged = true;
  r.updateDevimon(boss, 0.05);
  assert.ok(r.s.enemies.every((e) => e.species !== 'DemiDevimon'));
});

test('red collectors switch roles, scale shots and preserve mode and cooldown on save', () => {
  let r = fresh();
  const p = r.s.player;
  assert.equal(r.toggleCollectors(), false);
  Object.assign(p, { orbits: 4, damage: 100, haste: 2, area: 2, projectileBonus: 2, ricochets: 3 });
  r.s.enemies = [mob(p.x + 5, p.z)];
  r.s.gems = [{ id: 700, x: p.x + 2, z: p.z, value: 1 }];
  r.updateCollectors(0);
  assert.equal(r.toggleCollectors(), true);
  r.updateCollectors(0.1);
  assert.equal(r.s.shots.length, 1);
  assert.equal(r.s.shots[0].damage, 30);
  assert.equal(r.s.shots[0].area, 0);
  assert.equal(r.s.shots[0].bouncesLeft, 1);
  assert.equal(r.s.collectors[0].fireClock, 0.75);
  assert.equal(r.s.collectors[0].target, null);
  assert.equal(r.s.collectors[1].target, 700);
  r = new C.Run(null, { saved: r.snapshot() });
  assert.equal(r.s.player.collectorMode, 'attack');
  assert.equal(r.s.collectors[0].fireClock, 0.75);
  assert.equal(r.toggleCollectors(), true);
  assert.equal(r.toggleCollectors(), true);
  r.updateCollectors(0.1);
  assert.equal(r.s.shots.length, 1, 'switching does not reset the firing cooldown');
  r.s.choice = r.choices();
  assert.equal(r.toggleCollectors(), false);
});
test('evolution branches unlock materially different styles including mechanical Greymon', () => {
  for (const [name, stage, expected] of [
    ['Botamon', -1, null],
    ['Greymon', 2, 'vanguard'],
    ['Garurumon', 2, 'hunter'],
    ['Angemon', 2, 'guardian'],
    ['Kabuterimon', 2, 'controller'],
    ['MetalGreymon', 3, 'artillery'],
    ['Gomamon', 1, 'tide'],
  ])
    assert.equal(fresh(name, stage).style()?.id || null, expected);
  for (const s of box.window.SPECIES_CATALOG.filter((s) => s.stage >= 1))
    assert.ok(W.styleFor(s.id, s.stage, skills.family(s.id)));
});
test('vanguard charges collide once, hunter fires a burst, tide pushes and slows', () => {
  const a = fresh('Greymon', 2);
  a.s.enemies = [mob()];
  assert.ok(a.castStyle());
  assert.equal(a.castStyle(), false);
  a.updateStyleFields(0.01);
  const hp = a.s.enemies[0].hp;
  assert.ok(hp < 200);
  a.updateStyleFields(0.01);
  assert.equal(a.s.enemies[0].hp, hp);
  const h = fresh('Garurumon', 2);
  h.s.enemies = [mob(5)];
  assert.ok(h.castStyle());
  assert.equal(h.s.shots.length, 3);
  const w = fresh('Gomamon');
  w.s.enemies = [mob()];
  w.castStyle();
  assert.ok(w.s.enemies[0].hp < 200);
  assert.ok(w.s.enemies[0].x > 2);
  assert.equal(w.s.enemies[0].slowLeft, 2.5);
});
test('guardian retains its active seal and reflects at most three enemy projectiles', () => {
  const r = fresh('Angemon', 2);
  r.s.enemies = [mob(6)];
  r.s.player.hp = 50;
  r.castStyle();
  r.updateStyleFields(0.5);
  assert.equal(r.s.player.hp, 50);
  for (let i = 0; i < 4; i++) {
    const shot = { x: 0, z: 0, life: 2 };
    assert.equal(r.reflectProjectile(shot), i < 3);
  }
  assert.equal(r.s.shots.length, 3);
  assert.equal(r.incomingStyleDamage(), 0.75);
  r.s.player.x = 10;
  assert.equal(r.incomingStyleDamage(), 1);
});
test('controller slows only enemies in the garden; artillery strikes after its warning', () => {
  const r = fresh('Kabuterimon', 2);
  r.s.enemies = [mob(4)];
  r.castStyle();
  assert.equal(r.enemyWorldSpeed(r.s.enemies[0]), 0.45);
  assert.equal(r.enemyWorldSpeed(mob(30)), 1);
  const a = fresh('MetalGreymon', 3);
  a.s.enemies = [mob(4)];
  a.castStyle();
  assert.equal(a.s.enemies[0].hp, 200);
  a.updateStyleFields(0.9);
  assert.equal(a.s.enemies[0].hp, 200);
  a.updateStyleFields(0.11);
  assert.ok(a.s.enemies[0].hp < 200);
  assert.equal(a.s.styleFields.length, 0);
});
test('flood and glitch have explicit effects, all forms obey flood, old saves migrate safely', () => {
  const r = fresh();
  r.currentSector().kind = 'flood';
  assert.equal(r.playerWorldSpeed(), 0.85);
  r.s.player.species = 'Gomamon';
  assert.equal(r.playerWorldSpeed(), 0.85);
  r.currentSector().kind = 'glitch';
  assert.equal(r.enemyWorldSpeed(mob(0)), 1.18);
  const old = r.snapshot();
  delete old.sectors;
  delete old.world;
  delete old.worldHazards;
  delete old.styleFields;
  const loaded = new C.Run(null, { saved: old });
  assert.equal(loaded.s.sectors.length, 9);
  assert.equal(loaded.s.world.phase, 'portals');
  assert.equal(loaded.s.world.portals.length, 6);
});

test('the weekly champion waits at the center, has a second-phase attack and victory continues the run', () => {
  const r = fresh('Angemon', 2);
  r.s.world.cleansed = 6;
  r.spawnDevimon();
  const boss = r.s.enemies.find((e) => e.finalBoss);
  assert.equal(boss.species, W.FINAL_BOSS_NAME);
  r.s.player.x = 80;
  r.update(0.05);
  assert.equal(boss.engaged, false);
  assert.equal(boss.x, 0);
  r.s.player.x = 15;
  r.update(0.05);
  assert.equal(boss.engaged, true);
  boss.darkClock = 0;
  boss.hp = boss.maxHp * 0.4;
  r.updateDevimon(boss, 0.05);
  assert.ok(r.s.hostile.filter((h) => h.dark).length >= 7);
  r.s.player.crit = 0;
  const coins = r.s.coins,
    score = r.s.score;
  r.hurt(boss, 10000000, 'holy-ray');
  assert.equal(r.s.world.phase, 'endless');
  assert.equal(r.s.done, false);
  assert.equal(r.s.coins - coins, 250);
  assert.equal(r.s.score - score, 5000);
  r.hurt(boss, 10000000);
  assert.equal(r.s.coins - coins, 250);
  r.s.xp = 0;
  r.s.choice = null;
  const time = r.s.time;
  r.update(0.05, { x: 1 });
  assert.ok(r.s.time > time);
  const after = new C.Run(null, { saved: r.snapshot() });
  assert.equal(after.s.world.phase, 'endless');
  assert.equal(after.spawnDevimon(), false);
});
test('Champion and higher invaders use the weekly champion and retain their own combat species after loading', () => {
  for (const stage of [1, 2, 3, 4]) {
    const r = fresh();
    r.s.time = (stage - 1) * 150;
    r.spawn(true);
    const invader = r.s.enemies.find((e) => e.boss);
    assert.equal(invader.stage, stage);
    assert.ok(C.species.has(invader.species));
    const display = stage === 1 ? invader.species : W.FINAL_BOSS_NAME;
    assert.equal(W.enemyName(invader), display);
    const restored = new C.Run(null, { saved: r.snapshot() });
    assert.equal(W.enemyName(restored.s.enemies.find((e) => e.id === invader.id)), display);
    assert.equal(W.enemyName({ ...invader, boss: false, elite: true }), invader.species);
    assert.equal(W.enemyName({ ...invader, tower: true }), invader.species);
  }
});
test('expanded map keeps landmarks and all required nodes reachable without hidden path corridors', () => {
  assert.equal(base.WORLD, 220);
  assert.ok(C.species.has('Devimon'));
  assert.ok(C.species.has('DemiDevimon'));
  for (const seed of [12, 123]) {
    const r = new C.Run('Botamon', { seed });
    assert.equal(r.map.pois.filter((p) => p.type === 'chest').length, 6);
    for (const id of ['fire', 'merchant', 'altar-1', 'altar-2'])
      assert.ok(r.map.pois.some((p) => p.id === id));
    for (const zone of r.s.world.portals.map((p) => ({ ...p, anchor: p }))) {
      const unit = { x: 0, z: 0 };
      for (
        let i = 0;
        i < 3000 && Math.hypot(unit.x - zone.anchor.x, unit.z - zone.anchor.z) > 1;
        i++
      ) {
        const d = C.enemyDirection(unit, zone.anchor, seed);
        r.move(unit, d.x, d.z, 12, 0.05, 0.55, true);
      }
      assert.ok(
        Math.hypot(unit.x - zone.anchor.x, unit.z - zone.anchor.z) < 1.1,
        seed + ' ' + zone.name,
      );
    }
  }
});

test('the final boss retains its slot and quest state even when the enemy budget is full', () => {
  const r = fresh();
  r.s.enemies = Array.from({ length: 220 }, (_, i) => ({ ...mob(), id: 100 + i }));
  r.spawnDevimon();
  assert.equal(r.s.enemies.length, 220);
  const snapshot = r.snapshot();
  const oldBoss = snapshot.enemies.find((e) => e.finalBoss);
  oldBoss.species = 'Devimon';
  oldBoss.hp = 117;
  const saved = new C.Run(null, { saved: snapshot });
  const restored = saved.s.enemies.find((e) => e.id === saved.s.world.devimonId && e.finalBoss);
  assert.equal(restored.species, W.FINAL_BOSS_NAME);
  assert.equal(restored.hp, 117);
  assert.equal(saved.spawnDevimon(), false);
});
function finishWaves(r) {
  for (let n = 1; n <= 3; n++) {
    r.updateRealmWaves(5);
    assert.equal(r.s.realm.wave, n);
    for (let tick = 0; tick < 1000 && (r.s.realm.pendingSpawns || 0) > 0; tick++)
      r.updateRealmWaves(0.1);
    const mobs = r.s.enemies.filter((e) => e.waveToken === r.s.realm.waveToken && e.hp > 0);
    assert.ok(mobs.length >= 6);
    for (const e of mobs) r.hurt(e, 1e8);
    r.updateRealmWaves(0.01);
  }
  r.updateRealmWaves(5);
  assert.equal(r.s.realm.phase, 'cleared');
}
test('six independent themed portals start on a stable main map and restore on save', () => {
  const r = fresh();
  assert.equal(r.s.world.portals.length, 6);
  assert.equal(new Set(r.s.world.portals.map((p) => p.seed)).size, 6);
  assert.equal(r.s.sectors.filter((z) => z.kind).length, 0);
  for (const k of ['fire', 'flood', 'glitch'])
    assert.equal(r.s.world.portals.filter((p) => p.kind === k).length, 2);
  const portal = r.s.world.portals[0];
  Object.assign(r.s.player, { x: portal.x, z: portal.z });
  assert.equal(r.nearestPoi().type, 'portal');
  assert.ok(r.interact().sceneChanged);
  assert.notEqual(r.s.mapSeed, r.s.mainScene.mapSeed);
  assert.equal(r.s.sectors.filter((z) => z.kind === portal.kind).length, 9);
  assert.ok(Math.hypot(r.s.realm.towerPosition.x, r.s.realm.towerPosition.z) >= 99);
  const restored = new C.Run(null, { saved: r.snapshot() });
  assert.deepEqual(restored.s.realm, r.s.realm);
  assert.equal(restored.map.pois.length, 2);
  assert.equal(restored.map.towerObstacle.type, 'tower');
});
test('scene snapshots isolate enemies and loot while preserving earned stats and unfinished waves', () => {
  const r = fresh(),
    portal = r.s.world.portals[0];
  r.s.enemies = [mob(10)];
  r.s.gems = [{ id: 80, x: 5, z: 5, value: 3 }];
  r.s.player.x = portal.x;
  r.s.player.z = portal.z;
  const position = { x: portal.x, z: portal.z };
  r.enterPortal(portal.id);
  r.updateRealmWaves(3);
  const t = r.s.enemies.find((e) => e.tower);
  r.hurt(t, 1e8);
  assert.equal(t.hp, t.maxHp);
  assert.equal(r.move(t, 1, 0, 10, 1), false);
  assert.ok(!r.combatTargets(r.s.enemies).includes(t));
  r.s.coins += 15;
  r.s.player.damage += 2;
  r.leaveRealm();
  assert.equal(r.s.coins, 15);
  assert.equal(r.s.player.damage, 12);
  assert.ok(!r.s.enemies.some((e) => e.id === 90));
  assert.equal(r.s.enemies.length, 0);
  assert.ok(r.s.spawnClock >= 1.5 && r.s.spawnClock <= 3);
  assert.equal(r.s.gems[0].id, 80);
  assert.deepEqual({ x: r.s.player.x, z: r.s.player.z }, position);
  r.enterPortal(portal.id);
  assert.equal(r.s.realm.wave, 1);
  assert.ok(r.s.enemies.some((e) => e.tower));
  assert.doesNotThrow(() => JSON.stringify(r.snapshot()));
});
test('three finite waves destroy the tower, reward once and defer safe return', () => {
  const r = fresh();
  r.enterPortal(r.s.world.portals[0].id);
  const t = r.s.enemies.find((e) => e.tower);
  finishWaves(r);
  assert.equal(t.shielded, false);
  r.s.realm.focusTower = true;
  assert.equal(t.hp, 0);
  assert.equal(r.s.world.cleansed, 1);
  const coins = r.s.coins,
    xp = r.s.totalXp,
    score = r.s.score;
  r.hurt(t, 1e8);
  assert.equal(r.s.realm.phase, 'cleared');
  assert.equal(r.s.coins - coins, 0);
  assert.equal(r.s.totalXp - xp, 0);
  assert.equal(r.s.score - score, 0);
  r.hurt(t, 1e8);
  assert.equal(r.s.coins - coins, 0);
  const copy = new C.Run(null, { saved: r.snapshot() });
  assert.equal(copy.s.world.cleansed, 1);
  assert.ok(copy.s.realm);
  copy.updateWorld(2, {});
  assert.ok(copy.s.pendingRealmReturn);
  assert.ok(copy.s.realm);
  copy.leaveRealm();
  assert.equal(copy.s.realm, null);
  assert.equal(copy.s.world.portals.filter((p) => p.closed).length, 1);
  assert.equal(copy.enterPortal(copy.s.world.portals.find((p) => p.closed).id), false);
});
test('all six towers unlock a manual summoning ritual that resumes after saving', () => {
  const r = fresh('MetalGreymon', 3),
    main = r.s.mapSeed;
  for (let i = 0; i < 6; i++) {
    assert.ok(r.enterPortal(r.s.world.portals[i].id));
    finishWaves(r);
    r.hurt(
      r.s.enemies.find((e) => e.tower),
      1e8,
    );
    assert.equal(r.s.enemies.filter((e) => e.finalBoss).length, 0);
    assert.equal(r.spawnDevimon(), false);
    r.updateWorld(2, {});
    assert.ok(r.s.pendingRealmReturn);
    r.leaveRealm();
    assert.equal(r.s.realm, null);
    assert.equal(r.s.mapSeed, main);
    assert.equal(r.s.enemies.some((e) => e.finalBoss), false);
    assert.equal(r.s.world.phase, i === 5 ? 'seal' : 'portals');
  }
  Object.assign(r.s.player, { x: 40, z: 0 });
  assert.notEqual(r.nearestPoi()?.type, 'seal');
  r.s.player.x = 2;
  r.updateWorld(5, {});
  assert.equal(r.nearestPoi().type, 'seal');
  assert.ok(r.interact().ok);
  r.updateWorld(1, {});
  assert.notEqual(r.nearestPoi()?.type, 'seal');
  assert.equal(r.s.enemies.some((e) => e.finalBoss), false);
  const copy = new C.Run(null, { saved: r.snapshot() });
  assert.equal(copy.s.world.summonTime, 1);
  copy.updateWorld(W.SUMMON_DURATION - 1, {});
  copy.updateWorld(1, {});
  assert.equal(copy.s.enemies.filter((e) => e.finalBoss).length, 1);
  assert.ok(copy.s.enemies.find((e) => e.finalBoss).engaged);
  assert.equal(copy.s.world.cleansed, 6);
  assert.equal(copy.s.enemies.find((e) => e.finalBoss).x, 0);
});
test('realm waves suppress ambient spawning and tower collision is navigable', () => {
  const r = fresh();
  r.enterPortal(r.s.world.portals[1].id);
  r.s.spawnClock = 0;
  r.s.nextBoss = 0;
  r.s.time = 1000;
  r.update(0.05, {});
  assert.equal(r.s.enemies.length, 1);
  finishWaves(r);
  const tower = r.s.enemies.find((e) => e.tower);
  assert.equal(base.walkable(tower.x, tower.z, r.s.mapSeed, 0.5), false);
  const unit = { x: 0, z: 0 },
    target = { x: tower.x + 4, z: tower.z };
  for (let i = 0; i < 6000 && Math.hypot(unit.x - target.x, unit.z - target.z) > 1.1; i++) {
    const d = C.enemyDirection(unit, target, r.s.mapSeed);
    r.move(unit, d.x, d.z, 12, 0.05, 0.55, true);
  }
  assert.ok(Math.hypot(unit.x - target.x, unit.z - target.z) < 1.2);
});

test('cleared portal returns safely without reusing realm actors', () => {
  const r = fresh();
  r.enterPortal(r.s.world.portals[2].id);
  finishWaves(r);
  const t = r.s.enemies.find((e) => e.tower);
  Object.assign(r.s.player, { x: t.x + 2.5, z: t.z, invulnerable: 100 });
  r.s.realm.focusTower = true;
  assert.equal(t.hp, 0);
  r.s.gems = [];
  r.s.xp = 0;
  r.s.player.basicClock = 0;
  r.update(0.05, {});
  assert.equal(r.s.realm.phase, 'cleared');
  assert.ok(r.s.enemies.every((e) => e.hp <= 0));
  r.s.choice = null;
  r.s.xp = 0;
  for (let i = 0; i < 40; i++) {
    r.s.choice = null;
    r.s.xp = 0;
    r.update(0.05, {});
  }
  assert.ok(r.s.pendingRealmReturn);
  assert.ok(r.s.sectors.every((z) => z.kind));
  r.leaveRealm();
  assert.equal(r.s.realm, null);
  assert.equal(r.s.world.cleansed, 1);
  assert.ok(!r.s.enemies.some((e) => e.tower));
});

test('wave kills damage the tower proportionally and saving preserves the damage', () => {
  const r = fresh();
  r.enterPortal(r.s.world.portals[0].id);
  r.updateRealmWaves(3);
  for (let i = 0; i < 1000 && r.s.realm.pendingSpawns; i++) r.updateRealmWaves(0.1);
  const tower = r.s.enemies.find((e) => e.tower),
    enemies = r.s.enemies.filter((e) => e.realmMob),
    before = tower.hp;
  r.hurt(enemies[0], 1e8);
  assert.ok(tower.hp < before && tower.hp > (before * 2) / 3);
  const hp = tower.hp;
  r.hurt(enemies[0], 1e8);
  assert.equal(tower.hp, hp);
  const copy = new C.Run(null, { saved: r.snapshot() });
  assert.equal(copy.s.enemies.find((e) => e.tower).hp, hp);
  for (const e of enemies.slice(1)) r.hurt(e, 1e8);
  assert.ok(Math.abs(tower.hp / tower.maxHp - 2 / 3) < 1e-8);
  assert.equal(r.s.realm.phase, 'waves');
});

test('evolution styles no longer grant passive bonuses', () => {
  const v = fresh('Greymon', 2);
  v.s.player.stillTime = 0;
  v.s.player.moveMomentum = 0;
  assert.equal(v.incomingStyleDamage(), 1);
  const a = fresh('MetalGreymon', 3);
  a.s.player.stillTime = 0;
  assert.equal(a.styleRangeMultiplier(), 1);
  const h = fresh('Garurumon', 2);
  h.s.player.moveMomentum = 0;
  assert.equal(h.playerWorldSpeed(), 1);
  h.s.enemies = [mob(4)];
  h.updateWorld(0.05, {});
  assert.equal(h.s.player.preyId, null);
  const g = fresh('Angemon', 2);
  g.s.player.hp = 50;
  g.s.player.x = 10;
  g.updateStyleFields(1);
  assert.equal(g.s.player.hp, 50);
  g.s.player.hp = 100;
  g.updateStyleFields(1);
  assert.equal(g.s.player.hp, 100);
  const c = fresh('Kabuterimon', 2);
  assert.equal(c.enemyWorldSpeed(mob(4)), 1);
  assert.equal(c.enemyWorldSpeed(mob(20)), 1);
  for (const style of Object.values(W.styles))
    assert.ok(!/quieto|moverte|dentro de tu sello|tu jardín/i.test(style.passive));
});

test('collectors reserve distinct nearest fragments, carry them home and recover lost targets', () => {
  const r = fresh(),
    p = r.s.player;
  p.orbits = 2;
  r.s.gems = [
    { id: 901, x: p.x + 12, z: p.z, value: 5 },
    { id: 902, x: p.x + 20, z: p.z, value: 7 },
  ];
  r.updateCollectors(0.05);
  assert.deepEqual(
    r.s.collectors.map((o) => o.target),
    [901, 902],
  );
  const xp = r.s.totalXp;
  for (let i = 0; i < 200; i++) {
    r.updateCollectors(0.05);
    r.s.gems = r.s.gems.filter((g) => {
      if (Math.hypot(g.x - p.x, g.z - p.z) < 1.05) {
        r.collectGem(g);
        return false;
      }
      return true;
    });
  }
  assert.equal(r.s.gems.length, 0);
  assert.equal(r.s.totalXp - xp, 12 * p.xpMult);
  r.s.gems = [{ id: 903, x: p.x + 30, z: p.z, value: 2 }];
  r.updateCollectors(0.05);
  r.s.gems = [];
  r.updateCollectors(0.05);
  assert.ok(r.s.collectors.every((o) => o.target === null));
  const restored = new C.Run(null, { saved: r.snapshot() });
  restored.updateCollectors(0.05);
  assert.equal(restored.s.collectors.length, 2);
});

test('Q abilities scale damage, area, haste and projectiles with current build', () => {
  for (const name of [
    'Greymon',
    'Garurumon',
    'Angemon',
    'Kabuterimon',
    'MetalGreymon',
    'Gomamon',
  ]) {
    const r = fresh(name, 2),
      p = r.s.player;
    r.s.enemies = [mob(4)];
    const base = r.styleDamage();
    p.damage *= 2;
    p.stage = 4;
    p.weapons = [{ id: 'energy-bolt', rank: 5, clock: 0 }];
    p.area = 2;
    p.haste = 2;
    p.projectileBonus = 2;
    assert.ok(r.styleDamage() > base * 2);
    r.castStyle();
    assert.equal(p.styleCooldown, r.style().cooldown / 2);
    if (r.style().id === 'hunter') assert.equal(r.s.shots.length, 5);
    for (const f of r.s.styleFields) assert.ok(f.radius >= 6);
  }
});

test('run upgrades survive Rookie to Mega and save reload without reducing speed', () => {
  let r = fresh('Agumon', 1);
  const stats = {
    area: 2.4,
    haste: 2.1,
    speed: 15,
    crit: 0.6,
    magnet: 18,
    projectileBonus: 3,
    orbits: 4,
    regen: 2,
    xpMult: 1.7,
  };
  Object.assign(r.s.player, stats);
  r.s.player.damage = 80;
  r.s.player.maxHp = 300;
  for (const species of ['Greymon', 'MetalGreymon', 'WarGreymon']) {
    const before = { ...r.s.player };
    r.s.choice = { kind: 'evolution', cards: [{ id: species, type: 'evolution', species }] };
    assert.ok(r.choose(species));
    for (const [key, value] of Object.entries(stats))
      assert.equal(r.s.player[key], value, key + ' after ' + species);
    assert.ok(r.s.player.damage >= before.damage);
    assert.ok(r.s.player.maxHp >= before.maxHp);
    r = new C.Run(null, { saved: r.snapshot() });
    for (const [key, value] of Object.entries(stats))
      assert.equal(r.s.player[key], value, key + ' after reload');
  }
});

test('chain attacks use accumulated area for their reach in every evolutionary stage', () => {
  for (const stage of [1, 4])
    for (const area of [1, 2]) {
      const r = fresh('Agumon', stage);
      r.s.player.area = area;
      const e = mob(20);
      r.s.enemies = [e];
      r.castPattern({ id: 'energy-bolt', pattern: 'chain' }, 1, e, 10);
      assert.equal(e.hp < 200, area === 2);
    }
});

test('shield absorbs overflow, recharges after four seconds and scales with health', () => {
  const r = fresh('Gomamon'),
    p = r.s.player;
  p.hp = p.maxHp = 100;
  p.shieldRatio = 0.5;
  p.shield = 50;
  const hp = p.hp;
  r.hitPlayer(30);
  assert.equal(p.hp, hp);
  assert.equal(p.shield, 20);
  p.invulnerable = 0;
  r.hitPlayer(30);
  assert.equal(p.hp, hp - 10);
  assert.equal(p.shield, 0);
  r.s.enemies = [];
  p.weapons = [];
  r.update(0.1);
  assert.equal(p.shield, 0);
  p.shieldDelay = 0;
  p.maxHp = 200;
  r.update(0.1);
  assert.ok(p.shield > 0);
  assert.ok(p.shield <= 100);
  const saved = r.snapshot();
  delete saved.player.shieldRatio;
  delete saved.player.shield;
  saved.player.armor = 5;
  const loaded = new C.Run(null, { saved });
  assert.equal(loaded.s.player.shieldRatio, 0.75);
  assert.equal(loaded.s.player.shield, 150);
  assert.equal(loaded.s.player.armor, undefined);
});

test('enemy loot is free at any chest price and does not inflate paid prices', () => {
  const r = fresh();
  r.s.coins = 0;
  r.s.chestsOpened = 8;
  const chest = {
    id: 'drop-chest-900',
    type: 'chest',
    x: r.s.player.x,
    z: r.s.player.z,
    expires: 60,
  };
  r.s.droppedChests = [chest];
  r.nearestPoi = () => chest;
  const price = r.chestPrice();
  assert.equal(r.poiCost(chest), 0);
  assert.ok(r.interact().ok);
  assert.equal(r.s.coins, 0);
  assert.equal(r.chestPrice(), price);
  assert.ok(r.s.usedPois.includes(chest.id));
  assert.equal(r.s.choice.kind, 'chest');
  assert.equal(r.poiCost({ id: 'chest-0', type: 'chest' }), price);
});
test('portal chest odds mildly favor each higher rarity and stay normalized', () => {
  const r = fresh(),
    pool = [1, 2, 3, 4].map((quality) => ({ quality }));
  const normal = r.chestOdds(pool, false),
    portal = r.chestOdds(pool, true);
  assert.ok(portal[0].chance < normal[0].chance);
  for (let i = 1; i < 4; i++) assert.ok(portal[i].chance > normal[i].chance);
  assert.ok(Math.abs(portal.reduce((n, o) => n + o.chance, 0) - 1) < 1e-9);
  r.s.realm = { portalId: 'test' };
  assert.deepEqual(r.chestOdds(pool), portal);
  r.s.relics = [{ id: 'fortune-charm', rank: 3 }];
  const boosted = r.chestOdds(pool, true);
  assert.ok(boosted[3].chance > portal[3].chance);
  assert.ok(Math.abs(boosted.reduce((n, o) => n + o.chance, 0) - 1) < 1e-9);
});

test('evolution keeps both signatures when a slot is free or the new one is already equipped', () => {
  const evolution = { id: 'Greymon', type: 'evolution', species: 'Greymon' };
  const from = C.signature('Agumon').id;
  const to = C.signature(evolution.species).id;
  for (const alreadyEquipped of [false, true]) {
    const r = fresh('Agumon', 1);
    const original = [
      { id: from, rank: 5, clock: 1 },
      { id: 'heat-breath', rank: 2, clock: 1 },
      { id: 'heal', rank: 1, clock: 1 },
    ];
    if (alreadyEquipped) original.push({ id: to, rank: 3, clock: 1 });
    r.s.player.weapons = structuredClone(original);
    r.s.choice = { kind: 'evolution', cards: [evolution] };
    assert.ok(r.choose(evolution.id));
    const expected = alreadyEquipped
      ? original
      : [...original, { id: to, rank: 1, clock: 0 }];
    assert.deepEqual(r.s.player.weapons, expected);
    const restored = new C.Run(null, { saved: r.snapshot() });
    assert.deepEqual(restored.s.player.weapons, expected);
    for (let i = 0; i < 55; i++) restored.update(0.05);
    assert.equal(restored.s.choice, null);
  }
});

test('a full build keeps the previous signature unless the player chooses to replace it', () => {
  const r = fresh('Agumon', 1);
  r.s.player.weapons = [
    { id: C.signature('Agumon').id, rank: 3, clock: 1 },
    { id: 'heat-breath', rank: 2, clock: 1 },
    { id: 'heal', rank: 1, clock: 1 },
    { id: 'guard', rank: 1, clock: 1 },
  ];
  const original = structuredClone(r.s.player.weapons);
  const technique = C.signature('Greymon').id;
  assert.ok(!original.some((w) => w.id === technique));
  r.s.choice = {
    kind: 'evolution',
    cards: [{ id: 'Greymon', type: 'evolution', species: 'Greymon' }],
  };
  r.choose('Greymon');
  assert.deepEqual(r.s.player.weapons, original);
  assert.ok(r.s.evolution);
  assert.equal(r.s.choice, null);
  const restored = new C.Run(null, { saved: r.snapshot() });
  for (let i = 0; i < 55; i++) restored.update(0.05);
  assert.equal(restored.s.evolution, null);
  assert.equal(restored.s.choice.kind, 'replace');
  assert.equal(restored.s.choice.cards.length, 5);
  assert.deepEqual(restored.s.player.weapons, original);
  const keep = new C.Run(null, { saved: restored.snapshot() });
  assert.ok(keep.choose('keep-weapons'));
  assert.deepEqual(keep.s.player.weapons, original);
  assert.ok(restored.choose('replace-heal'));
  assert.equal(restored.s.player.weapons[2].id, technique);
  assert.equal(restored.s.player.weapons[2].rank, 1);
  assert.equal(restored.s.player.weapons.length, 4);
  assert.deepEqual(restored.s.player.weapons[0], original[0]);
});

test('ricochet starts at rare and scales by quality beyond the previous cap', () => {
  const r = fresh(),
    base = C.upgrades.find((upgrade) => upgrade.id === 'ricochet');
  assert.deepEqual(
    r.shopQualityPool(base, 4).map((c) => [c.quality, c.amount]),
    [
      [2, 1],
      [3, 2],
      [4, 3],
    ],
  );
  r.rollUpgradeQuality = () => 1;
  assert.equal(r.levelUpgradeCard(base), null);
  r.rollUpgradeQuality = () => 2;
  assert.equal(r.levelUpgradeCard(base).quality, 2);
  r.s.player.ricochets = 6;
  assert.equal(r.shopQualityPool(base, 4).length, 3);
  const copy = new C.Run(null, { saved: r.snapshot() });
  assert.equal(copy.s.player.ricochets, 6);
});
test('directed ricochets cross wider gaps and can spend a remaining bounce to finish a priority target', () => {
  const r = fresh();
  const first = mob(4), shielded = { ...mob(8), id: 91, shielded: true },
    elite = { ...mob(19), id: 92, elite: true };
  r.s.enemies = [first, shielded, elite];
  const shot = { directed: true, damage: 100, speed: 24, bouncesLeft: 2, skillId: 'energy-bolt' };
  r.bounceShot(shot, first, 100);
  assert.equal(shot.target, elite.id);
  assert.equal(shot.damage, 90);
  assert.equal(shot.speed, 24 * 1.35);
  const before = elite.hp;
  r.bounceShot(shot, elite, 90 * 1.25);
  assert.equal(elite.hp, before - Math.round(90 * 1.25 * 0.35));
  assert.equal(first.hp, 200);
});
test('projectile impacts bounce once to a different target and preserve damage falloff', () => {
  const r = fresh(),
    p = r.s.player;
  p.ricochets = 1;
  p.weapons = [];
  p.basicClock = 100;
  const a = mob(5),
    b = { ...mob(7), id: 91 };
  r.s.enemies = [a, b];
  r.s.shots = [
    {
      id: 999,
      x: 5,
      z: 0,
      target: a.id,
      speed: 24,
      damage: 10,
      area: 0,
      life: 2.8,
      skillId: 'energy-bolt',
    },
  ];
  r.update(0.05);
  assert.equal(r.s.shots[0].target, 91);
  assert.equal(r.s.shots[0].damage, 8);
  assert.equal(r.s.shots[0].bouncesLeft, 0);
  for (let i = 0; i < 8; i++) r.update(0.05);
  assert.equal(r.s.shots.length, 0);
  assert.equal(a.hp, 190);
  assert.equal(b.hp, 192);
});
test('each three collectors fuse and evolved collectors fly faster without losing gems', () => {
  const r = fresh(),
    p = r.s.player;
  p.orbits = 2;
  r.s.gems = [{ id: 901, x: 50, z: 0, value: 8 }];
  r.updateCollectors(0.05);
  const basic = r.s.collectors[0].x;
  p.orbits = 3;
  r.updateCollectors(0.05);
  assert.equal(r.s.collectors.length, 1);
  assert.equal(r.s.collectors[0].evolved, true);
  assert.ok(r.s.collectors[0].x - basic > basic);
  assert.equal(r.s.gems[0].value, 8);
  p.orbits = 4;
  r.updateCollectors(0.05);
  assert.deepEqual(
    r.s.collectors.map((c) => c.evolved),
    [true, false],
  );
  p.orbits = 6;
  r.updateCollectors(0.05);
  assert.deepEqual(
    r.s.collectors.map((c) => c.evolved),
    [true, true],
  );
  const copy = new C.Run(null, { saved: r.snapshot() });
  copy.updateCollectors(0.05);
  assert.deepEqual(
    copy.s.collectors.map((c) => c.evolved),
    [true, true],
  );
});

test('every Digimon Q cooldown has a 2.5-second floor including haste buffs and save/resume', () => {
  for (const species of [
    'Greymon',
    'Garurumon',
    'Angemon',
    'Kabuterimon',
    'MetalGreymon',
    'Gomamon',
  ]) {
    for (const haste of [1, 10, 100]) {
      const r = fresh(species, 2);
      r.s.enemies = [mob(4)];
      r.s.player.haste = haste;
      r.s.player.hasteLeft = 10;
      assert.ok(r.castStyle());
      const expected = Math.max(2.5, r.style().cooldown / (haste * 1.2));
      assert.equal(r.s.player.styleCooldown, expected);
      assert.equal(r.s.player.styleCooldownDuration, expected);
      const copy = new C.Run(null, { saved: r.snapshot() });
      assert.equal(copy.s.player.styleCooldown, expected);
      assert.equal(copy.castStyle(), false);
    }
  }
});
