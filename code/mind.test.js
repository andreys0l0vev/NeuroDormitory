import test from 'node:test';
import assert from 'node:assert/strict';
import { initMind, remember, converse, reflect, search, modifier } from './mind.js';

const agent = (id, cfg = {}) => initMind({ id }, ['A', 'B', 'C', 'D'], { ticksPerHour: 2, ...cfg });
const see = (a, who, target, tick = 1, fields = {}) => remember(a, 'observation', {
  observed_id: who, action: 'take_item', target, target_owner: 'A', ...fields,
}, tick);

test('personal records snapshot events and preserve source and provenance', () => {
  const a = agent('A'), location = { x: 3, y: 4 };
  const action = remember(a, 'action', { action: 'sleep', target: 'bed', location }, 0);
  const heard = see(a, 'B', 'food', 2, { channel: 'hearing' });
  location.x++;
  assert.equal(action.structured.location.x, 3);
  assert.deepEqual([action.structured.actor_id, action.source, action.confidence, action.importance], ['A', 'self', 1, 2]);
  assert.deepEqual([heard.source, heard.confidence, heard.related_entities], ['overheard', 0.8, ['B', 'food']]);
  assert.notEqual(action.id, heard.id);
  const plan = remember(a, 'plan', { activity: 'sleep' }, 2, { source: 'system' });
  assert.deepEqual([plan.source, plan.importance], ['system', 5]);
  assert.throws(() => remember(a, 'conclusion', {}, 3), /evidence/);
});

test('same claim has different outcomes depending only on listener beliefs', () => {
  for (const [known, result, expected] of [['C', 'truth', 1], ['D', 'lie', 0.75], [null, 'unknown', 0.95]]) {
    const a = agent('A'), b = agent('B'); a.trust.B = 0.95;
    if (known) see(a, known, 'apple');
    else see(a, 'D', 'unrelated');
    const basis = see(b, 'C', 'apple'), r = converse(b, a, 2);
    assert.deepEqual([r.confidence, r.structured.evaluation, a.trust.B], [0.95, result, expected]);
    assert.equal(b.trust.A, 0);
    assert.deepEqual(r.derived_from, [basis.id]);
    assert.deepEqual(a.triggers.map(t => t.activity), ['talk']);
    const length = a.memory.length;
    assert.equal(converse(b, a, 3), r);
    assert.equal(a.memory.length, length);
    assert.equal(modifier(a, 'talk', 'B'), 0.5);
    assert.equal(modifier(a, 'talk', 'D'), 1.5);
  }
});

test('rejected claims remain recorded without trust updates or inference', () => {
  const a = agent('A'), b = agent('B'); see(b, 'C', 'apple');
  const r = converse(b, a, 1);
  assert.equal(r.rejected, true); assert.deepEqual(a.triggers, []);
  assert.deepEqual(reflect(a, 44), []); assert.deepEqual(search(a, 'apple', 45), []);
  assert.equal(a.trust.C, 0); assert.equal(modifier(a, 'talk', 'B'), 0.3);
});

test('accepted hearsay supports a qualified conclusion but cannot propagate', () => {
  const a = agent('A'), b = agent('B'), d = agent('D'); a.trust.B = 0.5;
  see(b, 'C', 'apple'); const r = converse(b, a, 2);
  const [c] = reflect(a, 44);
  assert.deepEqual([c.structured.rule_id, c.confidence, c.derived_from], ['theft_from_statement', 0.5, [r.id]]);
  assert.equal(converse(a, d, 45), null); assert.equal(d.memory.length, 0);
});

test('daily and importance triggers process new theft evidence exactly once', () => {
  const a = agent('A', { deltaSteal: 0.6 }); const first = see(a, 'C', 'apple');
  assert.deepEqual(reflect(a, 43), []);
  const [c] = reflect(a, 44);
  assert.deepEqual([c.structured.rule_id, c.derived_from, a.trust.C], ['theft_culprit', [first.id], -0.6]);
  assert.deepEqual(a.triggers, [{ activity: 'put_item', reason: 'theft_culprit' }]);
  assert.equal(modifier(a, 'talk', 'C'), 0.3); assert.equal(modifier(a, 'put_item', 'writing_desk'), 2);
  const second = see(a, 'C', 'pear', 45);
  assert.deepEqual(reflect(a, 45, { reflectionThreshold: second.importance }), []);
  const [repeated] = reflect(a, 46, { reflectionThreshold: 0 });
  assert.deepEqual(repeated.derived_from, [first.id, second.id]);
  assert.equal(a.trust.C, -1); assert.equal(a.protect_food, true); assert.equal(modifier(a, 'cook'), 1.5);
  assert.deepEqual(reflect(a, 92), []); assert.equal(a.triggers.length, 1);
});

