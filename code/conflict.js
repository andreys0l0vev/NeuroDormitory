import {canStand, visible} from './map.js';
import {remember} from './mind.js';
import {foods} from './rules.js';

export function setupConflict(sim, fridges) {
  const index = n => Math.floor(sim.random() * n);
  const candidates = [...sim.agents];
  const draw = () => candidates.splice(index(candidates.length), 1)[0];
  const owner = draw(), thieves = [draw(), draw()], fridge = fridges[index(fridges.length)];
  sim.conflict = {victim: owner.id, thieves: thieves.map(a => a.id), kitchen: fridge.area};

  const kinds = Object.keys(foods);
  for (let n = 0; n < 3; n++) fridge.items.push(sim.food(owner.id, kinds[index(kinds.length)]));
  const spots = [];
  for (const [y, row] of sim.map.tiles.entries()) {
    for (const [x, tile] of row.entries()) {
      if (tile.area === fridge.area && canStand(sim.map, owner, x, y) && visible(sim.map, fridge, {x, y}, 4))
        spots.push({x, y, distance: Math.abs(x - fridge.x) + Math.abs(y - fridge.y), tie: sim.random()});
    }
  }
  spots.sort((a, b) => a.distance - b.distance || a.tie - b.tie);
  if (spots[1].distance !== 1) {
    // In a narrow kitchen the stove leaves only one approach to the fridge.
    // The owner cooks at the far side of the stove, leaving the aisle free.
    const stove = sim.map.objects.find(o => o.area === fridge.area && o.type === 'stove');
    const side = Math.sign(stove.x - fridge.x);
    Object.assign(owner, {x: stove.x + side, y: stove.y});
    owner.inventory.push(sim.food(owner.id, 'raw'));
    Object.assign(thieves[0], {x: spots[0].x, y: spots[0].y});
    Object.assign(thieves[1], {x: fridge.x, y: fridge.y + 2 * Math.sign(spots[0].y - fridge.y)});
  } else {
    [...thieves, owner].forEach((a, i) => {
      const {x, y} = spots[i];
      Object.assign(a, {x, y});
    });
  }
  for (const a of thieves) {
    a.needs.food = .951 + .006 * sim.random();
    a.money = 0;
  }

  const target = thieves[index(thieves.length)].id;
  owner.trust[target] = -.8 - .15 * sim.random();
  remember(owner, 'observation', {action: 'initial_trust', target, value: owner.trust[target]}, 0,
      {source: 'system', text: 'Исходное отношение к соседу'});
}
