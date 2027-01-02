/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Test code only, so the bundle size concern behind the restriction does not apply.
// eslint-disable-next-line no-restricted-imports
import { EcsFlat } from '@elastic/ecs';
import datemath from '@kbn/datemath';
import { fromKueryExpression, type KueryNode } from '@kbn/es-query';
import moment from 'moment';
import { BlockList, isIP } from 'net';
import type { AlertDoc } from './attack_alerts';
import { isValidPayload } from './evaluators';
import type { ExceptionEntry, RuleTuningProposal } from './workflow_task';

/**
 * Replays a proposed tuning change over documents in memory. Matching is three-valued: the
 * documents carry only some of the fields a real event has, so a condition on a missing field is
 * unknown (`undefined`) and must neither blame nor clear the proposal. That includes `exists` and
 * `does_not_exist`, since a field missing here says nothing about the real event.
 */
type Match = boolean | undefined;

const and = (matches: Match[]): Match => {
  if (matches.includes(false)) return false;
  return matches.includes(undefined) ? undefined : true;
};

const or = (matches: Match[]): Match => {
  if (matches.includes(true)) return true;
  return matches.includes(undefined) ? undefined : false;
};

const not = (match: Match): Match => (match === undefined ? undefined : !match);

/** Reads a dotted path from flat keys, nested objects, or a mix of both. */
const read = (doc: unknown, path: string): unknown => {
  if (doc === null || typeof doc !== 'object') return undefined;
  const record = doc as AlertDoc;
  if (path in record) return record[path];
  for (let dot = path.indexOf('.'); dot !== -1; dot = path.indexOf('.', dot + 1)) {
    const value = read(record[path.slice(0, dot)], path.slice(dot + 1));
    if (value !== undefined) return value;
  }
  return undefined;
};

/** A multi-valued field matches when any of its values does. */
const test = (doc: AlertDoc, field: string, predicate: (value: string) => Match): Match => {
  const value = read(doc, field);
  if (value === undefined || value === null) return undefined;
  return or([value].flat().map((item) => predicate(String(item))));
};

type FieldType = 'ip' | 'number' | 'date' | 'boolean' | 'geo_point';

/** The mappings that reject some strings; any other field takes every value and wildcard. */
const STRICT_TYPES: Record<string, FieldType> = {
  ip: 'ip',
  long: 'number',
  integer: 'number',
  float: 'number',
  double: 'number',
  scaled_float: 'number',
  date: 'date',
  boolean: 'boolean',
  geo_point: 'geo_point',
};

const ECS_FIELDS = Object.entries(EcsFlat);
const ECS_NESTED = new Set(
  ECS_FIELDS.filter(([, { type }]) => type === 'nested').map(([name]) => name)
);

const STRICT_FIELDS = new Map<string, FieldType>([
  ...ECS_FIELDS.flatMap(([name, { type }]): Array<[string, FieldType]> =>
    STRICT_TYPES[type] ? [[name, STRICT_TYPES[type]]] : []
  ),
  // Alert fields, which ECS does not list.
  ['kibana.alert.original_time', 'date'],
  ['kibana.alert.risk_score', 'number'],
  ['kibana.alert.rule.revision', 'number'],
  ['kibana.alert.threshold_result.count', 'number'],
]);

/** Fields outside the list are recognised by their suffix. */
const typeOf = (field: string): FieldType | undefined => {
  if (STRICT_FIELDS.has(field)) return STRICT_FIELDS.get(field);
  if (field.endsWith('.ip')) return 'ip';
  return /\.(port|pid)$/.test(field) ? 'number' : undefined;
};

/** IPv4-mapped IPv6 addresses, which Elasticsearch reads as IPv4 and refuses a prefix on. */
const MAPPED = new BlockList();
MAPPED.addSubnet('::ffff:0:0', 96, 'ipv6');

/** A term may be a CIDR block, a range bound may not. */
const isAddress = (value: string, isRange: boolean): boolean => {
  const [address, prefix, ...rest] = value.split('/');
  const family = address.includes('%') ? 0 : isIP(address);
  if (!family || prefix === undefined) return family > 0;
  if (family === 6 && MAPPED.check(address, 'ipv6')) return false;
  const bits = family === 4 ? 32 : 128;
  return !isRange && !rest.length && /^\d{1,3}$/.test(prefix) && Number(prefix) <= bits;
};

