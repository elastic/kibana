/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ENVIRONMENT_MARKERS,
  NOISE_WORDS,
  exactMatchReason,
  isGenericName,
  isSignificantToken,
  normalizeEntityName,
  type NormalizedEntityName,
} from '../../common/ownership';

/**
 * Which records name the same thing, in two strict tiers, without comparing every pair:
 *
 * - exact: the same key after normalising (case, separators, org prefix, environment markers,
 *   noise words), or the same words run together ("check-out" and "checkout"). Same thing, high
 *   confidence. A name of only generic words ("api", "web") never matches this way.
 * - likely: a "Same as?" for a person. Kept only at MIN_LIKELY_SCORE or more, and only by:
 *   - the same words in another order (Jaccard of the words 0.9 or more, one specific word shared);
 *   - one letter apart, on names of 8 or more letters with the same number of words (not a digit);
 *   - services only: one name is the other plus one qualifier word ("api", "gateway", "ui"...) or
 *     environment words, when the two come from DIFFERENT sources (a repo and a PagerDuty service)
 *     and the shorter name is specific enough (2 specific words, or 8 letters). Never between two
 *     records of one source, and never when the extra part is another specific word: "Cloud" and
 *     "Cloud Security Posture" are two things.
 *   Teams never match on one name holding the other: "Cloud" and "Cloud UI" are two teams.
 *
 * Candidates come from an index by specific word and by one-letter deletion, so 1,500 records
 * cost about linear time; each record keeps its 5 best likely matches and a run at most 300.
 */

export interface MatchEntity {
  id: string;
  /** The record's names: its own, then aliases and telemetry names. */
  names: string[];
  /** The systems it was found in (`github`, `pagerduty`, `elasticsearch`...); empty when unknown. */
  sources?: readonly string[];
}

export interface MatchPair {
  a: string;
  b: string;
  tier: 'exact' | 'likely';
  score: number;
  reason: string;
}

/** Teams match only by the strictest rules; services may also match one name holding the other. */
export type MatchKind = 'team' | 'service';

export interface MatchOptions {
  kind?: MatchKind;
  maxPerEntity?: number;
  maxTotal?: number;
  /** Pairs that may never match (e.g. two names that are both only seen in the data). */
  canPair?: (a: string, b: string) => boolean;
}

export const MAX_LIKELY_PER_ENTITY = 5;
export const MAX_LIKELY_PER_RUN = 300;
/** No "Same as?" below this score, whatever the rule. */
export const MIN_LIKELY_SCORE = 0.85;
/** Words shared, over all words: 0.9 means the same words, maybe in another order. */
export const LIKELY_JACCARD = 0.9;
/** A one-letter difference only counts on names this long (letters, separators left out). */
export const MIN_EDIT_LENGTH = 8;
/** The shorter name of a service held in a longer one: this long, or 2 specific words. */
export const MIN_AFFIX_LENGTH = 8;
/** The one extra word a service name may carry and still be the same service. */
export const QUALIFIER_WORDS: ReadonlySet<string> = new Set([
  'api',
  'service',
  'svc',
  'app',
  'server',
  'controller',
  'gateway',
  'worker',
  'web',
  'ui',
  'backend',
  'frontend',
]);
/** A word or deletion shared by more records than this says nothing about any two of them. */
const MAX_BUCKET = 200;

interface Indexed {
  id: string;
  name: string;
  normalized: NormalizedEntityName;
}

const pairKey = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

/** One-letter deletions of a word, and the word itself. */
const deletions = (text: string): string[] => {
  const out = new Set([text]);
  for (let i = 0; i < text.length; i++) {
    out.add(text.slice(0, i) + text.slice(i + 1));
  }
  return [...out];
};

/** Levenshtein distance, given up once it is over 1. */
const withinOneEdit = (a: string, b: string): { ok: boolean; differs?: string } => {
  if (a === b) {
    return { ok: true };
  }
  if (Math.abs(a.length - b.length) > 1) {
    return { ok: false };
  }
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) {
    i++;
  }
  if (a.length === b.length) {
    return a.slice(i + 1) === b.slice(i + 1) ? { ok: true, differs: a[i] + b[i] } : { ok: false };
  }
  const [longer, shorter] = a.length > b.length ? [a, b] : [b, a];
  return longer.slice(i + 1) === shorter.slice(i)
    ? { ok: true, differs: longer[i] }
    : { ok: false };
};

/** Two records from different systems: both known, none in common. */
export const fromDifferentSources = (
  a: readonly string[] | undefined,
  b: readonly string[] | undefined
): boolean => Boolean(a?.length) && Boolean(b?.length) && !a!.some((source) => b!.includes(source));

const isQuiet = (token: string) => ENVIRONMENT_MARKERS.has(token) || NOISE_WORDS.has(token);

/**
 * The words `long` has beyond `short`, when it holds all of them in order: at the start, at the
 * end, or (containment) anywhere. Undefined when it does not hold them.
 */
