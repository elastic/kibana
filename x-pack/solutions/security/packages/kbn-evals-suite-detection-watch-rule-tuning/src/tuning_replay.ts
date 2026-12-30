/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression, type KueryNode } from '@kbn/es-query';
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

const isIpField = (field: string): boolean => field.endsWith('.ip');

/** Mapped as ip or number: the known suffixes, and the other such fields the test data uses. */
const IP_OR_NUMERIC_SUFFIX = /\.(ip|port|pid)$/;
const IP_OR_NUMERIC_FIELDS = [
  'source.ip',
  'destination.ip',
  'destination.port',
  'kibana.alert.risk_score',
  'kibana.alert.rule.revision',
  'kibana.alert.threshold_result.count',
];

/** Elasticsearch has no wildcard query for these fields, so the changed rule may fail as a whole. */
const isIpOrNumeric = (field: string): boolean =>
  IP_OR_NUMERIC_SUFFIX.test(field) || IP_OR_NUMERIC_FIELDS.includes(field);

/** CIDR notation matches a whole range on an ip field, which is not modelled. */
const equals =
  (field: string, expected: string) =>
  (value: string): Match =>
    isIpField(field) && expected.includes('/') ? undefined : value === expected;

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
        return Number.isNaN(a) || Number.isNaN(b) ? undefined : RANGE[operator](a, b);
      });
    }
    // Nested queries are not modelled.
    default:
      return undefined;
  }
};

/** A lone `*` value becomes an exists query, which every field type supports. */
const hasUnsupportedWildcard = (node: KueryNode, path = ''): boolean => {
  if (node.function === 'nested') {
    const [nested, child] = node.arguments;
    return hasUnsupportedWildcard(child, `${path}${nested.value}.`);
  }
  if (node.function !== 'is' && node.function !== 'range') {
    return (node.arguments ?? []).some((arg: KueryNode) => hasUnsupportedWildcard(arg, path));
  }
  const [field] = node.arguments;
  const value = node.arguments[node.arguments.length - 1];
  if (value.type !== 'wildcard' || isLoneWildcard(value) || field.value === null) return false;
  if (field.type !== 'wildcard') return isIpOrNumeric(`${path}${field.value}`);
  const names = String(field.value).split(KQL_WILDCARD).map(escapeRegExp);
  const pattern = new RegExp(`^${names.join('.*')}$`);
  return IP_OR_NUMERIC_FIELDS.some((name) => pattern.test(name));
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

const unsupportedWildcard = (): Suppression =>
  notReplayable('a wildcard on an ip or numeric field');

const toSuppression = (proposal: RuleTuningProposal, rule: ReplayRule): Suppression => {
  if (!isValidPayload(proposal, rule.type as string | undefined)) {
    return invalid(`malformed ${proposal.change_type} proposal for a ${rule.type} rule`);
  }
  switch (proposal.change_type) {
    case 'exception': {
      const entries = proposal.exception_entries ?? [];
      const conditions = entries.flatMap((entry) => toCondition(entry) ?? []);
      if (conditions.length !== entries.length) return invalid('unknown exception operator');
      // Unlike KQL, an entry is sent as a wildcard query even when its value is a lone `*`.
      const wildcard = entries.some(
        ({ field, operator }) =>
          (operator === 'matches' || operator === 'does_not_match') && isIpOrNumeric(field)
      );
      if (wildcard) return unsupportedWildcard();
      return { suppresses: (doc) => and(conditions.map((condition) => condition(doc))) };
    }
    case 'query': {
      if (rule.type === 'eql' || rule.type === 'esql') {
        return notReplayable(`${rule.type} queries are not evaluated`);
      }
      const node = fromKueryExpression(proposal.proposed_query ?? '');
      if (hasUnsupportedWildcard(node)) return unsupportedWildcard();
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
