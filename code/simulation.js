import {setupConflict} from './conflict.js';
import {canStand, makeMap, neighbors, route, visible} from './map.js';
import {converse, initMind, modifier, reflect, remember} from './mind.js';
import {canStore, defaults, foods, planFor, rng} from './rules.js';

const names = ['Аня', 'Марк', 'Соня', 'Лев', 'Мира', 'Ян', 'Лиза', 'Илья', 'Ева', 'Тим'];
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const retired = a => a.status === 'death' || a.status === 'expelled';
const verbs = {
  take_item: 'берёт продукт',
  put_item: 'кладёт продукт',
  cook: 'готовит',
  eat: 'ест',
  sleep: 'спит',
  talk: 'разговаривает',
  quarrel: 'спорит',
  go_to_class: 'уходит на пару',
  go_to_store: 'идёт в магазин',
  return: 'возвращается',
  death: 'выбывает по состоянию здоровья',
  expelled: 'отчислен(а)',
  miss: 'пропускает пару',
  move: 'идёт',
  idle: 'отдыхает'
};

export class Simulation {
  constructor({scenario = 'normal', seed = scenario === 'conflict' ? crypto.getRandomValues(new Uint32Array(1))[0] : 42, schedule, config = {}} = {}) {
    this.cfg = {...defaults, ...config};
    for (const key of ['growth', 'durations', 'weights']) this.cfg[key] = {...defaults[key], ...config[key]};
    this.seed = Number(seed) >>> 0;
    this.random = rng(this.seed);
    this.cfg.random = this.random;
    this.schedule = schedule;
    this.tick = 0;
    this.serial = 0;
    this.events = [];
    const m = this.map = makeMap(this.cfg.width, this.cfg.height);
    this.byId = new Map(m.objects.map(o => [o.id, o]));
    const ids = names.map((_, i) => `s${i + 1}`);
    const budgetOrder = [...ids];
    const budgetRandom = rng(this.seed ^ 0x6d2b79f5);
    for (let i = budgetOrder.length - 1; i > 0; i--) {
      const j = Math.floor(budgetRandom() * (i + 1));
      [budgetOrder[i], budgetOrder[j]] = [budgetOrder[j], budgetOrder[i]];
    }
    const tightBudget = new Set(budgetOrder.slice(0, Math.round(ids.length * this.cfg.tightBudgetShare)));
    this.agents = [];
    ids.forEach((id, i) => {
      const room = `room${1 + Math.floor(i / 2)}`,
            owned = t => m.objects.find(o => o.type === t && o.owner === id).id;
      const a = {
        id,
        name: names[i],
        room,
        bed: owned('bed'),
        desk: owned('desk'),
        table: m.objects.find(o => o.type === 'table' && o.area === room).id,
        status: 'active',
        intent: 'idle',
        action: null,
        inventory: [],
        known: new Map(),
        money: Math.floor(this.cfg.startingMoney * (tightBudget.has(id) ? this.cfg.tightBudgetFactor : 1)),
        income: Math.floor(this.cfg.allowance * (tightBudget.has(id) ? this.cfg.tightBudgetFactor : 1)),
        misses: 0,
        needs: {
          food: .38 + .18 * this.random(),
          rest: .12 + .12 * this.random(),
          social: .2 + .3 * this.random()
        },
        daily_plan: [],
        blocked: 0,
        busy: 0
      };
      Object.assign(
          a, neighbors(m, a, this.byId.get(a.bed)).find(p => !this.agents.some(b => dist(b, p) === 0)));
      this.agents.push(a);
      initMind(a, ids, this.cfg);
    });
    const fridges = m.objects.filter(o => o.type === 'fridge');
    if (scenario === 'conflict') setupConflict(this, fridges);
    for (const [i, a] of this.agents.entries()) {
      if (this.conflict && (this.conflict.victim === a.id || this.conflict.thieves.includes(a.id)))
        continue;
      for (let j = 0; j < (tightBudget.has(a.id) ? 1 : 2); j++) {
        const f = fridges[(i + j) % 2], o = f.items.length < f.capacity ? f : this.byId.get(a.table),
              item = this.food(
                  a.id,
                  o.type === 'table' ? 'snack' :
                      j === 0        ? 'chilled' :
                                       'raw');
        if (canStore(o, item))
          o.items.push(item);
      }
    }
    for (const a of this.agents) {
      this.position(a);
      for (const o of m.objects) {
        a.known.set(o.id, o.items.filter(i => i.owner === a.id).map(i => ({...i})));
      }
      remember(
          a, 'observation', {
            action: 'map',
            channel: 'vision',
            areas: m.areas.map(r => r.id),
            objects: m.objects.map(({id, x, y, area, type}) => ({id, x, y, area, type}))
          },
          0, {source: 'system', text: 'План общежития и расположение мебели'});
      this.plan(a, 0);
    }
  }
  food(owner, kind) {
    return {id: `f${++this.serial}`, owner, kind, ...foods[kind], is_cooked: false};
  }
  position(a) {
    a.area = this.map.tiles[a.y]?.[a.x]?.area ?? 'outside';
    return {x: a.x, y: a.y, area: a.area};
  }
  plan(a, day) {
    a.daily_plan = planFor(a, day, this.schedule, this.cfg.ticksPerHour);
    a.override = null;
    for (const [i, b] of a.daily_plan.entries()) {
      b.block_index = i + 1;
      b.agent_id = a.id;
      b.record = remember(a, 'plan', {...b}, this.tick, {source: 'system', text: `План: ${b.activity}`});
    }
  }
  override(a, activity, reason, block) {
    if (a.override?.reason === reason && a.override.activity === activity)
      return;
    const b = {
      activity,
      reason,
      start_time: this.tick,
      end_time: block?.end_time ?? this.tick + 60,
      agent_id: a.id
    };
    b.record = remember(
        a, 'plan', {...b}, this.tick,
        {derived_from: block?.record ? [block.record.id] : [], text: `${activity}: ${reason}`});
    const previous = a.override ?? block;
    if (previous?.record && !previous.done)
      previous.record.superseded_by = b.record.id;
    if (block?.record)
      (block.record.structured.decomposed_into ??= []).push(b.record.id);
    a.daily_plan.push(b);
    a.override = b;
  }
  log(a, action, target = null, extra = {}) {
    const theft = action === 'take_item' && extra.target_owner && extra.target_owner !== a.id;
    const e = {
      actor: a.id,
      action,
      target,
      tick: this.tick,
      text: `${a.name} ${theft ? 'берёт чужую еду' : verbs[action] ?? action}${target ? ' · ' + target : ''}`,
      location: this.position(a),
      ...extra,
      ...(theft ? {budgetShortfall: a.money < foods.raw.price} : {})
    };
    this.events.push(e);
    return e;
  }
  record(a, type, target, extra = {}) {
    const e = this.log(a, type, target, extra), data = {
      actor_id: a.id,
      action: type,
      target,
      location: e.location,
      outcome: 'success',
      duration_minutes: (extra.duration ?? 1) * 60 / this.cfg.ticksPerHour,
      ...extra
    };
    remember(a, 'action', data, this.tick, {text: e.text});
    for (const b of this.agents) {
      if (a === b || b.status !== 'active' || b.sleeping)
        continue;
      const see = visible(this.map, b, e.location, this.cfg.sight),
            hear = (type === 'talk' || type === 'quarrel') && visible(this.map, b, e.location, this.cfg.hearing);
      for (const channel of [...(see ? ['vision'] : []), ...(hear ? ['hearing'] : [])]) {
        const observation =
            {...data, observer_id: b.id, observed_id: a.id, distance: dist(b, e.location), channel};
        if (channel !== 'hearing')
          delete observation.claims;
        remember(b, 'observation', observation, this.tick, {text: e.text});
      }
    }
  }
  inspect(a) {
    for (const o of this.map.objects)
      if (o.capacity && visible(this.map, a, o, this.cfg.sight)) {
        const seen = a.known.get(o.id);
        (a.lastSeen ??= new Map()).set(o.id, this.tick);
        if (o.type === 'fridge' && !o.items.length && (!a.emptySeen?.has(o.id) || seen?.length)) {
          remember(
              a, 'observation', {
                observed_id: o.id,
                action: 'see',
                result: 'empty',
                channel: 'vision',
                location: this.position(a)
              },
              this.tick, {text: 'Холодильник пуст'});
          (a.emptySeen ??= new Set()).add(o.id);
        }
        a.known.set(o.id, o.items.map(i => ({...i})));
      } else
        a.emptySeen?.delete(o.id);
  }
  utility(a) {
    const {weights: w, durations: d} = this.cfg, n = a.needs,
                                  near = this.map.objects.filter(o => dist(a, o) <= this.cfg.reach),
                                  hand = a.inventory[0];
    const opts = [
      ['idle', .32, near.some(o => o.area === a.room)], ['sleep', n.rest, near.some(o => o.id === a.bed)],
      ['talk', n.social, a.area === 'corridor']
    ];
    if (hand || [...a.known.values()].some(items => items.some(i => i.owner === a.id)))
      opts.push(['eat', n.food, near.some(o => o.id === a.table)]);
    if (a.money >= 3 && a.inventory.length < this.cfg.handCapacity)
      opts.push([
        'go_to_store',
        n.food * (a.known.size && !Array.from(a.known.values()).flat().some(i => i.owner === a.id) ? 1 : .35),
        dist(a, this.map.exit) < 3
      ]);
    if (hand) {
      opts.push(['put_item', .55, near.some(o => canStore(o, hand))]);
      if (hand.requires_cooking)
        opts.push(['cook', .6, near.some(o => o.type === 'stove')]);
    }
    return opts
        .map(
            ([act, need, ctx]) =>
                [act,
                 (w.need * need ** w.k - w.cost * (d[act] ?? 1) + w.context * Number(ctx) +
                  w.inertia * Number(a.intent === act)) *
                     modifier(a, act, act === 'put_item' ? a.desk : null),
                 this.random()])
        .sort((a, b) => b[1] - a[1] || b[2] - a[2])[0][0];
  }
  decide(a) {
    const b = a.daily_plan.find(p => !p.reason && this.tick >= p.start_time && this.tick < p.end_time);
    a.block = b;
    if (a.override?.end_time <= this.tick)
      a.override = null;
    if (a.served)
      return 'eat';
    if (a.needs.rest >= .95)
      this.override(a, 'sleep', 'rest ≥ 0.95', b);
    else if (a.needs.food >= .95)
      this.override(a, 'eat', 'food ≥ 0.95', b);
    else if (a.triggers.length) {
      const t = a.triggers.shift();
      this.override(a, t.activity, t.reason, b);
    } else if (a.busy > 1 || a.blocked > 2) {
      a.blocked = a.busy = 0;
      this.override(a, this.utility(a), 'пересчёт пути', b);
      a.override.end_time = Math.min(a.override.end_time, this.tick + 8);
    }
    if (a.override?.activity === 'eat' || a.override?.activity === 'sleep')
      return a.override.activity;
    if (a.delivery && a.inventory.length) {
      const act = a.inventory[0].requires_cooking && a.protect_food ? 'cook' : 'put_item';
      this.override(a, act, 'возвращение из магазина', b);
      return act;
    }
    if (b?.activity === 'go_to_store' && a.money < 3 && !a.override)
      this.override(a, 'idle', 'нет денег', b);
    if (a.override)
      return a.override.activity;
    if (b && !b.done)
      return b.activity;
    const act = this.utility(a);
    this.override(a, act, 'utility', b);
    if (act === 'idle' || act === 'talk')
      a.override.end_time = Math.min(a.override.end_time, this.tick + 10);
    return act;
  }
  done(a, activity) {
    if (a.override?.activity === activity) {
      a.override.done = true;
      a.override = null;
    } else if (a.block?.activity === activity)
      a.block.done = true;
  }
  cells(a, o, r = this.cfg.reach) {
    if (r === 1)
      return neighbors(this.map, a, o).filter(p => visible(this.map, p, o, 1));
    const out = [];
    for (let y = o.y - r; y <= o.y + r; y++)
      for (let x = o.x - r; x <= o.x + r; x++)
        if (canStand(this.map, a, x, y) && visible(this.map, {x, y}, o, r))
          out.push({x, y});
    return out;
  }
  clearPassage(a) {
    const tile = p => this.map.tiles[p.y][p.x];
    const distance = p => {
      const portal = q => ['door','exit'].includes(tile(q).type);
      return portal(p) ? 0 : neighbors(this.map, a, p).some(portal) ? 1 : 2;
    };
    const current = distance(a);
    if (current === 2) return null;
    const traffic = this.traffic();
    const free = neighbors(this.map, a, a).filter(p => distance(p) > current &&
        !traffic.some(b => b.id !== a.id && dist(p,b) === 0));
    const to = free.find(p => tile(p).area === a.room) ?? free[0];
    return to ? {type:'move', to} : null;
  }
  traffic() {
    return this.agents.flatMap(b => b.action?.to ? [b, {id: b.id, ...b.action.to}] : [b]);
  }
  nav(a, goals) {
    const traffic = this.traffic(), p = route(this.map, a, goals, traffic);
    if (!p?.length) {
      a.blocked++;
      if (a.blocked >= 2) {
        const free =
            neighbors(this.map, a, a).filter(q => !traffic.some(b => b.id !== a.id && dist(q, b) === 0));
        if (free.length)
          return {type: 'move', to: free[Math.floor(this.random() * free.length)], wait: true};
      }
      return {type: 'idle', wait: true};
    }
    return {type: 'move', to: p[0]};
  }
  at(a, o, type, extra = {}) {
    if (!o) {
      a.blocked++;
      return {type: 'idle', wait: true};
    }
    if (visible(this.map, a, o, this.cfg.reach))
      return {type, object: o, ...extra};
    return this.nav(a, this.cells(a, o));
  }
  storage(a, item) {
    const order = (a.protect_food || a.override?.reason?.includes('theft')) ? ['desk', 'table', 'fridge'] :
                                                                              ['fridge', 'table', 'desk'];
    return this.map.objects
        .filter(
            o => (o.type === 'fridge' || o.id === a.table || o.id === a.desk) &&
                canStore({...o, items: a.known.get(o.id) ?? []}, item))
        .sort((x, y) => order.indexOf(x.type) - order.indexOf(y.type) || dist(a, x) - dist(a, y))[0];
  }
  choose(a, act) {
    const m = this.map, hand = a.inventory[0], nearest = os => os.sort((x, y) => dist(a, x) - dist(a, y))[0],
          find = t => nearest(m.objects.filter(o => o.type === t));
    if (act === 'sleep')
      return this.at(a, this.byId.get(a.bed), 'sleep');
    if (act === 'cook' && hand?.requires_cooking)
      return this.at(a, find('stove'), 'cook', {item: hand.id});
    if (act === 'put_item' && hand)
      return this.at(a, this.storage(a, hand), 'put_item', {item: hand.id});
    if (act === 'put_item' && !hand) {
      const stock = [...a.known].flatMap(
          ([id, items]) => items.filter(i => i.owner === a.id && (i.desk || i.is_cooked) && id !== a.desk)
                               .map(item => ({o: this.byId.get(id), item})));
      if (stock.length)
        return this.at(a, stock[0].o, 'take_item', {item: stock[0].item.id});
      this.done(a, act);
    }
    if (act === 'eat') {
      if (a.served)
        return this.at(a, this.byId.get(a.served.table), 'eat', {item: a.served.item});
      if (hand) {
        if (hand.requires_cooking)
          return this.choose(a, 'cook');
        let o = this.byId.get(a.table);
        if (visible(m, a, o, this.cfg.sight) &&
            (o.servedBy || this.locked.has(o.id) || o.items.length >= o.capacity) && a.needs.food >= .80)
          o = this.byId.get(a.desk);
        return this.at(a, o, 'put_item', {item: hand.id, serve: true});
      }
      const stock =
          [...a.known]
              .flatMap(
                  ([id, items]) => items.filter(i => !i.servedBy).map(item => ({o: this.byId.get(id), item})))
              .filter(({o}) => o.area === a.room || !o.area.startsWith('room'));
      const own = stock.filter(s => s.item.owner === a.id),
            options = own.length ? own :
          a.needs.food >= .95    ? stock :
                                   [];
      options.sort((x, y) => dist(a, x.o) - dist(a, y.o));
      if (options.length)
        return this.at(a, options[0].o, 'take_item', {item: options[0].item.id});
      if (a.needs.food >= .95) {
        const probes = m.objects.filter(o => (o.type === 'fridge' || o.id === a.table || o.id === a.desk) &&
            this.tick - (a.lastSeen?.get(o.id) ?? -Infinity) > this.cfg.ticksPerHour);
        const traffic = this.traffic();
        const path = probes.map(o => route(m, a, this.cells(a, o), traffic))
            .filter(p => p?.length).sort((a,b) => a.length - b.length)[0];
        if (path)
          return {type:'move', to:path[0]};
        if (a.money < foods.raw.price)
          return {type:'idle', wait:true}; // Stay hungry and reconsider when the world changes.
      }
      if (a.money >= foods.raw.price)
        return this.choose(a, 'go_to_store');
      this.done(a, 'eat');
    }
    if (act === 'go_to_store' || act === 'go_to_class') {
      if (act === 'go_to_store' && (a.inventory.length >= this.cfg.handCapacity || a.money < 3)) {
        if (hand)
          return this.choose(a, 'put_item');
        return {type: 'idle'};
      }
      if (dist(a, m.exit) === 0)
        return {type: act};
      return this.nav(a, [m.exit]);
    }
    if (act === 'talk' || act === 'socialize') {
      if (!a.override && a.block?.location === 'corridor' && a.area !== 'corridor')
        return this.nav(a, this.hallCells(a));
      const affinity = b => (1 + .5 * a.trust[b.id]) * modifier(a, 'talk', b.id);
      const others = this.agents
                         .filter(
                             b => b !== a && b.status === 'active' && !b.action && !b.partner &&
                                 visible(m, a, b, this.cfg.sight))
                         .sort((x, y) => affinity(y) - affinity(x) || dist(a, x) - dist(a, y));
      const b = others[0];
      if (b) {
        if (visible(m, a, b, this.cfg.talkRadius))
          return {type: 'talk', other: b};
        return this.nav(a, this.cells(a, b, this.cfg.talkRadius));
      }
      if (a.area !== 'corridor')
        return this.nav(a, this.hallCells(a));
    }
    if (act === 'idle' && a.area !== a.room)
      return this.nav(a, this.cells(a, this.byId.get(a.desk)));
    return {type: 'idle'};
  }
  encounter(a) {
    const available = b => b.status === 'active' && !b.sleeping && !b.action && !b.partner &&
        !b.served && Math.max(b.needs.rest, b.needs.food) < .95;
    if (!available(a)) return null;
    this.nextDispute ??= new Map();
    for (const b of this.agents) {
      if (a === b || !available(b) || Math.min(a.trust[b.id], b.trust[a.id]) > this.cfg.quarrelTrust ||
          !visible(this.map, a, b, this.cfg.talkRadius)) continue;
      const pair = [a.id, b.id].sort().join(':');
      if (this.tick < (this.nextDispute.get(pair) ?? 0)) continue;
      // One chance per pair, not a new roll for each participant on every tick.
      this.nextDispute.set(pair, this.tick + this.cfg.quarrelCooldown);
      if (this.random() < this.cfg.quarrelChance) return {type: 'quarrel', other: b};
    }
    return null;
  }
  hallCells(a) {
    const out = [];
    for (let y = 0; y < this.map.height; y++)
      for (let x = 0; x < this.map.width; x++)
        if (this.map.tiles[y][x].area === 'corridor' && canStand(this.map, a, x, y))
          out.push({x, y});
    return out;
  }
  begin(a, p) {
    const {type, object: o, other: b} = p, c = this.cfg;
    if (o && (this.locked.has(o.id) || (o.servedBy && o.servedBy !== a.id))) {
      a.busy++;
      return;
    }
    if (type === 'take_item') {
      const i = o.items.find(i => i.id === p.item);
      if (!i || i.servedBy || a.inventory.length >= c.handCapacity ||
          (i.owner !== a.id &&
           (a.needs.food < .95 || [...a.known.values()].flat().some(i => i.owner === a.id)))) {
        a.blocked++;
        return;
      }
    }
    if (type === 'put_item' &&
        (!a.inventory.some(i => i.id === p.item) ||
         (p.serve ? o.items.length >= o.capacity : !canStore(o, a.inventory.find(i => i.id === p.item))))) {
      a.busy++;
      return;
    }
    if ((type === 'talk' || type === 'quarrel') &&
        (b.partner || b.action || b.status !== 'active' || !visible(this.map, a, b, c.talkRadius))) {
      a.busy++;
      return;
    }
    if (type === 'move' && this.traffic().some(b => b.id !== a.id && b.x === p.to.x && b.y === p.to.y)) {
      a.blocked++;
      return;
    }
    if (type === 'go_to_class' || type === 'go_to_store') {
      const lesson = a.daily_plan.find(
          v => v.activity === 'go_to_class' && this.tick >= v.start_time && this.tick < v.end_time);
      if (type === 'go_to_class' && !lesson)
        return;
      let duration = type === 'go_to_store' ? c.durations.go_to_store : lesson.end_time - lesson.start_time;
      if (type === 'go_to_class') {
        lesson.attended = true;
        lesson.done = true;
      } else {
        a.purchase = [];
        while (a.inventory.length + a.purchase.length < c.handCapacity) {
          const kinds = Object.keys(foods).filter(k => foods[k].price <= a.money);
          if (!kinds.length)
            break;
          const weighted = kinds.flatMap(
              k =>
                  Array(
                      a.protect_food ? 1 + 2 * Number(!foods[k].requires_cooking) + Number(foods[k].desk) : 1)
                      .fill(k));
          const item = this.food(a.id, weighted[Math.floor(this.random() * weighted.length)]);
          a.money -= item.price;
          a.purchase.push(item);
        }
        if (!a.purchase.length)
          return;
        this.done(a, type);
      }
      this.record(a, type, 'exit', {duration});
      a.status = type === 'go_to_store' ? 'store' : 'class';
      a.x = a.y = -1;
      this.position(a);
      a.returnAt = this.tick + duration;
      return;
    }
    if (!p.wait) {
      a.blocked = 0;
      a.busy = 0;
    }
    if (o)
      this.locked.add(o.id);
    if (b)
      b.partner = a.id;
    a.action = {...p, left: c.durations[type] ?? 1, duration: c.durations[type] ?? 1};
    if (type === 'sleep')
      a.sleeping = true;
    this.advance(a);
  }
  advance(a) {
    const p = a.action, {type, object: o, other: b} = p;
    if (type === 'sleep') {
      a.sleeping = true;
      a.needs.rest = Math.max(0, a.needs.rest - this.cfg.sleepRecovery);
    }
    if (--p.left > 0)
      return;
    let i = a.inventory.find(i => i.id === p.item);
    let target = p.item ?? o?.id ?? b?.id ?? null;
    if (type === 'move') {
      Object.assign(a, p.to);
      target = this.position(a).area;
    }
    if (type === 'take_item') {
      i = o.items.splice(o.items.findIndex(i => i.id === p.item), 1)[0];
      a.inventory.push(i);
    }
    if (type === 'put_item') {
      a.inventory.splice(a.inventory.indexOf(i), 1);
      o.items.push(i);
      if (p.serve) {
        i.servedBy = a.id;
        o.servedBy = a.id;
        a.served = {table: o.id, item: i.id};
      } else {
        a.delivery = a.inventory.length > 0;
        this.done(a, 'put_item');
      }
    }
    if (type === 'cook') {
      i.is_cooked = true;
      i.requires_cooking = false;
      i.desk = true;
      this.done(a, 'cook');
    }
    if (type === 'eat') {
      i = o.items.splice(o.items.findIndex(i => i.id === p.item), 1)[0];
      a.needs.food = Math.max(0, a.needs.food - i.satiety);
      delete o.servedBy;
      a.served = null;
      a.delivery = Boolean(a.delivery && a.inventory.length);
      this.done(a, 'eat');
    }
    if ((type === 'talk' || type === 'quarrel') && b) {
      const claims = type === 'quarrel' ? [] : [
        converse(a, b, this.tick, this.cfg), converse(b, a, this.tick, this.cfg)
      ].filter(Boolean).map(r => r.structured.claim);
      p.conversation = claims;
      remember(
          b, 'action', {
            action: type,
            target: a.id,
            location: this.position(b),
            claims,
            outcome: 'success',
            duration_minutes: p.duration * 60 / this.cfg.ticksPerHour
          },
          this.tick, {text: `${b.name} ${type === 'talk' ? 'беседует' : 'спорит'} · ${a.name}`});
      b.partner = null;
      if (type === 'talk') {
        for (const v of [a, b]) v.needs.social = Math.max(0, v.needs.social - this.cfg.talkRecovery);
        this.done(a, 'talk');
      }
    }
    if (type === 'sleep' && a.needs.rest < .05)
      this.done(a, 'sleep');
    if (o)
      a.known.set(o.id, o.items.map(v => ({...v})));
    this.record(a, type, target, {
      duration: p.duration,
      ...(p.conversation ? {claims: p.conversation} : {}),
      ...(i ? {target_owner: i.owner, object_id: o?.id} : {})
    });
    a.action = null;
  }
  retire(a, status) {
    if (a.action?.other)
      a.action.other.partner = null;
    if (a.partner) {
      const p = this.agents.find(v => v.id === a.partner);
      if (p)
        p.action = null;
      a.partner = null;
    }
    if (a.served) {
      const o = this.byId.get(a.served.table);
      delete o.servedBy;
      const i = o.items.find(i => i.id === a.served.item);
      if (i)
        delete i.servedBy;
    }
    a.retiredAt = this.tick;
    a.retiredReason = status === 'expelled' ? 'Пропуски занятий' : 'Предельная усталость';
    this.log(a, status, null, {reason: a.retiredReason});
    a.status = status;
    a.x = a.y = -1;
    this.position(a);
    a.action = null;
  }
  step() {
    this.tick++;
    const c = this.cfg, day = Math.floor(this.tick / (24 * c.ticksPerHour));
    this.locked = new Set();
    for (const a of this.agents) {
      if (retired(a))
        continue;
      a.sleeping = a.action?.type === 'sleep';
      for (const n of Object.keys(a.needs)) a.needs[n] = Math.min(1, a.needs[n] + c.growth[n]);
      if (a.needs.rest >= 1) {
        this.retire(a, 'death');
        continue;
      }
      for (const b of a.daily_plan)
        if (b.activity === 'go_to_class' && !b.attended && !b.missed && this.tick >= b.end_time) {
          a.misses++;
          b.missed = true;
          this.log(a, 'miss');
        }
      if (a.misses >= c.expulsion) {
        this.retire(a, 'expelled');
        continue;
      }
      if (this.tick % (24 * c.ticksPerHour) === 0) {
        this.plan(a, day);
        if (day % c.allowanceDays === 0)
          a.money += a.income;
      }
      if (a.action?.object)
        this.locked.add(a.action.object.id);
    }
    // Decide on the same pre-action world; arbitrate shared cells and furniture by urgency.
    const order = this.agents.filter(a => !retired(a))
                      .map(a => {
                        if (a.status === 'active' && !a.action && !a.partner) {
                          this.inspect(a);
                          a.intent = this.decide(a);
                        }
                        const need = a.intent === 'sleep' ? a.needs.rest :
                            a.intent === 'talk'           ? a.needs.social :
                            a.intent === 'idle'           ? 0 :
                                                            a.needs.food;
                        const priority = c.weights.need * need ** c.weights.k -
                            c.weights.cost * (c.durations[a.intent] ?? 1);
                        return {a, p: priority, tie: this.random()};
                      })
                      .sort((a, b) => b.p - a.p || b.tie - a.tie);
    for (const {a} of order) {
      if (a.status !== 'active') {
        const p = this.map.exit;
        if (this.tick >= a.returnAt && !this.traffic().some(b => b.x === p.x && b.y === p.y)) {
          a.status = 'active';
          Object.assign(a, p);
          if (a.purchase) {
            a.inventory.push(...a.purchase);
            a.purchase = null;
            a.delivery = true;
          }
          this.record(a, 'return', 'exit');
        }
        continue;
      }
      if (a.action) {
        this.advance(a);
        continue;
      }
      if (a.partner)
        continue;
      let next = this.encounter(a) ?? this.choose(a, a.intent);
      if (next.type === 'idle') next = this.clearPassage(a) ?? next;
      this.begin(a, next);
    }
    for (const {a} of order)
      if (a.status === 'active')
        reflect(a, this.tick, c);
    return this;
  }
}
