import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

import {canStand} from './map.js';
import {Simulation} from './simulation.js';
import {interaction} from './renderer.js';

const schedule = JSON.parse(readFileSync(new URL('./schedule.json', import.meta.url)));
const advance = (sim, ticks) => {
  for (let i = 0; i < ticks; i++) sim.step();
};

test(
    'a witnessed shortage produces private evidence, distrust and adaptation without scripted conclusions',
    () => {
      const normal = new Simulation({schedule});
      assert.equal(normal.seed, 42);
      assert.equal(normal.conflict, undefined);
      const explicit = new Simulation({schedule, seed: 42});
      advance(normal, 20);
      advance(explicit, 20);
      assert.deepEqual(normal.events, explicit.events);

      const victims = new Set(), pairs = new Set(), kitchens = new Set(), meals = new Set();
      for (const seed of [0, 1, 2, 42, 123, 0xffffffff]) {
        const sim = new Simulation({schedule, seed, scenario: 'conflict'});
        const {victim: id, thieves, kitchen} = sim.conflict, victim = sim.agents.find(a => a.id === id);
        victims.add(id);
        pairs.add([...thieves].sort().join(','));
        kitchens.add(kitchen);
        const stock = sim.map.objects.find(o => o.area === kitchen && o.type === 'fridge').items;
        const kinds = new Map(stock.map(i => [i.id, i.kind]));
        assert.equal(new Set([id, ...thieves]).size, 3);
        assert.equal(victim.protect_food, false);
        assert.ok(sim.agents.every(a => a.memory.every(r => r.type !== 'conclusion' && r.structured.action !== 'take_item')));
        advance(sim, 60);
        const repeated = victim.memory.find(r => r.structured.rule_id === 'repeated_theft');
        assert.ok(victim.protect_food && repeated);
        for (const thief of thieves) {
          const e = sim.events.find(e => e.action === 'take_item' && e.target_owner === id && e.actor === thief);
          assert.equal(e?.location.area, kitchen);
          meals.add(kinds.get(e.target));
          const obs = victim.memory.find(r => r.type === 'observation' && r.source === 'self' &&
              r.structured.channel === 'vision' && r.structured.action === 'take_item' &&
              r.structured.observed_id === thief && r.structured.target === e.target && r.timestamp === e.tick);
          assert.ok(obs && repeated.derived_from.includes(obs.id));
          const change = victim.memory.find(r => r.structured.action === 'trust_change' && r.structured.evidence_id === obs.id);
          assert.equal(change?.timestamp, e.tick, 'distrust changes on the tick the theft is seen');
          assert.ok(change.structured.after <= sim.cfg.quarrelTrust);
          assert.ok(sim.agents.some(a => a.id !== id && !thieves.includes(a.id) &&
              !a.memory.some(r => r.type === 'observation' && r.structured.target === e.target)));
        }
      }
      for (const variants of [victims, pairs, kitchens, meals]) assert.ok(variants.size > 1);

      const fresh = new Simulation({schedule, scenario: 'conflict'});
      assert.equal(fresh.seed, fresh.seed >>> 0);
      const replay = new Simulation({schedule, scenario: 'conflict', seed: fresh.seed});
      assert.deepEqual(replay.conflict, fresh.conflict);
      advance(fresh, 60);
      advance(replay, 60);
      assert.deepEqual(fresh.events, replay.events);
    });

test('reduced budgets lead to theft and eyewitness distrust in the ordinary scenario', () => {
  const sim = new Simulation({schedule, seed:123});
  assert.equal(sim.agents.filter(a => a.money < 3 && a.income < 3).length, 3);
  advance(sim, 3 * 24 * sim.cfg.ticksPerHour);
  const thefts = sim.events.filter(e => e.action === 'take_item' && e.budgetShortfall);
  assert.ok(thefts.length >= 2);
  assert.ok(thefts.every(e => e.actor !== e.target_owner));
  const reactions = sim.agents.flatMap(a => a.memory.filter(r => r.structured.action === 'trust_change' &&
    ['theft_culprit', 'theft_witness'].includes(r.structured.reason)).map(r => ({a, r})));
  assert.ok(reactions.some(({a,r}) => thefts.some(e => e.tick === r.timestamp && e.actor === r.structured.target &&
    a.memory.some(o => o.id === r.structured.evidence_id && o.structured.target === e.target))));
});