test('gifts and unrelated empty objects do not trigger theft or shortage', () => {
  const a = agent('A'); see(a, 'C', 'apple');
  remember(a, 'action', { action: 'give_item', target: 'apple', recipient_id: 'C' }, 2);
  for (const target of ['desk', 'fridge_1']) see(a, target, target, 3, { action: 'check', result: 'empty' });
  assert.deepEqual(reflect(a, 44), []); assert.equal(modifier(a, 'go_to_store'), 1);
  see(a, 'fridge_1', 'fridge_1', 46, { action: 'check', result: 'empty' });
  assert.equal(reflect(a, 92)[0].structured.rule_id, 'food_shortage');
  assert.equal(modifier(a, 'go_to_store'), 1.5); assert.equal(modifier(a, 'eat', 'fridge_1'), 0.3);
});

test('reflection uses the configured simulation clock and recognizes map object IDs', () => {
  const a = agent('A', { startHour: 8 }); see(a, 'C', 'apple');
  for (const tick of [4, 5]) remember(a, 'observation', { observed_id: 'kitchen-shared-fridge', result: 'empty' }, tick);
  assert.deepEqual(reflect(a, 27), []);
  assert.deepEqual(reflect(a, 28).map(r => r.structured.rule_id), ['theft_culprit', 'food_shortage']);
  assert.equal(modifier(a, 'put_item', 'room-A-desk'), 2);
  assert.equal(modifier(a, 'eat', 'kitchen-shared-fridge'), 0.3);
});

test('seeded acceptance draws once per eligible claim; threshold rejection consumes no draw', () => {
  for (const [confidence, draw, rejected] of [[0, 0.49, false], [0, 0.5, true], [-0.4, 0, true]]) {
    let calls = 0;
    const a = agent('A', { initialTrust: confidence, rejectionThreshold: -0.3, random: () => { calls++; return draw; } });
    const b = agent('B'); see(b, 'C', 'apple'); see(a, 'C', 'apple');
    const r = converse(b, a, 2);
    assert.equal(r.rejected, rejected);
    assert.equal(converse(b, a, 3), r);
    assert.equal(calls, confidence === 0 ? 1 : 0);
    assert.equal(r.structured.acceptance_draw, calls ? draw : undefined);
    assert.equal(r.structured.acceptance_probability, calls ? 0.5 : undefined);
    assert.equal(a.trust.B, confidence + (rejected ? 0 : 0.1));
    assert.equal(a.triggers.length, rejected ? 0 : 1);
    assert.match(r.text, /украл/); assert.equal(r.importance, 9);
  }
});

test('overheard details cannot establish or refute theft; system map retains its source', () => {
  const a = agent('A', { initialTrust: 0.5 }), b = agent('B');
  assert.equal(remember(a, 'observation', { action: 'map' }, 0, { source: 'system' }).source, 'system');
  see(a, 'C', 'apple', 1, { channel: 'hearing' });
  see(a, 'A', 'apple', 2, { action: 'give_item', recipient_id: 'C', channel: 'hearing' });
  assert.equal(converse(a, b, 3), null);
  assert.deepEqual(reflect(a, 44), []);
  see(b, 'C', 'apple'); const r = converse(b, a, 45);
  assert.equal(r.structured.evaluation, 'unknown');
  const [inferred] = reflect(a, 92);
  assert.equal(inferred.structured.rule_id, 'theft_from_statement');
  assert.match(inferred.text, /возможно, украл/); assert.equal(inferred.importance, 9);
  assert.equal(converse(a, b, 93), null);
});

test('utility indexes honor later supersession and reset on initialization', () => {
  const a = agent('A'), record = () => remember(a, 'observation', { observed_id: 'fridge', result: 'empty' }, 1);
  const first = record(); record();
  assert.equal(modifier(a, 'go_to_store'), 1.5);
  first.superseded_by = 'correction';
  assert.equal(modifier(a, 'go_to_store'), 1);
  record(); assert.equal(modifier(a, 'go_to_store'), 1.5);
  initMind(a); assert.equal(modifier(a, 'go_to_store'), 1);
});

test('search ranks by normalized relevance, recency and importance and touches only top K', () => {
  const a = agent('A');
  const add = (text, tick) => remember(a, 'observation', {}, tick, { text });
  const old = add('stole milk', 0), recent = add('moved beds', 100), relevant = add('stole pear', 99);
  assert.deepEqual(search(a, 'PEAR', 110, 1), [relevant]);
  assert.equal(relevant.last_accessed, 110); assert.equal(relevant.access_count, 1);
  assert.equal(recent.access_count, 0); assert.equal(old.access_count, 0);
  recent.superseded_by = relevant.id;
  assert.deepEqual(search(a, '', 111, 5), [relevant, old]);
  assert.deepEqual(search(a, 'milk', 112, 0), []);
});