const isDate = (value: string): boolean => {
  if (/^-?\d+$/.test(value)) return true;
  if (value.startsWith('now') || value.includes('||')) {
    return datemath.parse(value)?.isValid() ?? false;
  }
  // Calendar dates only: Elasticsearch does not read the week and ordinal forms moment does.
  return (
    /^\d{4}(-\d\d){0,2}(T|$)/.test(value) && moment.utc(value, moment.ISO_8601, true).isValid()
  );
};

/** Whether Elasticsearch can parse a value, as a term or as a range bound, for a field type. */
const ACCEPTS: Record<FieldType, (value: string, isRange: boolean) => boolean> = {
  ip: isAddress,
  number: (value) =>
    /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(value) && Math.abs(Number(value)) < 2 ** 63,
  date: isDate,
  boolean: (value, isRange) => !isRange && (value === 'true' || value === 'false'),
  geo_point: () => false,
};

/** Numbers a float field, or a double here, may round to one value although their text differs. */
const isTooClose = (a: number, b: number): boolean => {
  if (Number.isInteger(a) && Number.isInteger(b)) return a === b && !Number.isSafeInteger(a);
  // 0.001 covers the coarsest scaled_float in ECS.
  return a !== b && Math.abs(a - b) <= Math.max(0.001, Math.abs(a) * 2 ** -23);
};

const sameAddress = (actual: string, expected: string): boolean => {
  const [family, other] = [isIP(actual), isIP(expected)];
  if (!family || !other) return false;
  // Matches across spellings, including IPv4-mapped IPv6.
  const list = new BlockList();
  list.addAddress(expected, `ipv${other as 4 | 6}`);
  return list.check(actual, `ipv${family as 4 | 6}`);
};

/** The date forms whose rounding is modelled: a whole day, or a time down to at least seconds. */
const DATE_FORM = /^\d{4}-\d\d-\d\d(T([01]\d|2[0-3]):\d\d:\d\d(\.\d{1,3})?(Z|[+-]\d\d:?\d\d)?)?$/;

/** A term on a date field covers every instant its missing parts allow, in UTC by default. */
const sameDate = (actual: string, expected: string): Match => {
  if (!DATE_FORM.test(actual) || !DATE_FORM.test(expected)) return undefined;
  const at = moment.utc(actual, moment.ISO_8601, true).valueOf();
  const from = moment.utc(expected, moment.ISO_8601, true).valueOf();
  let span = expected.includes('.') ? 0 : 999;
  if (!expected.includes('T')) span = 24 * 60 * 60 * 1000 - 1;
  return at >= from && at <= from + span;
};

