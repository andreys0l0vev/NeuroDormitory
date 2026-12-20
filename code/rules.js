export const defaults = {
  width: 40,
  height: 20,
  ticksPerHour: 60,
  startHour: 8,
  rejectionThreshold: -.3,
  immediateTheftReflection: true,
  deltaSteal: .65,
  deltaWitness: .4,
  deltaRumor: .25,
  deltaLie: .35,
  sight: 5,
  hearing: 3,
  talkRadius: 1,
  reach: 1,
  growth: {food: .00056, rest: .00067, social: .00095},
  sleepRecovery: .004,
  talkRecovery: .16,
  quarrelTrust: -.6,
  quarrelChance: .3,
  quarrelCooldown: 30,
  durations:
      {move: 1, take_item: 2, put_item: 2, cook: 8, eat: 7, sleep: 12, talk: 5, quarrel: 8, idle: 5, go_to_store: 24},
  handCapacity: 1,
  expulsion: 9,
  startingMoney: 5,
  allowance: 7,
  allowanceDays: 1,
  tightBudgetShare: .3,
  tightBudgetFactor: .35,
  initialTrust: 0,
  weights: {need: 1, cost: .003, context: .12, inertia: .08, k: 2.5}
};
export const foods = {
  raw: {price: 3, satiety: .68, requires_cooking: true, desk: false},
  chilled: {price: 4, satiety: .56, requires_cooking: false, desk: false},
  snack: {price: 6, satiety: .42, requires_cooking: false, desk: true}
};
export function rng(seed) {
  let n = Number(seed) >>> 0;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}
const template = [
  [8, 9, 'eat'], [9, 10, 'idle'], [10, 12, 'idle'], [12, 13, 'eat'], [13, 17, 'go_to_store'], [17, 18, 'eat'],
  [18, 20, 'talk'], [20, 22, 'idle'], [22, 23, 'idle'], [23, 32, 'sleep']
];
export function planFor(a, day, schedule, h) {
  const classes = (schedule?.weekdays ?? [0, 1, 2, 3, 4]).includes(day % 7) ?
      (schedule?.groups?.[schedule.students?.[a.id]] ?? [[10, 12]]) :
      [];
  const cuts = [...new Set([...template, ...classes].flatMap(([s, e]) => [s, e]))].sort((x, y) => x - y);
  return cuts.slice(0, -1)
      .map((s, i) => {
        const lesson = classes.find(([start, end]) => s >= start && s < end),
              activity = lesson ? 'go_to_class' : template.find(([start, end]) => s >= start && s < end)[2];
        return {
          start_time: (day * 24 + s - 8) * h,
          end_time: (day * 24 + cuts[i + 1] - 8) * h,
          activity,
          location: activity.startsWith('go_to_') ? 'exit' :
              activity === 'talk'                 ? 'corridor' :
                                                    a.room,
          location_object: activity === 'eat' ? a.table :
              activity === 'sleep'            ? a.bed :
                                                null
        };
      })
      .reduce((out, b) => {
        const prev = out.at(-1);
        if (prev && prev.activity === 'go_to_class' && b.activity === prev.activity &&
            classes.some(
                ([s, e]) =>
                    prev.start_time === (day * 24 + s - 8) * h && b.end_time <= (day * 24 + e - 8) * h))
          prev.end_time = b.end_time;
        else
          out.push(b);
        return out;
      }, []);
}
export function canStore(o, item) {
  return o.items.length < o.capacity &&
      (o.type === 'fridge' || (['desk', 'table'].includes(o.type) && (item.desk || item.is_cooked)));
}
