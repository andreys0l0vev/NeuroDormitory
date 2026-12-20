const defaults = {
  initialTrust: 0, rejectionThreshold: 0.3, deltaTruth: 0.1, deltaLie: 0.2, deltaSteal: 0.2,
  ticksPerHour: 60, reflectionHour: 22, reflectionThreshold: 30, reflectionWindow: 100,
  repeatedTheftDays: 3, decay: 0.995, alphaRec: 1, alphaImp: 1, alphaRel: 1,
};
const state = new WeakMap();
const clamp = n => Math.min(1, Math.max(-1, n));
const unique = values => [...new Set(values.filter(v => v != null))];
const active = r => !r.rejected && r.superseded_by == null;
const actor = s => s.observed_id ?? s.actor_id;
const seen = r => r.type === 'observation' && r.source === 'self' && r.structured.channel === 'vision';
const took = r => seen(r) && r.structured.action === 'take_item' &&
  r.structured.outcome !== 'failed' && actor(r.structured) != null && r.structured.target_owner != null &&
  actor(r.structured) !== r.structured.target_owner;
function objectKind(target, kind) {
  const id = target?.type ?? target?.id ?? target;
  const names = kind === 'writing_desk' ? ['writing_desk', 'desk'] : [kind];
  return typeof id === 'string' && names.some(name => id === name || id.startsWith(name + '_') || id.endsWith('-' + name));
}
const empty = r => seen(r) && r.structured.result === 'empty' &&
  objectKind(r.structured.target ?? r.structured.observed_id, 'fridge');
const granted = (records, s) => records.some(r => active(r) && (seen(r) || r.type === 'action') &&
  r.structured.action === 'give_item' && r.structured.target === s.target && r.structured.outcome !== 'failed' &&
  (actor(r.structured) === s.target_owner || actor(r.structured) === actor(s)) &&
  (r.structured.recipient_id == null || [s.target_owner, actor(s)].includes(r.structured.recipient_id)));

export function initMind(a, ids = [], cfg = {}) {
  const config = { ...defaults, ...cfg };
  if (!(config.ticksPerHour > 0)) throw new RangeError('ticksPerHour must be positive');
  a.memory = [];
  a.trust = Object.fromEntries([...ids].filter(id => id !== a.id).map(id => [id, clamp(config.initialTrust)]));
  a.protect_food = false;
  a.triggers = [];
  state.set(a, { config, reflected: 0, day: -1, conclusions: [], statements: [], shortages: [], claims: [], byTarget: new Map() });
  return a;
}

function trust(a, id, cfg) {
  return Object.hasOwn(a.trust, id) ? a.trust[id] : clamp(cfg.initialTrust);
}

function adjust(a, id, delta, reason, evidence, tick, cfg) {
  if (id === a.id) return;
  const before = trust(a, id, cfg), after = clamp(before + delta);
  if (after === before) return;
  Object.defineProperty(a.trust, id, { value: after, writable: true, enumerable: true, configurable: true });
  remember(a, 'action', { action: 'trust_change', target: id, before, after, reason, evidence_id: evidence }, tick);
}

function importance(type, s, text) {
  if (type === 'plan') return 5;
  const words = `${text ?? ''} ${s.action ?? ''} ${s.claim ?? ''} ${s.insight ?? ''}`.toLowerCase();
  const patterns = [[/украл|\b(stole|stolen|steal|thief)\b/u, 9], [/обманул|\b(lied|lie)\b/u, 8],
    [/сказал|\b(said|told)\b/u, 5], [/увидел|услышал|\b(saw|see|heard|hear)\b/u, 4],
    [/поел|\b(ate|eat)\b/u, 3], [/поспал|\b(slept|sleep)\b/u, 2], [/пошёл|\b(went|move)\b/u, 1]];
  return Math.max(type === 'conclusion' || s.topic === 'theft' ? 8 : 1, patterns.find(([p]) => p.test(words))?.[1] ?? 3);
}

function verdict(a, claim) {
  if (claim.topic !== 'theft') return 'unknown';
  if (claim.target == null) return 'unknown';
  const records = state.get(a).byTarget.get(claim.target) ?? [];
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i], s = r.structured;
    if (!active(r)) continue;
    if (took(r)) return actor(s) === claim.culprit && !granted(records, s) ? 'truth' : 'lie';
    if (r.type === 'observation' && s.action === 'give_item' && actor(s) === claim.target_owner &&
        (s.recipient_id == null || s.recipient_id === claim.culprit)) return 'lie';
    if (r.type === 'conclusion' && s.rule_id === 'theft_culprit') return s.culprit === claim.culprit ? 'truth' : 'lie';
  }
  return 'unknown';
}