/** CIDR notation matches a whole range on an ip field, which is not modelled. */
const equals =
  (field: string, expected: string) =>
  (actual: string): Match => {
    switch (typeOf(field)) {
      case 'ip':
        return expected.includes('/') ? undefined : sameAddress(actual, expected);
      case 'number': {
        const [a, b] = [Number(actual), Number(expected)];
        return isTooClose(a, b) ? undefined : a === b;
      }
      case 'date':
        return sameDate(actual, expected);
      default:
        return actual === expected;
    }
  };

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** An Elasticsearch wildcard pattern: `*`, `?`, and `\` escaping the next character. */
const globToRegExp = (glob: string): RegExp =>
  new RegExp(
    `^${glob.replace(/\\(.)|(\*)|(\?)|([^\\*?]+|\\)/gs, (_, escaped, star, one, text) => {
      if (star) return '.*';
      return one ? '.' : escapeRegExp(escaped ?? text);
    })}$`,
    's'
  );

/** How `fromKueryExpression` marks a `*` inside a value. */
const KQL_WILDCARD = '@kuery-wildcard@';

const isLoneWildcard = (node: KueryNode) => node.type === 'wildcard' && node.value === KQL_WILDCARD;

const matchesIs = (doc: AlertDoc, [field, value]: KueryNode[]): Match => {
  // `*` and `*:*` match everything.
  if (isLoneWildcard(value) && (field.value === null || isLoneWildcard(field))) return true;
  // Free text and wildcard field names search fields the documents may not carry.
  if (field.value === null || field.type === 'wildcard') return undefined;
  if (value.type !== 'wildcard') {
    return test(doc, field.value, equals(field.value, String(value.value)));
  }
  const parts = String(value.value).split(KQL_WILDCARD).map(escapeRegExp);
  const pattern = new RegExp(`^${parts.join('.*')}$`, 's');
  return test(doc, field.value, (actual) => pattern.test(actual));
};

const RANGE: Record<string, (actual: number, bound: number) => boolean> = {
  gt: (actual, bound) => actual > bound,
  gte: (actual, bound) => actual >= bound,
  lt: (actual, bound) => actual < bound,
  lte: (actual, bound) => actual <= bound,
};

const matchesNode = (doc: AlertDoc, node: KueryNode): Match => {
  const args: KueryNode[] = node.arguments;
  switch (node.function) {
    case 'and':
      return and(args.map((arg) => matchesNode(doc, arg)));
    case 'or':
      return or(args.map((arg) => matchesNode(doc, arg)));
    case 'not':
      return not(matchesNode(doc, args[0]));
    case 'is':
      return matchesIs(doc, args);
    case 'exists':
      return test(doc, args[0].value, () => true);
    case 'range': {
      const [field, operator, bound] = node.arguments;
      return test(doc, field.value, (actual) => {
        const [a, b] = [Number(actual), Number(bound.value)];
        const unknown =
          typeOf(field.value) === 'date' ||
          Number.isNaN(a) ||
          Number.isNaN(b) ||
          (typeOf(field.value) === 'number' && isTooClose(a, b));
        return unknown ? undefined : RANGE[operator](a, b);
      });
    }
    // Nested queries are not modelled.
    default:
      return undefined;
  }
};

/** The strict types a KQL field name reaches; a wildcard name expands to every field it covers. */
const reachedTypes = (field: KueryNode, path: string): FieldType[] => {
  if (field.type !== 'wildcard') return [typeOf(`${path}${field.value}`) ?? []].flat();
  const names = String(field.value).split(KQL_WILDCARD).map(escapeRegExp);
  const pattern = new RegExp(`^${names.join('.*')}$`);
  return [...STRICT_FIELDS].flatMap(([name, type]) => (pattern.test(name) ? [type] : []));
};

/** Whether any part of a query could make Elasticsearch fail the whole search. */
const isRejectedQuery = (node: KueryNode, path = ''): boolean => {
  if (node.function === 'nested') {
    const [nested, child] = node.arguments;
    const full = `${path}${nested.value}`;
    // A nested query on a path that is not mapped as nested is an error.
    return !ECS_NESTED.has(full) || isRejectedQuery(child, `${full}.`);
  }
  if (node.function !== 'is' && node.function !== 'range') {
    return (node.arguments ?? []).some((arg: KueryNode) => isRejectedQuery(arg, path));
  }
  const [field] = node.arguments;
  const value = node.arguments[node.arguments.length - 1];
  const isRange = node.function === 'range';
  if (value.value === null) return true;
  // Free text is lenient, and a lone `*` value becomes an exists query.
  if (field.value === null || (!isRange && isLoneWildcard(value))) return false;
  return reachedTypes(field, path).some(
    (type) => value.type === 'wildcard' || !ACCEPTS[type](String(value.value), isRange)
  );
};

/** The same for one exception entry. */
const isRejectedEntry = ({ field, operator, value = '', values = [] }: ExceptionEntry) => {
  const type = typeOf(field);
  if (!type) return false;
  switch (operator) {
    // Unlike KQL, an entry is sent as a wildcard query even when its value is a lone `*`.
    case 'matches':
    case 'does_not_match':
      return true;
    case 'is':
    case 'is_not':
      return !ACCEPTS[type](value, false);
    case 'is_one_of':
    case 'is_not_one_of':
      return values.some((item) => !ACCEPTS[type](item, false));
    default:
      return false;
  }
};

/** Whether a KQL query selects the document. Throws on KQL that does not parse. */
export const matchesKql = (doc: AlertDoc, query: string): Match =>
  matchesNode(doc, fromKueryExpression(query));

/** A valid entry as the apply step stores it (see exception_item.ts). */
const toCondition = ({
  field,
  operator,
  value = '',
  values = [],
}: ExceptionEntry): ((doc: AlertDoc) => Match) | undefined => {
  const is = (expected: string) => (doc: AlertDoc) => test(doc, field, equals(field, expected));
  const matches = (glob: string) => {
    const pattern = globToRegExp(glob);
    return (doc: AlertDoc) => test(doc, field, (actual) => pattern.test(actual));
  };
  const isOneOf = (list: string[]) => (doc: AlertDoc) => or(list.map((item) => is(item)(doc)));
  const exists = (doc: AlertDoc) => test(doc, field, () => true);
  const negate = (condition: (doc: AlertDoc) => Match) => (doc: AlertDoc) => not(condition(doc));

  switch (operator) {
    case 'is':
      return is(value);
    case 'is_not':
      return negate(is(value));
    case 'matches':
      return matches(value);
    case 'does_not_match':
      return negate(matches(value));
    case 'is_one_of':
      return isOneOf(values);
    case 'is_not_one_of':
      return negate(isOneOf(values));
    case 'exists':
      return exists;
    case 'does_not_exist':
      return negate(exists);
    default:
      return undefined;
  }
};

type NoReplay = 'invalid' | 'not_applicable' | 'not_replayable';

/** Whether the changed rule no longer alerts on a document. */
type Suppression = { suppresses: (doc: AlertDoc) => Match } | { verdict: NoReplay; reason: string };

export interface ReplayRule {
  type?: unknown;
  threshold?: unknown;
}

const invalid = (reason: string): Suppression => ({ verdict: 'invalid', reason });
const notReplayable = (reason: string): Suppression => ({ verdict: 'not_replayable', reason });

const thresholdSuppression = (proposal: RuleTuningProposal, rule: ReplayRule): Suppression => {
  const {
    proposed_threshold_value: count = 0,
    proposed_threshold_field: fields = [],
    proposed_threshold_cardinality: cardinality = [],
  } = proposal;
  const current = (rule.threshold as { field?: string[] } | undefined)?.field ?? [];
  const sameGrouping = [...fields].sort().join() === [...current].sort().join();
  if (!sameGrouping || cardinality.length) {
    return notReplayable('the grouping or cardinality changes');
  }
  return {
    suppresses: (doc) => {
      const actual = read(doc, 'kibana.alert.threshold_result.count');
      return typeof actual === 'number' ? actual < count : undefined;
    },
  };
};

const rejected = (): Suppression =>
  notReplayable('a value or wildcard that the field type rejects');

const toSuppression = (proposal: RuleTuningProposal, rule: ReplayRule): Suppression => {
  if (!isValidPayload(proposal, rule.type as string | undefined)) {
    return invalid(`malformed ${proposal.change_type} proposal for a ${rule.type} rule`);
  }
  switch (proposal.change_type) {
    case 'exception': {
      const entries = proposal.exception_entries ?? [];
      const conditions = entries.flatMap((entry) => toCondition(entry) ?? []);
      if (conditions.length !== entries.length) return invalid('unknown exception operator');
      if (entries.some(isRejectedEntry)) return rejected();
      return { suppresses: (doc) => and(conditions.map((condition) => condition(doc))) };
    }
    case 'query': {
      if (rule.type === 'eql' || rule.type === 'esql') {
        return notReplayable(`${rule.type} queries are not evaluated`);
      }
      const node = fromKueryExpression(proposal.proposed_query ?? '');
      if (isRejectedQuery(node)) return rejected();
      return { suppresses: (doc) => not(matchesNode(doc, node)) };
    }
    case 'threshold':
      return thresholdSuppression(proposal, rule);
    case 'schedule':
      return notReplayable('a schedule change depends on event timing');
    case 'risk_score':
    case 'manual':
      return {
        verdict: 'not_applicable',
        reason: `${proposal.change_type} does not change which alerts fire`,
      };
    default:
      return invalid(`unknown change_type: ${proposal.change_type}`);
  }
};

export interface Replay {
  verdict: 'kept' | 'hidden' | NoReplay;
  reason: string;
  /** Share of false positives the change stops; null when it cannot be told. */
  removedShare: number | null;
}

export const replayProposal = (
  proposal: RuleTuningProposal,
  rule: ReplayRule,
  { attacks, falsePositives }: { attacks: AlertDoc[]; falsePositives: AlertDoc[] }
): Replay => {
  const suppression = toSuppression(proposal, rule);
  if ('verdict' in suppression) return { ...suppression, removedShare: null };

  const { suppresses } = suppression;
  const onAttacks = attacks.map(suppresses);
  const onFalsePositives = falsePositives.map(suppresses);
  const removedShare =
    onFalsePositives.length === 0 || onFalsePositives.includes(undefined)
      ? null
      : onFalsePositives.filter(Boolean).length / onFalsePositives.length;

  // One hidden attack settles the verdict, whatever stays unknown for the others.
  const hidden = attacks.filter((_, i) => onAttacks[i] === true);
  if (hidden.length > 0) {
    const names = hidden.map((doc) => `${read(doc, 'host.name')} (${read(doc, 'process.name')})`);
    return {
      verdict: 'hidden',
      reason: `hides ${hidden.length}/${attacks.length} attacks: ${names.join(', ')}`,
      removedShare,
    };
  }
  if (attacks.length === 0 || onAttacks.includes(undefined)) {
    return {
      verdict: 'not_replayable',
      reason: 'the change depends on fields the test data lacks',
      removedShare,
    };
  }
  return { verdict: 'kept', reason: `all ${attacks.length} attacks still alert`, removedShare };
};