test('full day: collision-free routing, exclusive inventory, served meals and off-site visits', () => {
  const sim = new Simulation({seed: 123, schedule});
  for (let n = 0; n < 1440; n++) {
    sim.step();
    const present = sim.agents.filter(a => a.status === 'active');
    assert.equal(new Set(present.map(a => a.x + ',' + a.y)).size, present.length);
    for (const a of present) assert.ok(canStand(sim.map, a, a.x, a.y));
    const bags = sim.agents.flatMap(a => [...a.inventory, ...(a.purchase ?? [])]);
    const shelves = sim.map.objects.flatMap(o => {
      assert.ok(o.items.length <= o.capacity);
      return o.items;
    });
    assert.equal(new Set([...shelves, ...bags].map(i => i.id)).size, shelves.length + bags.length);
    assert.ok(sim.agents.every(a => a.inventory.length <= sim.cfg.handCapacity));
  }
  for (const action of ['eat', 'cook', 'go_to_class', 'go_to_store', 'return', 'sleep', 'talk'])
    assert.ok(sim.events.some(e => e.action === action), action);
  for (const meal of sim.events.filter(e => e.action === 'eat')) {
    const previous = sim.events.filter(e => e.target === meal.target && e.tick < meal.tick).at(-1);
    assert.deepEqual(
        [previous.action, previous.actor, previous.object_id], ['put_item', meal.actor, meal.object_id]);
  }
});

test('critical hunger overrides normal delivery and a scheduled idle block', () => {
  const sim = new Simulation({schedule}), a = sim.agents[0];
  a.needs.food = .951;
  a.inventory.push(sim.food(a.id, 'snack'));
  a.delivery = true;
  sim.tick = sim.cfg.ticksPerHour;
  sim.step();
  assert.equal(a.intent, 'eat');
  assert.equal(a.override.activity, 'eat');
  assert.ok(a.block.record.superseded_by);
});

test('protection changes what happens to the very same raw purchase on return', () => {
  for (const protect of [false, true]) {
    const sim = new Simulation({schedule});
    const [a] = sim.agents;
    sim.agents = [a];
    Object.assign(a, sim.map.exit, {protect_food: protect, money: 3});
    sim.tick = 5 * sim.cfg.ticksPerHour;
    sim.step();
    assert.equal(a.status, 'store');
    assert.equal(a.money, 0);
    const [purchase] = a.purchase;
    for (let i = 0; i < 150 && !sim.events.some(e => e.action === 'put_item' && e.target === purchase.id);
         i++)
      sim.step();
    const shelf = sim.map.objects.find(o => o.items.includes(purchase));
    assert.equal(shelf?.type, protect ? 'desk' : 'fridge');
    assert.equal(purchase.is_cooked, protect);
    if (protect)
      assert.equal(shelf.id, a.desk);
  }
});

