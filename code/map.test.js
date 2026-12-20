import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMap, neighbors, canStand, route, visible } from './map.js';

for (const [w, h] of [[40, 20], [23, 13], [55, 27]]) {
  test(`layout and reachable interaction cells at ${w} × ${h}`, () => {
    const m = w === 40 ? makeMap() : makeMap(w, h);
    assert.deepEqual([m.width, m.height, m.tiles.length], [w, h, h]);
    assert.ok(m.tiles.every(row => row.length === w));
    assert.equal(m.tiles.flat().filter(t => t.type === 'door').length, 7);
    assert.equal(m.tiles.flat().filter(t => t.type === 'exit').length, 1);
    assert.equal(new Set(m.objects.map(o => o.id)).size, 29);
    assert.equal(m.objects.length, 29);
    assert.equal(new Set(m.objects.map(o => o.items)).size, 29);
    for (let i = 1; i <= 5; i++) {
      const room = `room${i}`;
      const furniture = m.objects.filter(o => o.area === room);
      for (const type of ['bed', 'desk']) {
        assert.deepEqual(furniture.filter(o => o.type === type).map(o => o.owner).sort(),
          [`s${2*i-1}`, `s${2*i}`].sort());
      }
      assert.equal(furniture.filter(o => o.type === 'table').length, 1);
      const a = { id: `s${2*i}`, room, ...m.exit };
      for (const o of m.objects) {
        assert.deepEqual(m.tiles[o.y][o.x], { type: 'object_anchor', area: o.area });
        assert.equal(canStand(m, a, o.x, o.y), false);
        const path = route(m, a, neighbors(m, a, o), [a]);
        if (o.area === room || o.area.startsWith('kitchen')) {
          assert.ok(path?.length, o.id);
          const doors = path.filter(p => m.tiles[p.y][p.x].type === 'door');
          assert.equal(doors.length, 1);
          assert.equal(m.tiles[doors[0].y][doors[0].x].area, o.area);
        } else assert.equal(path, null);
      }
    }
    for (const area of ['kitchen1', 'kitchen2']) {
      assert.deepEqual(m.objects.filter(o => o.area === area).map(o => o.type).sort(), ['fridge', 'stove']);
    }
  });
}

function fixture(rows) {
  const types = { '.': 'walkable', '#': 'blocked', D: 'door', O: 'object_anchor' };
  return { width: rows[0].length, height: rows.length,
    tiles: rows.map(row => [...row].map(c => ({ type: types[c], area: 'corridor' }))) };
}
const pos = (x, y) => ({ x, y });

test('A* takes a shortest free path to any goal without stepping on another student', () => {
  const m = fixture(['.....', '.....', '#####']);
  const a = { id: 's1', room: 'room1', ...pos(0, 1) };
  const b = { id: 's2', room: 'room1', ...pos(1, 1) };
  const away = { id: 's3', room: 'room2', ...pos(-1, -1) };
  const agents = [a, b, away];
  const path = route(m, a, [pos(4, 1), pos(2, 1), b], agents);
  assert.deepEqual(path, [pos(0, 0), pos(1, 0), pos(2, 0), pos(2, 1)]);
  assert.deepEqual(route(m, a, [a], agents), []);
  assert.equal(route(m, a, [b], agents), null);
  assert.equal(route(m, away, [a], agents), null);
  assert.equal(route(m, a, [pos(2, 1)], [...agents, { ...away, ...pos(0, 0) }]), null);
});

test('sight respects radius, doors, walls and diagonal corners in both directions', () => {
  const m = fixture(['.O..', '.D..', '....', '.#..']);
  const check = (p, q, r, expected) => {
    assert.equal(visible(m, p, q, r), expected);
    assert.equal(visible(m, q, p, r), expected);
  };
  check(pos(0, 0), pos(3, 0), 3, true);
  check(pos(0, 0), pos(3, 0), 2, false);
  check(pos(0, 1), pos(2, 1), 5, false);
  check(pos(0, 3), pos(2, 3), 5, false);
  check(pos(1, 0), pos(2, 1), 2, false);
  check(pos(-1, -1), pos(0, 0), 5, false);
});
