/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  Parser,
  isBinaryExpression,
  isColumn,
  isList,
  isOptionNode,
  isSource,
  isStringLiteral,
} from '@elastic/esql';
import type { ESQLAstItem } from '@elastic/esql/types';
import { buildEsQuery } from '@kbn/es-query';
import type { Filter, Query } from '@kbn/es-query';
import type { Feature } from '@kbn/significant-events-schema';
import { getServiceName, isServiceFeature } from '../../service_features';

export interface EsQueryRule {
  /** `kibana.alert.rule.tags`. */
  tags: unknown;
  /** `kibana.alert.rule.parameters` of an `.es-query` alert. */
  params: Record<string, unknown>;
}

export type EsQueryEntityResolution =
  | {
      status: 'resolved';
      entity: { type: 'service'; name: string };
      /** Where the service was stated: the alert's own group, or the rule's query and tags. */
      statedBy: 'alert_group' | 'rule';
    }
  | {
      /**
       * - `ambiguous`: more than one service is stated.
       * - `unknown_service`: one service is stated and the engine does not know it.
       * - `no_service_stated`: neither the alert nor the rule states a service.
       * - `unparsable`: the rule's query could not be read, so what it states is unknown.
       */
      status: 'ambiguous' | 'unknown_service' | 'no_service_stated' | 'unparsable';
    };

/**
 * The fields that name the service a document belongs to. Exact names only: `peer.service.name`
 * or `upstream.service.name` name another service, not the document's own.
 */
const SERVICE_FIELDS: ReadonlySet<string> = new Set([
  'service.name',
  'resource.attributes.service.name',
  'resource.service.name',
  'service_name',
  'service-name',
]);
const SERVICE_TAG = /^service(?:\.name)?:(.+)$/;

/**
 * The services a clause requires a document to be one of. `undefined` means the clause does not
 * restrict the service.
 */
type Stated = string[] | undefined;

const isStated = (clause: Stated): clause is string[] => clause !== undefined;

/** Every clause must hold, so every service any of them states is stated. */
const allOf = (clauses: Stated[]): Stated => {
  const stated = clauses.filter(isStated);
  return stated.length > 0 ? stated.flat() : undefined;
};

/** One clause must hold, so a branch that states no service leaves the service open. */
const oneOf = (clauses: Stated[]): Stated =>
  clauses.length > 0 && clauses.every(isStated) ? clauses.filter(isStated).flat() : undefined;

const isEmpty = (value: Record<string, unknown>): boolean => Object.keys(value).length === 0;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value];

/**
 * Reads only what a positive ES|QL filter states: `AND`, `OR`, `==`, `:` and `IN` on a service
 * field. Anything else, such as `NOT`, `!=`, `LIKE` or a comparison of a comparison, states
 * nothing and is not looked into.
 */
const readEsqlExpression = (node: ESQLAstItem): Stated => {
  if (Array.isArray(node) || !isBinaryExpression(node)) return undefined;
  const [left, right] = node.args;
  const operator = node.name.toLowerCase();

  if (operator === 'and' || operator === 'or') {
    const clauses = [readEsqlExpression(left), readEsqlExpression(right)];
    return operator === 'and' ? allOf(clauses) : oneOf(clauses);
  }
  if (Array.isArray(left) || !isColumn(left) || !SERVICE_FIELDS.has(left.name)) return undefined;
  if ((operator === '==' || operator === ':') && isStringLiteral(right)) {
    return [right.valueUnquoted];
  }
  if (operator === 'in' && isList(right) && right.values.every(isStringLiteral)) {
    return right.values.filter(isStringLiteral).map(({ valueUnquoted }) => valueUnquoted);
  }
  return undefined;
};

/**
 * Reads only the `WHERE` commands that come straight after a plain `FROM`. Any other command in
 * between (`EVAL`, `RENAME`, `STATS`, `ENRICH`, a join, ...) can give the service column another
 * meaning, so reading stops at the first one.
 */