const extraWords = (
  short: readonly string[],
  long: readonly string[]
): { extra: string[]; at: 'start' | 'end' | 'inside' } | undefined => {
  if (short.length === 0 || short.length >= long.length) {
    return undefined;
  }
  const same = (offset: number) => short.every((token, i) => long[offset + i] === token);
  if (same(0)) {
    return { extra: long.slice(short.length), at: 'start' };
  }
  if (same(long.length - short.length)) {
    return { extra: long.slice(0, long.length - short.length), at: 'end' };
  }
  let i = 0;
  const extra: string[] = [];
  for (const token of long) {
    if (i < short.length && token === short[i]) {
      i++;
    } else {
      extra.push(token);
    }
  }
  return i === short.length ? { extra, at: 'inside' } : undefined;
};

/** Only environment or noise words, or a single qualifier ("api") among them. */
const onlyQualifies = (extra: readonly string[]): string | undefined => {
  const loud = extra.filter((token) => !isQuiet(token));
  if (loud.length === 0) {
    return extra.join(' ');
  }
  return loud.length === 1 && QUALIFIER_WORDS.has(loud[0]) ? loud[0] : undefined;
};

export interface LikelyContext {
  kind?: MatchKind;
  /** The two records come from different systems (see fromDifferentSources). */
  crossSource?: boolean;
}

/** How likely two names are the same, or undefined when they are not close enough. */
export const likelyMatch = (
  left: NormalizedEntityName,
  right: NormalizedEntityName,
  { kind = 'service', crossSource = false }: LikelyContext = {}
): { score: number; reason: string } | undefined => {
  if (!left.key || !right.key || left.key === right.key || left.compact === right.compact) {
    return undefined;
  }
  const a = new Set(left.tokens);
  const b = new Set(right.tokens);
  const shared = [...a].filter((token) => b.has(token));
  const specific = shared.some(isSignificantToken);
  const results: Array<{ score: number; reason: string }> = [];
  if (specific) {
    const jaccard = shared.length / new Set([...a, ...b]).size;
    if (jaccard >= LIKELY_JACCARD) {
      results.push({ score: jaccard, reason: 'Same words in another order' });
    }
  }
  if (
    left.tokens.length === right.tokens.length &&
    left.compact.length >= MIN_EDIT_LENGTH &&
    right.compact.length >= MIN_EDIT_LENGTH &&
    [...left.tokens, ...right.tokens].some(isSignificantToken)
  ) {
    const edit = withinOneEdit(left.compact, right.compact);
    // "payments-v1" and "payments-v2" are two things: a differing digit is not a typo.
    if (edit.ok && edit.differs && !/\d/.test(edit.differs)) {
      results.push({
        score: 1 - 1 / Math.max(left.compact.length, right.compact.length),
        reason: 'Names differ by one letter',
      });
    }
  }
  if (kind === 'service' && crossSource && specific) {
    const [short, long] = left.tokens.length <= right.tokens.length ? [left, right] : [right, left];
    const specificWords = short.tokens.filter(isSignificantToken).length;
    const held = extraWords(short.tokens, long.tokens);
    const qualifier = held ? onlyQualifies(held.extra) : undefined;
    if (
      held &&
      qualifier !== undefined &&
      (specificWords >= 2 || short.key.length >= MIN_AFFIX_LENGTH) &&
      !isGenericName(short.tokens)
    ) {
      results.push({
        score: held.at === 'inside' ? 0.86 : 0.9,
        reason: `Same name plus "${qualifier}", found in different sources`,
      });
    }
  }
  const best = results.sort((x, y) => y.score - x.score)[0];
  return best && best.score >= MIN_LIKELY_SCORE ? best : undefined;
};

const namesOf = (entity: MatchEntity): Indexed[] => {
  const seen = new Set<string>();
  const out: Indexed[] = [];
  for (const name of entity.names) {
    const normalized = normalizeEntityName(name);
    if (!normalized.key || seen.has(normalized.key)) {
      continue;
    }
    seen.add(normalized.key);
    out.push({ id: entity.id, name, normalized });
  }
  return out;
};

const exactOf = (left: Indexed, right: Indexed): boolean =>
  !isGenericName(left.normalized.tokens) &&
  !isGenericName(right.normalized.tokens) &&
  (left.normalized.key === right.normalized.key ||
    left.normalized.compact === right.normalized.compact);

const bestLikely = (
  lefts: readonly Indexed[],
  rights: readonly Indexed[],
  context: LikelyContext
): { score: number; reason: string } | undefined => {
  let best: { score: number; reason: string } | undefined;
  for (const left of lefts) {
    for (const right of rights) {
      const found = likelyMatch(left.normalized, right.normalized, context);
      if (found && (!best || found.score > best.score)) {
        best = found;
      }
    }
  }
  return best;
};

/**
 * Whether two records still pass the rules, one pair at a time: for a stored "Same as?" made by
 * looser rules before. No caps apply here.
 */