export function remember(a, type, structured, tick, options = {}) {
  const st = state.get(a), s = structuredClone(structured), cfg = { ...st.config, ...options.config };
  let source = 'self', confidence = 1, entities = [], bases = options.derivedFrom ?? options.derived_from ?? [];
  let rejected = false, text = options.text ?? null;
  switch (type) {
    case 'observation':
      s.observer_id ??= a.id;
      s.channel ??= 'vision';
      if (s.channel === 'hearing') { source = 'overheard'; confidence = 0.8; }
      else source = options.source ?? source;
      entities = [s.observed_id, s.target];
      break;
    case 'action': s.actor_id ??= a.id; entities = [s.target]; break;
    case 'plan': s.agent_id ??= a.id; source = options.source ?? source; break;
    case 'statement': {
      const previous = st.statements.find(r => r.source_agent_id === s.speaker_id &&
        (r.structured.original_event_id === s.original_event_id || (s.claim != null && r.structured.claim === s.claim)));
      if (previous) return previous;
      if (s.original_event_id == null || s.speaker_id == null) throw new TypeError('statement requires origin and speaker');
      s.listener_id = a.id;
      source = 'agent'; confidence = trust(a, s.speaker_id, cfg); s.received_confidence = confidence;
      rejected = confidence < cfg.rejectionThreshold;
      if (!rejected && typeof cfg.random === 'function') {
        s.acceptance_probability = 0.15 + 0.7 * (confidence + 1) / 2;
        s.acceptance_draw = cfg.random();
        rejected = s.acceptance_draw >= s.acceptance_probability;
      }
      bases = [s.original_event_id]; entities = [s.speaker_id, s.claim_target ?? s.culprit ?? s.target]; text ??= s.claim;
      break;
    }
    case 'conclusion': {
      s.agent_id = a.id; bases = s.evidence_ids ?? bases;
      if (!bases.length) throw new TypeError('conclusion requires evidence');
      s.evidence_ids = [...bases]; confidence = s.confidence ?? options.confidence ?? 1;
      s.confidence = confidence; text ??= s.insight;
      const ids = new Set(bases); entities = a.memory.filter(r => ids.has(r.id)).flatMap(r => r.related_entities);
      break;
    }
    default: throw new TypeError(`Unknown memory type: ${type}`);
  }
  const minimum = type === 'conclusion' || (type === 'statement' && s.topic === 'theft') ? 8 : 1;
  const estimated = importance(type, s, text);
  const rating = type === 'plan' ? 5 : Math.min(10, Math.max(minimum, options.importance ?? estimated));
  const r = { id: `${a.id}:${a.memory.length + 1}`, agent_id: a.id, type, text, structured: s,
    timestamp: tick, last_accessed: tick, access_count: 0, source, source_agent_id: s.speaker_id ?? null,
    confidence, importance: rating, related_entities: unique(entities), derived_from: [...bases],
    rejected, superseded_by: null };
  a.memory.push(r);
  if (type === 'statement') st.statements.push(r);
  if (type === 'conclusion') st.conclusions.push(r);
  if (empty(r)) st.shortages.push(r);
  const shareable = took(r) || (type === 'conclusion' && s.rule_id === 'theft_culprit');
  if (shareable) st.claims.push(r);
  if (shareable || ((seen(r) || type === 'action') && s.action === 'give_item')) {
    if (!st.byTarget.has(s.target)) st.byTarget.set(s.target, []);
    st.byTarget.get(s.target).push(r);
  }
  if (type === 'statement' && !rejected) {
    const result = verdict(a, s); s.evaluation = result;
    if (result !== 'unknown') adjust(a, s.speaker_id, result === 'truth' ? cfg.deltaTruth : -cfg.deltaLie, result, r.id, tick, cfg);
    if (r.importance >= 8) a.triggers.push({ activity: 'talk', reason: 'important_statement' });
  }
  return r;
}