const readEsql = (esql: string): Stated | 'unparsable' => {
  const { root, errors } = Parser.parse(esql);
  const [from, ...rest] = root.commands;
  if (errors.length > 0 || from === undefined) return 'unparsable';
  const readsIndices = ['from', 'ts'].includes(from.name.toLowerCase());
  if (!readsIndices || !from.args.every((arg) => isSource(arg) || isOptionNode(arg))) {
    return undefined;
  }
  const clauses: Stated[] = [];
  for (const command of rest) {
    if (command.name.toLowerCase() !== 'where') break;
    clauses.push(...command.args.map(readEsqlExpression));
  }
  return allOf(clauses);
};

/**
 * `{ field: value }` on a service field, or `{ field: { value } }` / `{ field: { query } }` with
 * no other option: a `fuzziness` or an `analyzer` makes the clause match more than the value.
 */
const readDslLeaf = (clause: unknown): Stated => {
  if (!isRecord(clause)) return undefined;
  const entries = Object.entries(clause);
  if (entries.length !== 1) return undefined;
  const [[field, condition]] = entries;
  if (!SERVICE_FIELDS.has(field)) return undefined;
  const hasOptions = isRecord(condition) && Object.keys(condition).length !== 1;
  if (hasOptions) return undefined;
  const values = toArray(isRecord(condition) ? (condition.value ?? condition.query) : condition);
  return values.length > 0 && values.every((value) => typeof value === 'string')
    ? values.map(String)
    : undefined;
};

/**
 * Reads only the query DSL clauses a matching document must satisfy: `must`, `filter`, and
 * `should` when one of them is required. `must_not`, optional `should` clauses and every query
 * that is not an exact value (wildcards, `query_string`, scripts) state nothing.
 */
const readDsl = (query: unknown): Stated => {
  if (!isRecord(query)) return undefined;
  if (isRecord(query.bool)) {
    const { must, filter, should, minimum_should_match: minimumShouldMatch } = query.bool;
    const required = [...toArray(must), ...toArray(filter)].map(readDsl);
    // Elasticsearch requires one `should` clause when nothing else is required.
    const oneRequired =
      minimumShouldMatch === 1 ||
      minimumShouldMatch === '1' ||
      (minimumShouldMatch === undefined && required.length === 0);
    return allOf(oneRequired ? [...required, oneOf(toArray(should).map(readDsl))] : required);
  }
  if (isRecord(query.constant_score)) return readDsl(query.constant_score.filter);
  // Elasticsearch rejects a clause with two query types, so such a clause states nothing.
  if (Object.keys(query).length !== 1) return undefined;
  return readDslLeaf(query.term ?? query.terms ?? query.match_phrase ?? query.match);
};

const isQuery = (value: unknown): value is Query =>
  isRecord(value) && typeof value.language === 'string' && value.query !== undefined;

const isFilter = (value: unknown): value is Filter => isRecord(value);

/** What the rule's query states, for each of the three kinds of ES query rule. */
const readRuleQuery = (params: Record<string, unknown>): Stated | 'unparsable' => {
  try {
    if (params.searchType === 'esqlQuery') {
      const esql = isRecord(params.esqlQuery) ? params.esqlQuery.esql : undefined;
      return typeof esql === 'string' ? readEsql(esql) : 'unparsable';
    }
    if (params.searchType === 'searchSource') {
      const { query, filter, index } = isRecord(params.searchConfiguration)
        ? params.searchConfiguration
        : { query: undefined, filter: undefined, index: undefined };
      // An ad hoc data view can redefine a service field with a runtime field. A saved data view
      // is stored as its id only, so its runtime fields cannot be seen from here.
      if (isRecord(index) && isRecord(index.runtimeFieldMap) && !isEmpty(index.runtimeFieldMap)) {
        return undefined;
      }
      // Kibana's own translation of a saved search: KQL and filter pills become query DSL, with
      // negated and disabled pills already handled.
      return readDsl(
        buildEsQuery(undefined, isQuery(query) ? query : [], toArray(filter).filter(isFilter), {
          // A leading wildcard is valid KQL here; without this the translation throws.
          allowLeadingWildcards: true,
          queryStringOptions: {},
          ignoreFilterIfFieldNotInIndex: false,
        })
      );
    }
    const body: unknown = JSON.parse(String(params.esQuery));
    if (!isRecord(body) || !isRecord(body.query)) return 'unparsable';
    // A runtime field can give a service field another meaning for this one query.
    return isRecord(body.runtime_mappings) && !isEmpty(body.runtime_mappings)
      ? undefined
      : readDsl(body.query);
  } catch (error) {
    // Malformed KQL or JSON.
    return 'unparsable';
  }
};

