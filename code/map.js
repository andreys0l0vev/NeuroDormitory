const capacities = { bed: 0, desk: 4, table: 6, fridge: 12, stove: 0 };

export function makeMap(width = 40, height = 20) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 23 || height < 13) {
    throw new RangeError('Dormitory dimensions must be integers of at least 23 × 13');
  }
  const tiles = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => ({ type: 'blocked', area: null })));
  const areas = [], objects = [];
  function floor(id, x, y, w, h) {
    areas.push({ id, x, y, width: w, height: h });
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) tiles[j][i] = { type: 'walkable', area: id };
    }
  }
  const top = Math.round((height - 1) * 0.38), bottom = height - 1 - top;
  floor('corridor', 1, top + 1, width - 2, bottom - top - 1);
  const exit = { x: 0, y: Math.floor((height - 1) / 2) };
  tiles[exit.y][0] = { type: 'exit', area: 'corridor' };

  // The sketch uses widths in the ratio 2:3 for kitchens and rooms;
  // the lower row stops after 8 of the 11 horizontal units.
  function furnish(area, start, end, upper) {
    const left = Math.round(start * (width - 1) / 11) + 1;
    const right = Math.round(end * (width - 1) / 11) - 1;
    const near = upper ? top - 1 : bottom + 1, far = upper ? 1 : height - 2;
    floor(area, left, Math.min(near, far), right - left + 1, Math.abs(near - far) + 1);
    const doorX = Math.floor((left + right) / 2);
    tiles[upper ? top : bottom][doorX] = { type: 'door', area };
    function anchor(type, x, y, owner = null) {
      tiles[y][x] = { type: 'object_anchor', area };
      objects.push({ id: `${area}-${owner ?? 'shared'}-${type}`, type, area, x, y,
        owner, capacity: capacities[type], items: [] });
    }
    if (area.startsWith('room')) {
      const second = 2 * Number(area.slice(4));
      anchor('bed', left, far, `s${second - 1}`);
      anchor('bed', right, far, `s${second}`);
      anchor('desk', left, near, `s${second - 1}`);
      anchor('desk', left + 1, near, `s${second}`);
      anchor('table', right, near);
    } else {
      anchor('fridge', upper ? left : right, far);
      anchor('stove', doorX, far);
    }
  }
  furnish('kitchen1', 0, 2, true);
  furnish('room1', 2, 5, true);
  furnish('room2', 5, 8, true);
  furnish('room3', 8, 11, true);
  furnish('room4', 0, 3, false);
  furnish('room5', 3, 6, false);
  furnish('kitchen2', 6, 8, false);
  areas.push({ id: 'outside', x: -1, y: -1, width: 0, height: 0 });
  return { width, height, tiles, areas, objects, exit };
}

function inside(map, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < map.width && y >= 0 && y < map.height;
}

export function canStand(map, a, x, y) {
  if (!inside(map, x, y)) return false;
  const { type, area } = map.tiles[y][x];
  return (type === 'walkable' || type === 'door' || type === 'exit') &&
    (!area?.startsWith('room') || area === a.room);
}

export function neighbors(map, a, { x, y }) {
  if (!inside(map, x, y)) return [];
  return [{ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 }]
    .filter(p => canStand(map, a, p.x, p.y));
}

export function route(map, a, goals, agents = []) {
  if (!canStand(map, a, a.x, a.y)) return null;
  const key = p => p.y * map.width + p.x;
  const occupied = new Set(agents.filter(b => b.id !== a.id && inside(map, b.x, b.y)).map(key));
  const targets = goals.filter(p => canStand(map, a, p.x, p.y) && !occupied.has(key(p)));
  if (!targets.length) return null;
  const destinations = new Set(targets.map(key));
  const estimate = p => targets.reduce((min, t) => Math.min(min, Math.abs(t.x - p.x) + Math.abs(t.y - p.y)), Infinity);
  const start = key(a), cost = new Map([[start, 0]]), parent = new Map();
  const open = new Map([[start, estimate(a)]]);
  while (open.size) {
    let current, best = Infinity;
    for (const [k, score] of open) if (score < best) { current = k; best = score; }
    const point = k => ({ x: k % map.width, y: Math.floor(k / map.width) });
    if (destinations.has(current)) {
      const path = [];
      for (let k = current; k !== start; k = parent.get(k)) path.push(point(k));
      return path.reverse();
    }
    open.delete(current);
    const nextCost = cost.get(current) + 1;
    for (const p of neighbors(map, a, point(current))) {
      const k = key(p);
      if (occupied.has(k) || nextCost >= (cost.get(k) ?? Infinity)) continue;
      cost.set(k, nextCost);
      parent.set(k, current);
      open.set(k, nextCost + estimate(p));
    }
  }
  return null;
}

export function visible(map, p, q, radius = 5) {
  const clear = (x, y) => inside(map, x, y) && !['blocked', 'door'].includes(map.tiles[y][x].type);
  let { x, y } = p;
  const dx = Math.abs(q.x - x), dy = Math.abs(q.y - y);
  if (!clear(x, y) || !clear(q.x, q.y) || !(Math.hypot(dx, dy) <= radius)) return false;
  const sx = Math.sign(q.x - x), sy = Math.sign(q.y - y);
  // Compare distances to the next grid boundaries. At an exact corner
  // the ray touches both side cells, so neither may be opaque.
  let ix = 0, iy = 0;
  while (ix < dx || iy < dy) {
    const cross = (2 * ix + 1) * dy - (2 * iy + 1) * dx;
    if (cross === 0 && (!clear(x + sx, y) || !clear(x, y + sy))) return false;
    if (cross <= 0) { x += sx; ix++; }
    if (cross >= 0) { y += sy; iy++; }
    if (!clear(x, y)) return false;
  }
  return true;
}