// One speaking turn. Only firsthand theft beliefs may be shared, never a received rumor.
export function converse(a, b, tick, cfg = {}) {
  const { claims, byTarget } = state.get(a);
  for (let i = claims.length - 1; i >= 0; i--) {
    const r = claims[i], s = r.structured;
    if (!active(r) || (took(r) && granted(byTarget.get(s.target), s))) continue;
    const culprit = s.culprit ?? actor(s);
    return remember(b, 'statement', { speaker_id: a.id, original_event_id: r.id, topic: 'theft',
      culprit, claim_target: culprit, target: s.target, target_owner: s.target_owner,
      claim: `${culprit} украл ${s.target ?? 'еду'}`, location: a.position ??
        (a.x != null && a.y != null ? { x: a.x, y: a.y, area: a.area } : null) }, tick, { config: cfg });
  }
  return null;
}

export function reflect(a, tick, cfg = {}) {
  const st = state.get(a); cfg = { ...st.config, ...cfg };
  const hour = Math.floor(tick / cfg.ticksPerHour) + (cfg.startHour ?? 0);
  const day = Math.floor(hour / 24);
  const daily = hour % 24 === cfg.reflectionHour && st.day !== day;
  const fresh = a.memory.slice(Math.max(st.reflected, a.memory.length - cfg.reflectionWindow));
  const urgent = cfg.immediateTheftReflection && fresh.some(r => active(r) && (
    took(r) || (r.type === 'statement' && r.structured.topic === 'theft')
  ));
  if (!daily && !urgent && fresh.reduce((sum, r) => sum + (active(r) ? r.importance : 0), 0) <= cfg.reflectionThreshold) return [];
  if (daily) st.day = day;
  const recent = a.memory.slice(-100).filter(active), created = [];
  const witnessed = recent.filter(r => took(r) && !granted(recent, r.structured));
  const thefts = witnessed.filter(r => r.structured.target_owner === a.id);
  function conclude(rule_id, culprit, evidence, insight, confidence, questions) {
    const old = st.conclusions.find(r => active(r) && r.structured.rule_id === rule_id && r.structured.culprit === culprit);
    const unseen = evidence.filter(r => !old?.derived_from.includes(r.id));
    if (!unseen.length) return;
    const { target, target_owner } = evidence[0].structured;
    const r = old ?? remember(a, 'conclusion', { rule_id, culprit, target, target_owner, insight, confidence,
      evidence_ids: evidence.map(e => e.id), trigger_questions: questions }, tick);
    if (old) {
      old.derived_from.push(...unseen.map(e => e.id)); old.structured.evidence_ids = [...old.derived_from];
      old.related_entities = unique([...old.related_entities, ...unseen.flatMap(e => e.related_entities)]);
    } else created.push(r);
    if (rule_id === 'theft_culprit' || rule_id === 'theft_witness' || (rule_id === 'theft_from_statement' && !old)) {
      const penalty = rule_id === 'theft_culprit' ? cfg.deltaSteal :
        rule_id === 'theft_witness' ? cfg.deltaWitness : (cfg.deltaRumor ?? cfg.deltaSteal);
      for (const e of unseen) adjust(a, culprit, -penalty, rule_id, e.id, tick, cfg);
    }
    if (!old && rule_id === 'theft_culprit') a.triggers.push({ activity: 'put_item', reason: rule_id });
    if (rule_id === 'repeated_theft') a.protect_food = true;
  }
  for (const culprit of unique(thefts.map(r => actor(r.structured)))) {
    conclude('theft_culprit', culprit, thefts.filter(r => actor(r.structured) === culprit),
      `Студент ${culprit} украл мою еду. Больше не буду доверять ему продукты.`, 0.9, ['Кто украл еду?', 'Кому можно доверить продукты?']);
  }
  if (cfg.deltaWitness > 0) {
    const others = witnessed.filter(r => r.structured.target_owner !== a.id);
    for (const culprit of unique(others.map(r => actor(r.structured)))) {
      conclude('theft_witness', culprit, others.filter(r => actor(r.structured) === culprit),
        `Я видел, как студент ${culprit} украл чужую еду.`, 0.9, ['Кто взял чужую еду?']);
    }
  }
  for (const r of recent.filter(r => r.type === 'statement' && r.structured.topic === 'theft')) {
    const { culprit, target } = r.structured;
    if (culprit == null || recent.some(e => took(e) && e.structured.target === target) || verdict(a, r.structured) === 'lie') continue;
    conclude('theft_from_statement', culprit, [r], `По словам ${r.source_agent_id}, студент ${culprit}, возможно, украл еду.`,
      trust(a, r.source_agent_id, cfg), ['Кто украл еду?']);
  }
  const shortages = recent.filter(empty);
  if (shortages.length >= 2) conclude('food_shortage', null, shortages, 'Еда пропадает. Нужно лучше следить за своими запасами.', 0.7, ['Куда делась моя еда?']);
  const cutoff = tick - cfg.repeatedTheftDays * 24 * cfg.ticksPerHour;
  const prior = recent.filter(r => r.type === 'conclusion' && r.structured.rule_id === 'theft_culprit' && r.timestamp >= cutoff);
  const episodes = thefts.filter(r => r.timestamp >= cutoff);
  if (episodes.length >= 2 || prior.length >= 2) conclude('repeated_theft', null, episodes.length >= 2 ? episodes : prior,
    'Еда снова пропала. Буду готовить сразу или покупать продукты, которые можно хранить без холодильника.', 0.85, ['Как мне защитить свои запасы?']);
  st.reflected = a.memory.length;
  return created;
}

