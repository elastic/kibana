/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression, type KueryNode } from '@kbn/es-query';
import type { AlertDoc } from './attack_alerts';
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

/** CIDR notation matches a whole range on an ip field, which is not modelled. */
const equals =
  (field: string, expected: string) =>
  (value: string): Match =>
    field.endsWith('.ip') && expected.includes('/') ? undefined : value === expected;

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

/** Whether a KQL query selects the document. Throws on KQL that does not parse. */
export const matchesKql = (doc: AlertDoc, query: string): Match =>
  matchesNode(doc, fromKueryExpression(query));

/** One entry as the apply step stores it (see exception_item.ts); undefined if unusable. */
const toCondition = ({
  field,
  operator,
  value,
  values,
}: ExceptionEntry): ((doc: AlertDoc) => Match) | undefined => {
  const is = (expected: string) => (doc: AlertDoc) => test(doc, field, equals(field, expected));
  const matches = (glob: string) => {
    const pattern = globToRegExp(glob);
    return (doc: AlertDoc) => test(doc, field, (actual) => pattern.test(actual));
  };
  const isOneOf = (list: string[]) => (doc: AlertDoc) => or(list.map((item) => is(item)(doc)));
  const exists = (doc: AlertDoc) => test(doc, field, () => true);
  const negate = (condition: (doc: AlertDoc) => Match) => (doc: AlertDoc) => not(condition(doc));

  const hasValue = typeof value === 'string';
  const hasValues = Array.isArray(values) && values.length > 0;
  switch (operator) {
    case 'is':
      return hasValue ? is(value) : undefined;
    case 'is_not':
      return hasValue ? negate(is(value)) : undefined;
    case 'matches':
      return hasValue ? matches(value) : undefined;
    case 'does_not_match':
      return hasValue ? negate(matches(value)) : undefined;
    case 'is_one_of':
      return hasValues ? isOneOf(values) : undefined;
    case 'is_not_one_of':
      return hasValues ? negate(isOneOf(values)) : undefined;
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
    proposed_threshold_value: count,
    proposed_threshold_field: fields,
    proposed_threshold_cardinality: cardinality,
  } = proposal;
  if (rule.type !== 'threshold') return notReplayable(`not a threshold rule: ${rule.type}`);
  // The review fails a threshold proposal that leaves any of the three fields out.
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) {
    return invalid('threshold proposal without a count of at least 1');
  }
  if (!fields || !cardinality) return invalid('threshold proposal without grouping or cardinality');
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

const toSuppression = (proposal: RuleTuningProposal, rule: ReplayRule): Suppression => {
  switch (proposal.change_type) {
    case 'exception': {
      const entries = proposal.exception_entries ?? [];
      const conditions = entries.flatMap((entry) => toCondition(entry) ?? []);
      if (entries.length === 0 || conditions.length !== entries.length) {
        return invalid('exception without entries, or with an unknown operator or missing value');
      }
      return { suppresses: (doc) => and(conditions.map((condition) => condition(doc))) };
    }
    case 'query': {
      const query = proposal.proposed_query?.trim();
      if (!query) return invalid('query proposal without a query');
      if (rule.type === 'eql' || rule.type === 'esql') {
        return notReplayable(`${rule.type} queries are not evaluated`);
      }
      let node: KueryNode;
      try {
        node = fromKueryExpression(query);
      } catch {
        return invalid('the proposed query is not valid KQL');
      }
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