const readTags = (tags: unknown): Stated =>
  allOf(
    toArray(tags)
      .map((tag) => (typeof tag === 'string' ? SERVICE_TAG.exec(tag) : null))
      .map((match) => (match ? [match[1]] : undefined))
  );

/** Deeper than any real group; stops a hostile or cyclic object. */
const MAX_GROUP_DEPTH = 8;

/**
 * A rule grouped by a service field has one alert per service; the group names this alert's.
 * Every way of spelling the path counts (`service.name`, `{ service: { name } }`, or a mix), and
 * each one found is kept, so two spellings that disagree are ambiguous. A value that is not a
 * string is kept as an empty name: the group still counts, and resolves to nothing.
 */
const readAlertGroup = (grouping: unknown, prefix = '', depth = 0): Stated => {
  if (!isRecord(grouping) || depth > MAX_GROUP_DEPTH) return undefined;
  return allOf(
    Object.entries(grouping).map(([key, value]) => {
      const field = prefix ? `${prefix}.${key}` : key;
      if (SERVICE_FIELDS.has(field)) return [typeof value === 'string' ? value : ''];
      return readAlertGroup(value, field, depth + 1);
    })
  );
};

/** Names match on the whole value, without regard to case. */
const toKey = (name: string): string => name.toLowerCase();

/**
 * The services a rule can resolve to: lower-cased name to the name the engine stores. Features
 * come most confident first, so the first one keeps a name two of them share.
 */
export const toKnownServices = (features: readonly Feature[]): Map<string, string> => {
  const known = new Map<string, string>();
  for (const feature of features) {
    if (!isServiceFeature(feature)) continue;
    const name = getServiceName(feature);
    if (name !== '' && !known.has(toKey(name))) known.set(toKey(name), name);
  }
  return known;
};

/**
 * The one known service an ES query alert is about, when the alert or its rule states it. It
 * reads only what is stated outright: the alert's service group, a positive service filter in the
 * rule's query, or a `service:` tag. It never infers a service from an index, a dataset or a name.
 */
export const resolveEsQueryEntity = ({
  rule,
  knownServices,
  alertGrouping,
}: {
  rule: EsQueryRule;
  knownServices: ReadonlyMap<string, string>;
  /** `kibana.alert.grouping` of the alert, when the rule groups its alerts. */
  alertGrouping?: unknown;
}): EsQueryEntityResolution => {
  const fromGroup = readAlertGroup(alertGrouping);
  const fromQuery = fromGroup === undefined ? readRuleQuery(rule.params) : undefined;
  if (fromQuery === 'unparsable') return { status: 'unparsable' };

  const stated = fromGroup ?? allOf([fromQuery, readTags(rule.tags)]);
  if (stated === undefined) return { status: 'no_service_stated' };

  const keys = new Set(stated.map(toKey));
  if (keys.size !== 1) return { status: 'ambiguous' };

  const [key] = keys;
  const name = knownServices.get(key);
  return name === undefined
    ? { status: 'unknown_service' }
    : {
        status: 'resolved',
        entity: { type: 'service', name },
        statedBy: fromGroup === undefined ? 'rule' : 'alert_group',
      };
};
