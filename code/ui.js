import {search} from './mind.js';
import {activities, activityOf, pictogram} from './activity.js';
import {CELL, drawMap, portrait} from './renderer.js';
import {Simulation} from './simulation.js';

const $ = id => document.getElementById(id);
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null)
    n.textContent = text;
  if (cls)
    n.className = cls;
  return n
};
const labels = {
  active: 'В общежитии',
  class: 'На занятиях',
  store: 'В магазине',
  death: 'Выбыл',
  expelled: 'Отчислен',
  sleep: 'Сон',
  eat: 'Приём пищи',
  talk: 'Разговор',
  quarrel: 'Ссора',
  cook: 'Готовка',
  move: 'В пути',
  idle: 'Отдых',
  buy: 'Покупка',
  steal: 'Кража',
  study: 'Учёба',
  observation: 'Наблюдение',
  statement: 'Сообщение',
  action: 'Действие',
  conclusion: 'Вывод',
  plan: 'План'
};
Object.assign(labels, {
  take_item: 'Взять продукт',
  put_item: 'Положить продукт',
  give_item: 'Передать продукт',
  go_to_class: 'Поход на пару',
  go_to_store: 'Поход в магазин',
  socialize: 'Общение',
  return: 'Возвращение',
  miss: 'Пропуск пары',
  see: 'Осмотр',
  map: 'План общежития',
  trust_change: 'Изменение доверия',
  raw: 'Сырой продукт',
  chilled: 'Охлаждённая еда',
  snack: 'Перекус',
  corridor: 'Коридор',
  outside: 'Вне общежития',
  exit: 'Выход',
  bed: 'Кровать',
  desk: 'Письменный стол',
  table: 'Обеденный стол',
  fridge: 'Холодильник',
  stove: 'Плита',
  theft_culprit: 'Кража замечена лично',
  theft_witness: 'Замечена кража чужой еды',
  theft_from_statement: 'Подозрение со слов студента',
  food_shortage: 'Еда исчезает из холодильника',
  repeated_theft: 'Повторные кражи еды',
  truth: 'Сообщение подтвердилось',
  lie: 'Сообщение опровергнуто',
  important_statement: 'Важное сообщение',
  'food ≥ 0.95': 'Сильный голод',
  'rest ≥ 0.95': 'Сильная усталость'
});
function label(v) {
  const area = /^(room|kitchen)(\d+)$/.exec(v);
  return area ? `${area[1] === 'room' ? 'Комната' : 'Кухня'} ${area[2]}` : labels[v] ?? v ?? '—'
}
function entity(id) {
  const obj = sim.map.objects.find(o => o.id === id);
  if (obj)
    return `${label(obj.type)} (${label(obj.area)})`;
  return /^f\d+$/.test(id) ? `Продукт №${id.slice(1)}` : label(personName(id))
}
function eventText(text) {
  return text.replace(/\s· ([\w-]+)$/u, (_, id) => ` · ${entity(id)}`)
}
let schedule, sim, selected, timer = null, normalSeed = '123', lastConflict;
const personName = id => sim.agents.find(a => String(a.id) === String(id))?.name ?? id ?? '—';
const row = (a, b) => {
  const n = el('div', null, 'kv');
  n.append(el('span', a), el('span', b));
  return n
};
const pad = n => String(n).padStart(2, '0');
function clock(t) {
  const minutes = 480 + Math.floor(t * 60 / sim.cfg.ticksPerHour);
  return {
    day: 1 + Math.floor(minutes / 1440), time: `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`
  }
}
function timeRange(block) {
  return `${clock(block.start_time).time}–${clock(block.end_time).time}`
}
function planStatus(b) {
  if (b.missed)
    return 'Пара пропущена';
  if (b.attended)
    return 'Пара посещена';
  if (b.done)
    return 'Выполнено';
  if (b.interrupted)
    return 'Прервано';
  if (b.record?.superseded_by)
    return 'Заменено';
  if (sim.tick < b.start_time)
    return 'Впереди';
  return sim.tick < b.end_time ? 'Сейчас' : 'Время истекло';
}
function dailyPlan(a) {
  const blocks = a.daily_plan.filter(b => !b.reason || b === a.override);
  const nodes = blocks.sort((x, y) => x.start_time - y.start_time).map(b => {
    const li = el('li'), status = planStatus(b);
    li.append(el('time', timeRange(b)), el('strong', label(b.activity)), el('span', status, 'plan-status'));
    if (status === 'Сейчас')
      li.setAttribute('aria-current', 'time');
    return li
  });
  $('plan').replaceChildren(...(nodes.length ? nodes : [el('li', 'План не составлен.', 'empty')]))
}
const amount = n => Number(n).toLocaleString('ru', {maximumFractionDigits: 2});
function memoryText(r) {
  const s = r.structured ?? {};
  if (r.type === 'plan' && s.activity)
    return `${label(s.activity)} · ${timeRange(s)}${s.reason ? ' · ' + label(s.reason) : ''}`;
  if (s.action === 'trust_change')
    return `Доверие к студенту ${personName(s.target)}: ${amount(s.before)} → ${amount(s.after)}${
        s.reason ? ' · ' + label(s.reason) : ''}`;
  if (r.type === 'statement' && s.topic === 'theft')
    return `${personName(s.speaker_id)} сообщает о краже еды. Под подозрением: ${personName(s.culprit)}.`;
  if (r.type === 'conclusion' && labels[s.rule_id])
    return `${label(s.rule_id)}${s.culprit ? ' · ' + personName(s.culprit) : ''}`;
  if (r.text)
    return eventText(r.text);
  return [
    s.action && label(s.action), s.target && entity(s.target), s.location?.area && label(s.location.area)
  ].filter(Boolean)
             .join(' · ') ||
      'Подробностей нет.';
}
function inspectSearch(a, query, records) {
  // Rank translated summaries on copies; search writes back access counters.
  const original = a.memory;
  try {
    a.memory = records.map(r => ({...r, text: memoryText(r)}));
    return search(a, query, sim.tick, 12)
  } finally {
    a.memory = original
  }
}
function activityIcon(type, tick) {
  const icon = el('canvas', null, 'activity-icon');
  icon.width = 13;
  icon.height = 11;
  icon.setAttribute('aria-hidden', 'true');
  const c = icon.getContext('2d');
  pictogram((color,x,y,w,h) => { c.fillStyle = color; c.fillRect(x,y,w,h); }, type, 0, 0, tick);
  return icon;
}
function updateOffsite() {
  const residents = sim.agents.filter(a => a.status === 'class' || a.status === 'store');
  $('offsite').hidden = !residents.length;
  $('offsite-list').replaceChildren(...residents.map(a => {
    const type = activityOf(a, sim), entry = el('span', null, 'action-entry');
    entry.append(activityIcon(type, sim.tick), `${a.name} · ${activities[type][0]}`);
    return entry;
  }));
}
function memory(a) {
  const query = $('query').value.trim(), type = $('memoryType').value;
  const matching = type ? a.memory.filter(r => r.type === type) : a.memory;
  const records = query ? inspectSearch(a, query, matching) : matching.slice(-12).reverse();
  const nodes = records.map(r => {
    const li = el('li'), t = clock(r.timestamp);
    li.append(
        el('div',
           `${label(r.type)} · День ${t.day}, ${t.time}${
               r.rejected          ? ' · Отклонено' :
                   r.superseded_by ? ' · Заменено' :
                                     ''}`,
           'muted'),
        el('div', memoryText(r)));
    if (r.type === 'observation' && r.source !== 'system') {
      const sense = r.structured.channel === 'vision' ? 'see' : r.structured.channel === 'hearing' ? 'hear' : null;
      if (sense) li.lastChild.prepend(activityIcon(sense, sim.tick), `${activities[sense][0]}: `);
    }
    return li
  });
  $('memory').replaceChildren(...(nodes.length ? nodes : [
    el('li', query || type ? 'Подходящих записей нет.' : 'Воспоминаний пока нет.', 'empty')
  ]))
}
function inspect() {
  const a = sim.agents.find(agent => agent.id === selected);
  $('aid').textContent = a?.id ?? '—';
  if (!a) {
    for (const id of ['profile', 'items', 'plan', 'trust', 'memory']) $(id).replaceChildren();
    return
  }
  const box = el('div', null, 'identity'), pic = el('canvas'), title = el('div');
  portrait(pic, sim.agents.indexOf(a));
  title.append(el('h3', a.name), el('div', `${label(a.status)} · ${label(a.room)}`, 'muted'));
  box.append(pic, title);
  const retired = a.status === 'death' || a.status === 'expelled';
  const info = [box];
  if (retired) {
    const when = clock(a.retiredAt);
    info.push(row('Причина выбытия', a.retiredReason), row('Время выбытия', `День ${when.day}, ${when.time}`));
  } else info.push(row('Намерение', label(a.intent)), row('Действие', label(activityOf(a, sim))));
  info.push(row('Деньги / пропуски', `${a.money} ₽ / ${a.misses}`));
  if (!retired) info.push(row(`Выплата${sim.cfg.allowanceDays === 1 ? ' в день' : ` раз в ${sim.cfg.allowanceDays} дн.`}`, `${a.income} ₽`));
  if (!retired) for (const [key, name, color] of [
           ['food', 'Голод', '#c78258'], ['rest', 'Усталость', '#6e8eaa'],
           ['social', 'Потребность в общении', '#80a07a']]) {
    const val = Math.floor(100 * a.needs[key]);
    const bar = el('progress');
    bar.max = 100;
    bar.value = val;
    bar.style.setProperty('--bar', color);
    bar.setAttribute('aria-label', name);
    const urgent = key === 'food' && a.needs.food >= .95;
    info.push(row(name, urgent ? `${val}% · критический` : `${val}%`), bar)
  }
  $('profile').replaceChildren(...info);
  $('items').replaceChildren(
      row('Защита еды', a.protect_food ? 'Включена' : 'Выключена'),
      row('При себе', `${a.inventory.length} предм.`),
      ...a.inventory.map(
          i => row(label(i.kind), `${personName(i.owner)}${i.is_cooked ? ' · приготовлено' : ''}`)));
  dailyPlan(a);
  const relations = Object.entries(a.trust).sort(([,x],[,y]) => x-y);
  $('trust').replaceChildren(...(
      relations.length ?
          relations.map(
              ([id, v]) => row(
                  personName(id),
                  `${v <= sim.cfg.quarrelTrust ? 'Сильное недоверие · ' : v < 0 ? 'Недоверие · ' : ''}${Number(v).toLocaleString('ru', {maximumFractionDigits: 2, signDisplay: 'exceptZero'})}`)) :
          [el('p', 'Оценок доверия пока нет.', 'empty')]));
  memory(a);
}
function controls() {
  const running = timer !== null;
  $('play').textContent = running ? 'Ⅱ Пауза' : '▶ Пуск';
  $('live').textContent = running ? 'В эфире' : 'На паузе';
  $('step').disabled = running || !sim;
  $('play').disabled = !sim
}
function render() {
  const now = clock(sim.tick);
  $('day').textContent = `ДЕНЬ ${pad(now.day)}`;
  $('time').textContent = now.time;
  $('tick').textContent = `Такт ${sim.tick}`;
  $('size').textContent = `${sim.map.width} × ${sim.map.height}`;
  drawMap($('map'), sim, selected);
  updateOffsite();
  inspect();
  $('eventCount').textContent = sim.events.length;
  $('events').replaceChildren(...(
      sim.events.length ? sim.events.slice(-60).reverse().map(e => {
        const n = el('li'), t = clock(e.tick);
        const text = e.text ? eventText(e.text) : [personName(e.actor), label(e.action), e.target && entity(e.target)].filter(Boolean).join(' · ');
        const owner = e.action === 'take_item' && e.target_owner && e.target_owner !== e.actor ?
            ` · Владелец: ${personName(e.target_owner)}${e.budgetShortfall ? ' · Денег на еду нет' : ''}` : '';
        n.append(el('time', `${pad(t.day)} / ${t.time}`), el('span', text + owner));
        return n
      }) :
                          [el('li', 'Событий пока нет. Сделайте шаг или запустите наблюдение.', 'empty')]))
}
function pause() {
  const running = timer !== null;
  cancelAnimationFrame(timer);
  timer = null;
  if (running && sim) render();
  controls()
}
function fail(e) {
  pause();
  $('notice').textContent = `Не удалось обновить модель: ${e.message}`
}
function step() {
  try {
    sim.step();
    render()
  } catch (e) {
    fail(e)
  }
}
function play() {
  pause();
  let previous = performance.now(), carry = 0, panelsAt = 0;
  const ticksPerMs = Number($('speed').value) / 80;
  function frame(now) {
    try {
      // Do not replay a hidden tab's entire backlog on return.
      carry += Math.min(now - previous, 100) * ticksPerMs;
      previous = now;
      const ticks = Math.floor(carry);
      carry -= ticks;
      for (let i = 0; i < ticks; i++) sim.step();
      if (ticks && now >= panelsAt) {
        render();
        panelsAt = now + 120;
      } else if (ticks) drawMap($('map'), sim, selected);
      timer = requestAnimationFrame(frame);
    } catch (e) { fail(e); }
  }
  timer = requestAnimationFrame(frame);
  controls()
}
function reset() {
  pause();
  const field = $('seed'), scenario = $('scenario').value, randomStart = scenario === 'conflict';
  if (!field.readOnly) normalSeed = field.value;
  field.readOnly = randomStart;
  field.title = randomStart ? 'Случайный сид этого конфликта' : 'Сид для повторения обычного сценария';
  if (!randomStart) field.value = normalSeed;
  if (!schedule || !$('controls').reportValidity()) return;
  try {
    if (randomStart) {
      let signature;
      do {
        sim = new Simulation({scenario, schedule});
        const {victim, thieves, kitchen} = sim.conflict;
        signature = [victim, ...[...thieves].sort(), kitchen].join(':');
      } while (signature === lastConflict);
      lastConflict = signature;
      field.value = String(sim.seed);
    } else sim = new Simulation({seed: Number(field.value), schedule});
    selected = sim.conflict?.victim ?? sim.agents[0]?.id;
    $('query').value = '';
    $('student').replaceChildren(...sim.agents.map(a => new Option(a.name, String(a.id))));
    $('student').value = selected;
    $('notice').textContent = sim.conflict ? `Новый конфликт · ${label(sim.conflict.kitchen)} · владелец запасов: ${personName(selected)}` : '';
    render();
    controls()
  } catch (e) {
    fail(e)
  }
}
function choose(a) {
  if (!a)
    return;
  selected = a.id;
  $('student').value = String(a.id);
  inspect();
  drawMap($('map'), sim, selected)
}
$('controls').onsubmit = e => {
  e.preventDefault();
  reset()
};
$('play').onclick = () => timer === null ? play() : pause();
$('step').onclick = step;
$('speed').onchange = () => {
  if (timer !== null)
    play()
};
$('scenario').onchange = reset;
$('student').onchange = () => choose(sim.agents[$('student').selectedIndex]);
$('memoryType').onchange = $('query').oninput = () => {
  const a = sim?.agents.find(a => a.id === selected);
  if (a)
    memory(a)
};
$('map').onclick = e => {
  if (!sim)
    return;
  const canvas = $('map'), r = canvas.getBoundingClientRect();
  const x = Math.floor((e.clientX - r.left) * canvas.width / r.width / CELL),
        y = Math.floor((e.clientY - r.top) * canvas.height / r.height / CELL);
  choose(sim.agents.find(a => a.status === 'active' && a.x === x && a.y === y))
};
for (const [type, [name]] of Object.entries(activities)) {
  const entry = el('span', null, 'action-entry');
  entry.append(activityIcon(type, 0), name);
  $('action-key').append(entry);
}
controls();
try {
  const response = await fetch('./schedule.json');
  if (!response.ok)
    throw new Error(`расписание: HTTP ${response.status}`);
  schedule = await response.json();
  reset()
} catch (e) {
  fail(e)
}