export const matchPair = (
  left: MatchEntity,
  right: MatchEntity,
  kind: MatchKind = 'service'
): Pick<MatchPair, 'tier' | 'score' | 'reason'> | undefined => {
  const [lefts, rights] = [namesOf(left), namesOf(right)];
  for (const x of lefts) {
    for (const y of rights) {
      if (exactOf(x, y)) {
        return { tier: 'exact', score: 1, reason: exactMatchReason(x.name, y.name) };
      }
    }
  }
  const found = bestLikely(lefts, rights, {
    kind,
    crossSource: fromDifferentSources(left.sources, right.sources),
  });
  return found ? { tier: 'likely', ...found } : undefined;
};

/** Pairs of records that are the same (exact) or may be (likely). Ids in each pair are sorted. */
export const findMatches = (
  entities: readonly MatchEntity[],
  {
    kind = 'service',
    maxPerEntity = MAX_LIKELY_PER_ENTITY,
    maxTotal = MAX_LIKELY_PER_RUN,
    canPair = () => true,
  }: MatchOptions = {}
): { exact: MatchPair[]; likely: MatchPair[]; truncated: boolean } => {
  const indexed: Indexed[] = [];
  const byId = new Map<string, Indexed[]>();
  const sourcesById = new Map<string, readonly string[] | undefined>();
  for (const entity of entities) {
    const items = namesOf(entity);
    indexed.push(...items);
    byId.set(entity.id, [...(byId.get(entity.id) ?? []), ...items]);
    sourcesById.set(entity.id, entity.sources);
  }
  const allowed = (a: string, b: string) => a !== b && canPair(a, b);

  // Exact: the same key, or the same words run together; never on generic words alone.
  const exact = new Map<string, MatchPair>();
  const exactBuckets = new Map<string, Indexed[]>();
  for (const item of indexed) {
    if (isGenericName(item.normalized.tokens)) {
      continue;
    }
    for (const bucket of [`k:${item.normalized.key}`, `c:${item.normalized.compact}`]) {
      exactBuckets.set(bucket, [...(exactBuckets.get(bucket) ?? []), item]);
    }
  }
  for (const items of exactBuckets.values()) {
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const [x, y] = [items[i], items[j]];
        const key = pairKey(x.id, y.id);
        if (allowed(x.id, y.id) && !exact.has(key)) {
          const [a, b] = x.id < y.id ? [x, y] : [y, x];
          exact.set(key, {
            a: a.id,
            b: b.id,
            tier: 'exact',
            score: 1,
            reason: exactMatchReason(a.name, b.name),
          });
        }
      }
    }
  }

  // Likely: candidates share a specific word or a one-letter deletion.
  const blocks = new Map<string, Set<string>>();
  const addTo = (block: string, id: string) => {
    const ids = blocks.get(block) ?? new Set<string>();
    ids.add(id);
    blocks.set(block, ids);
  };
  for (const item of indexed) {
    for (const token of new Set(item.normalized.tokens)) {
      if (isSignificantToken(token)) {
        addTo(`t:${token}`, item.id);
      }
    }
    if (item.normalized.compact.length >= MIN_EDIT_LENGTH) {
      for (const variant of deletions(item.normalized.compact)) {
        addTo(`d:${variant}`, item.id);
      }
    }
  }
  const candidates = new Map<string, Set<string>>();
  for (const ids of blocks.values()) {
    if (ids.size < 2 || ids.size > MAX_BUCKET) {
      continue;
    }
    const list = [...ids];
    for (const id of list) {
      const mine = candidates.get(id) ?? new Set<string>();
      for (const other of list) {
        if (other > id) {
          mine.add(other);
        }
      }
      candidates.set(id, mine);
    }
  }
  const likelyAll: MatchPair[] = [];
  for (const [id, others] of candidates) {
    for (const other of others) {
      if (!allowed(id, other) || exact.has(pairKey(id, other))) {
        continue;
      }
      const best = bestLikely(byId.get(id) ?? [], byId.get(other) ?? [], {
        kind,
        crossSource: fromDifferentSources(sourcesById.get(id), sourcesById.get(other)),
      });
      if (best) {
        likelyAll.push({ a: id, b: other, tier: 'likely', ...best });
      }
    }
  }

  // The best few per record, then the best of those per run.
  likelyAll.sort((x, y) => y.score - x.score || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  const perEntity = new Map<string, number>();
  const kept: MatchPair[] = [];
  let truncated = false;
  for (const pair of likelyAll) {
    const [ca, cb] = [perEntity.get(pair.a) ?? 0, perEntity.get(pair.b) ?? 0];
    if (ca >= maxPerEntity || cb >= maxPerEntity) {
      truncated = true;
      continue;
    }
    if (kept.length >= maxTotal) {
      truncated = true;
      break;
    }
    perEntity.set(pair.a, ca + 1);
    perEntity.set(pair.b, cb + 1);
    kept.push(pair);
  }
  return { exact: [...exact.values()], likely: kept, truncated };
};