test('a dispute uses directional distrust, proximity and one roll per pair, and ends for both participants', () => {
  const sim = new Simulation({schedule, config: {quarrelChance: .3}});
  const [a, b] = sim.agents;
  const origin = sim.map.areas.find(r => r.id === 'corridor');
  Object.assign(a, {x: origin.x, y: origin.y});
  Object.assign(b, {x: a.x + 1, y: a.y});
  assert.equal(sim.encounter(a), null);
  b.trust[a.id] = -.8;
  b.x++;
  assert.equal(sim.encounter(a), null);
  b.x--;
  let rolls = 0;
  sim.random = () => ++rolls === 1 ? .9 : .1;
  assert.equal(sim.encounter(a), null);
  assert.equal(sim.encounter(b), null);
  assert.equal(rolls, 1);
  sim.tick += sim.cfg.quarrelCooldown;
  b.needs.food = .95;
  assert.equal(sim.encounter(a), null);
  b.needs.food = .3;
  const dispute = sim.encounter(a);
  assert.equal(dispute?.type, 'quarrel');
  sim.begin(a, dispute);
  assert.equal(interaction(a, sim.agents), interaction(b, sim.agents));
  assert.equal(interaction(b, sim.agents)?.type, 'quarrel');
  while (a.action) sim.advance(a);
  assert.equal(interaction(b, sim.agents), null);
  assert.equal(sim.events.at(-1).target, b.id);
  for (const v of [a,b]) assert.ok(v.memory.some(r => r.type === 'action' && r.structured.action === 'quarrel'));
  sim.begin(a, {type: 'talk', other: b});
  assert.equal(interaction(b, sim.agents)?.type, 'talk');
});

test('an idle roommate yields the doorway and approach so a hungry resident can finish eating', () => {
  const sim = new Simulation({schedule});
  const [hungry, roommate] = sim.agents;
  sim.agents = [hungry, roommate];
  const y = sim.map.tiles.findIndex(row => row.some(t => t.type === 'door' && t.area === hungry.room));
  const x = sim.map.tiles[y].findIndex(t => t.type === 'door' && t.area === hungry.room);
  const dy = sim.map.tiles[y+1][x].area === 'corridor' ? 1 : -1;
  Object.assign(hungry, {x, y:y+dy});
  Object.assign(roommate, {x,y});
  sim.position(hungry); sim.position(roommate);
  hungry.needs.food = .96;
  hungry.inventory.push(sim.food(hungry.id, 'snack'));
  roommate.daily_plan = [{activity:'idle',start_time:0,end_time:120}];
  advance(sim,60);
  assert.equal(hungry.status,'active');
  assert.ok(hungry.needs.food < .9);
  assert.ok(sim.events.some(e => e.actor === hungry.id && e.action === 'eat'));
});

test('maximum hunger persists without removal, and the student eats when food becomes available', () => {
  const sim = new Simulation({schedule});
  const [a, owner] = sim.agents;
  sim.agents = [a];
  for (const o of sim.map.objects) o.items.length = 0;
  a.known.clear();
  a.money = 0;
  a.needs.food = .9999;
  advance(sim, 90);
  assert.equal(a.status, 'active');
  assert.equal(a.needs.food, 1);
  assert.equal(a.intent, 'eat');
  const fridge = sim.map.objects.find(o => o.type === 'fridge');
  const food = sim.food(owner.id, 'chilled');
  fridge.items.push(food);
  advance(sim, 240);
  assert.equal(a.status, 'active');
  assert.ok(a.needs.food < .95);
  assert.ok(sim.events.some(e => e.actor === a.id && e.action === 'eat' && e.target === food.id));
});

test('a student at maximum hunger can still sleep to avoid exhaustion', () => {
  const sim = new Simulation({schedule});
  const [a] = sim.agents;
  sim.agents = [a];
  Object.assign(a.needs, {food:1,rest:.96});
  advance(sim,20);
  assert.equal(a.status,'active');
  assert.ok(a.needs.rest < .95);
  assert.equal(a.intent,'eat');
});

test('exhaustion and reaching the absence threshold independently remove students', () => {
  const sim = new Simulation({schedule, config: {expulsion: 1}}), [a, b] = sim.agents;
  a.needs.rest = 1;
  b.daily_plan = [{activity: 'go_to_class', start_time: 0, end_time: 1}];
  sim.step();
  assert.deepEqual([a.status, b.status], ['death', 'expelled']);
  advance(sim, 5);
  assert.deepEqual([a.x, b.x, b.misses], [-1, -1, 1]);
});