function terms(text) {
  const counts = new Map();
  for (const word of text.toLowerCase().trim().split(/\s+/u).filter(Boolean)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

export function search(a, query, tick, k = 5) {
  const records = a.memory.filter(active);
  if (!records.length || k <= 0) return [];
  const cfg = state.get(a).config, df = new Map();
  const docs = records.map(r => terms(r.text ?? Object.values(r.structured).filter(v => typeof v === 'string').join(' ')));
  for (const d of docs) for (const t of d.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const idf = t => 1 + Math.log((1 + docs.length) / (1 + (df.get(t) ?? 0)));
  const norm = d => Math.hypot(...Array.from(d, ([t, n]) => n * idf(t)));
  const q = terms(query), qnorm = norm(q);
  const rows = records.map((r, i) => {
    const d = docs[i]; let dot = 0;
    for (const [t, n] of q) dot += n * (d.get(t) ?? 0) * idf(t) ** 2;
    return { r, values: [cfg.decay ** (Math.max(0, tick - r.last_accessed) / cfg.ticksPerHour), r.importance, dot / (norm(d) * qnorm || 1)] };
  });
  const weights = [cfg.alphaRec, cfg.alphaImp, cfg.alphaRel];
  for (const [i, weight] of weights.entries()) {
    let min = Infinity, max = -Infinity;
    for (const { values } of rows) { min = Math.min(min, values[i]); max = Math.max(max, values[i]); }
    for (const row of rows) row.score = (row.score ?? 0) + (min === max ? 0 : weight * (row.values[i] - min) / (max - min));
  }
  return rows.sort((l, r) => r.score - l.score || r.r.timestamp - l.r.timestamp).slice(0, k).map(({ r }) => {
    r.last_accessed = tick; r.access_count++; return r;
  });
}

export function modifier(a, activity, target) {
  const { conclusions, statements, shortages } = state.get(a);
  const hasConclusion = (rule, culprit) => conclusions.some(r => active(r) && r.structured.rule_id === rule &&
    (culprit === undefined || r.structured.culprit === culprit));
  if (activity === 'talk') {
    let rejected = false, accepted = false, other = false;
    for (const r of statements) {
      if (r.superseded_by != null || r.structured.topic !== 'theft') continue;
      if (r.source_agent_id !== target) other ||= !r.rejected;
      else if (r.rejected) rejected = true;
      else accepted = true;
      if (accepted && rejected && other) break;
    }
    return (target != null && hasConclusion('theft_culprit', target) ? 0.3 : 1) * (rejected ? 0.3 : 1) *
      (accepted ? 0.5 : 1) * (other ? 1.5 : 1);
  }
  if (activity === 'put_item' && objectKind(target, 'writing_desk'))
    return (hasConclusion('theft_culprit') ? 2 : 1) * (hasConclusion('repeated_theft') ? 2 : 1);
  if (activity === 'cook') return hasConclusion('repeated_theft') ? 1.5 : 1;
  if (activity === 'go_to_store' || (activity === 'eat' && objectKind(target, 'fridge'))) {
    let count = 0;
    for (const r of shortages) if (active(r) && ++count === 2) break;
    if (activity === 'eat') return count >= 2 ? 0.3 : 1;
    return (hasConclusion('repeated_theft') ? 1.5 : 1) * (count >= 2 ? 1.5 : 1);
  }
  return 1;
}
