import {activityOf, pictogram} from './activity.js';

export const CELL = 16;
const furniture = {
  bed: ['########', 'kittttik', 'kiiiiiik', 'kcccccck', 'kclllcck', 'kcccccck', '########', 'k......k'],
  desk: ['.######.', '.#bbbb#.', '.######.', 'kkkkkkkk', 'kwwppwwk', '########', '.k....k.', '.k....k.'],
  table: ['........', '.######.', 'kwwwwwwk', 'kwppwwwk', 'kwwwwwwk', '.######.', '.k....k.', '........'],
  stove: ['.######.', 'kiiiiiik', 'ki#ii#ik', 'kiiiiiik', '########', 'kboooobk', 'kbbbbbbk', '.######.'],
  fridge: ['.######.', 'kiiiiilk', 'kibiiilk', '########', 'kiiiiilk', 'kibiiilk', 'kiiiiilk', '.######.']
};
const person =
    ['..hhh...', '.hhhhh..', '.hsshs..', '..sss...', '.scccs..', '..ccc...', '..b.b...', '.##.##..'];
const palette = {
  '#': '#343e39',
  k: '#684c3e',
  i: '#efe9d4',
  t: '#fffbec',
  w: '#c88f62',
  p: '#f0d8a0',
  b: '#556469',
  o: '#292f30',
  l: '#afd0bb',
  c: '#749c97'
};
const coats = ['#d67954', '#6b93b6', '#ae75a0', '#5a998a', '#cb9a51'];
const skins = ['#cd946e', '#f2c89b', '#986849', '#deb18a'];
function sprite(c, rows, x, y, colors) {
  for (let j = 0; j < rows.length; j++)
    for (let i = 0; i < rows[j].length; i++) {
      const color = colors[rows[j][i]];
      if (color) {
        c.fillStyle = color;
        c.fillRect(x + i * 2, y + j * 2, 2, 2)
      }
    }
}
function drawPerson(c, x, y, n) {
  sprite(c, person, x, y, {
    ...palette,
    c: coats[n % coats.length],
    s: skins[n % skins.length],
    h: ['#48392e', '#734832', '#543b33'][n % 3]
  })
}
export function portrait(canvas, n) {
  canvas.width = canvas.height = CELL;
  drawPerson(canvas.getContext('2d'), 0, 0, n)
}
export function interaction(a, agents) {
  const action = a.partner ? agents.find(b => b.id === a.partner)?.action : a.action;
  return action?.type === 'talk' || action?.type === 'quarrel' ? action : null;
}
export function drawMap(canvas, sim, selected) {
  const {width, height, tiles, objects} = sim.map;
  if (canvas.width !== width * CELL || canvas.height !== height * CELL) {
    canvas.width = width * CELL;
    canvas.height = height * CELL
  }
  const c = canvas.getContext('2d');
  const rect = (color, x, y, w, h) => {
    c.fillStyle = color;
    c.fillRect(x, y, w, h)
  };
  const kitchens = new Set(objects.filter(o => o.type === 'stove' || o.type === 'fridge').map(o => o.area));
  const rooms = new Set(objects.filter(o => o.type === 'bed').map(o => o.area));
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const tile = tiles[j][i], x = i * CELL, y = j * CELL, alt = (i + j) % 2;
      if (tile.type === 'blocked' || tile.type === 'wall') {
        rect('#455851', x, y, 16, 16);
        rect('#68796c', x, y, 16, 3);
        rect('#30413c', x, y + 13, 16, 3);
        rect('#53665b', x + alt * 8, y + 3, 1, 9);
        continue
      }
      if (kitchens.has(tile.area)) {
        rect(alt ? '#acc4b9' : '#b7cbbc', x, y, 16, 16);
        rect('#94aa9e', x, y, 16, 1);
        rect('#94aa9e', x, y, 1, 16)
      } else if (rooms.has(tile.area)) {
        rect(alt ? '#d4b788' : '#d8bc91', x, y, 16, 16);
        rect('#c0a178', x, y + 7, 16, 1);
        rect('#c0a178', x + alt * 8, y, 1, 7);
        rect('#c9ac83', x + 3, y + 12, 5, 1)
      } else {
        rect(alt ? '#a0aa95' : '#a7af9a', x, y, 16, 16);
        rect('#95a28e', x + 3, y + 12, 2, 1)
      }
      if (tile.type === 'door') {
        rect('#876d50', x, y + 6, 16, 4);
        rect('#e2bd86', x, y + 6, 16, 2)
      }
      if (tile.type === 'exit' || (sim.map.exit?.x === i && sim.map.exit?.y === j)) {
        rect('#3f785e', x + 1, y + 1, 14, 14);
        rect('#e1efd1', x + 3, y + 7, 9, 2);
        rect('#e1efd1', x + 8, y + 5, 2, 6)
      }
    }
  for (const o of objects)
    if (furniture[o.type])
      sprite(c, furniture[o.type], o.x * CELL, o.y * CELL, palette);
  sim.agents.forEach((a, n) => {
    if (a.status !== 'active')
      return;
    const x = a.x * CELL, y = a.y * CELL;
    if (a.id === selected) {
      rect('#ffe17e', x, y, 16, 16);
      rect('#897644', x + 2, y + 2, 12, 12)
    }
    drawPerson(c, x, y, n)
  });
  for (const a of sim.agents) {
    if (a.status !== 'active') continue;
    const action = interaction(a, sim.agents);
    if (!action) {
      const type = activityOf(a, sim);
      if (type) pictogram(rect, type, Math.min(canvas.width-13, a.x*CELL+2), Math.max(0, a.y*CELL-11), sim.tick);
      continue;
    }
    const frame = action.duration - action.left + Number(Boolean(a.partner));
    const angry = action.type === 'quarrel';
    const x = Math.min(canvas.width-14, Math.max(0, a.x*CELL+2 + (angry ? frame%2 : 0)));
    pictogram(rect, action.type, x, Math.max(0, a.y*CELL-10-frame%2), frame);
  }
}
