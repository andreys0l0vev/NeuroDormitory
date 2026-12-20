// Seven-pixel pictograms share the same outline and motion on the map and in its key.
export const activities = {
  talk: ['Разговор', '#fff7d9'],
  quarrel: ['Ссора', '#ff986a'],
  move: ['Шаги', '#dcf0cf', ['.##....','.##....','.##..##','.....##','.##..##','.......','.....##']],
  take_item: ['Взять продукт', '#d6eed4', ['...#...','..###..','.#####.','...#...','.......','.#####.','.#####.']],
  put_item: ['Положить продукт', '#f4dfad', ['...#...','.#####.','..###..','...#...','.......','#.....#','#######']],
  steal: ['Взять чужую еду', '#ffb593', ['...#...','...#...','...#...','...#...','.......','..###..','..###..']],
  cook: ['Готовка', '#f7d8b3', ['..#.#..','.#.#...','.......','#####..','#####.#','.#####.','..###..']],
  eat: ['Приём пищи', '#f9e5b1', ['#.#.##.','#.#.##.','###.##.','.#...#.','.#...#.','.#...#.','.#...#.']],
  sleep: ['Сон', '#dbdcff', ['.#####.','....##.','...##..','..##...','.#####.','.......','.......']],
  idle: ['Отдых / ожидание', '#e1e7df', ['.#####.','..#.#..','...#...','...#...','..#.#..','..###..','.#####.']],
  go_to_class: ['На паре', '#d8e7ff', ['.......','###.###','#.###.#','#..#..#','#..#..#','#######','...#...']],
  go_to_store: ['В магазине', '#ffe0ac', ['..###..','.#...#.','#######','##...##','##...##','.#####.','.......']],
  return: ['Возвращение', '#ccead9', ['....###','....#.#','..#.#.#','#######','..#.#.#','....#.#','....###']],
  see: ['Увидел', '#d7eaff', ['.......','..###..','.#...#.','#..#..#','.#...#.','..###..','.......']],
  hear: ['Услышал', '#eadcfd', ['..###..','.#...#.','.#.###.','...#.#.','....#..','..#.#..','...#...']],
};

export function activityOf(a, sim) {
  if (a.status === 'class') return 'go_to_class';
  if (a.status === 'store') return 'go_to_store';
  if (a.status !== 'active') return null;
  const action = a.partner ? sim.agents.find(b => b.id === a.partner)?.action : a.action;
  if (action) {
    if (action.type === 'take_item' && action.object?.items.some(i => i.id === action.item && i.owner !== a.id)) return 'steal';
    return action.type;
  }
  // A one-tick move has already left the action slot by the time the frame is drawn.
  for (let i = sim.events.length - 1; i >= 0 && sim.events[i].tick === sim.tick; i--) {
    const e = sim.events[i];
    if (e.actor !== a.id || !Object.hasOwn(activities, e.action)) continue;
    return e.action === 'take_item' && e.target_owner !== a.id ? 'steal' : e.action;
  }
  return null;
}

export function pictogram(rect, type, x, y, tick) {
  const [, fill, rows] = activities[type];
  const frame = tick % 2, ink = '#324540';
  rect(ink, x+1, y, 11, 10);
  rect(ink, x, y+1, 13, 8);
  rect(fill, x+1, y+1, 11, 8);
  rect(ink, x+3, y+10, 2, 1);
  if (type === 'talk') {
    for (let i=0; i<3; i++) rect(ink, x+2+i*4, y+(i === tick%3 ? 3 : 5), 2, 2);
    return;
  }
  if (type === 'quarrel') {
    const top = y+2+frame;
    rect(ink, x+2, top, 2, 1); rect(ink, x+4, top+1, 2, 2);
    rect(ink, x+9, top, 2, 1); rect(ink, x+7, top+1, 2, 2);
    rect(ink, x+5, top+4, 3, 1);
    return;
  }
  rows.forEach((row, j) => {
    for (let i=0; i<row.length; i++) {
      if (row[i] !== '#') continue;
      const dx = type === 'move' && frame ? 6-i : i;
      const dy = type === 'take_item' ? 1-frame : frame;
      rect(ink, x+3+dx, y+1+j+dy, 1, 1);
    }
  });
}
