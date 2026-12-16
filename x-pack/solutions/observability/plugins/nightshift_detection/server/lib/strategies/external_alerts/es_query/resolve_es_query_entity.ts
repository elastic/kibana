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
  Walker,
} from '@elastic/esql';
import type { ESQLAstItem, ESQLAstQueryExpression } from '@elastic/esql/types';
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
       * - `no_service_stated`: neither the alert nor the rule states a service it can be trusted
       *   on, for example because the query may redefine or restrict the service field in a way
       *   that is not read.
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
/**
 * The service fields that are `keyword` in the ECS and OpenTelemetry mappings. A `term` or `match`
 * on a `text` field matches single words of the value, so query DSL and the ES|QL `:` operator
 * count only on these. ES|QL `==` and `IN` compare the whole value on any field.
 */
const KEYWORD_SERVICE_FIELDS: ReadonlySet<string> = new Set([
  'service.name',
  'resource.attributes.service.name',
  'resource.service.name',
]);
const SERVICE_TAG = /^service(?:\.name)?:(.+)$/;

/**
 * The services a clause requires a document to be one of. `undefined` means the clause does not
 * restrict the service.
 */
type Stated = string[] | undefined;

/**
 * What a rule's query states. `unclear` means it states no service that could be read but may
 * mention a service field, so it may restrict the service and a tag cannot be trusted on its own.
 */
type QueryStatement = Stated | 'unclear' | 'unparsable';

/**
 * Whether a query may mention a service field anywhere: as a column, a key, a field list, a
 * pattern such as `service.*`, or inside Lucene or KQL text. Deliberately broad.
 */
const mayUseServiceField = (text: string): boolean => /service/i.test(text);

const settle = (stated: Stated, queryText: string): QueryStatement =>
  stated ?? (mayUseServiceField(queryText) ? 'unclear' : undefined);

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
  if (operator === ':' && !KEYWORD_SERVICE_FIELDS.has(left.name)) return undefined;
  if ((operator === '==' || operator === ':') && isStringLiteral(right)) {
    return [right.valueUnquoted];
  }
  if (operator === 'in' && isList(right) && right.values.every(isStringLiteral)) {
    return right.values.filter(isStringLiteral).map(({ valueUnquoted }) => valueUnquoted);
  }
  return undefined;
};

const isServiceColumn = (node: unknown): boolean => isColumn(node) && SERVICE_FIELDS.has(node.name);

const parseEsql = (esql: unknown): ESQLAstQueryExpression | undefined => {
  if (typeof esql !== 'string') return undefined;
  const { root, errors } = Parser.parse(esql);
  return errors.length === 0 && root.commands.length > 0 ? root : undefined;
};

/** A query that starts with a plain `FROM` or `TS` of indices, with no `LET` or `SET` before it. */
const readsIndicesDirectly = ({ header = [], commands: [from] }: ESQLAstQueryExpression): boolean =>
  header.length === 0 &&
  from !== undefined &&
  ['from', 'ts'].includes(from.name.toLowerCase()) &&
  from.args.every((arg) => isSource(arg) || isOptionNode(arg));

/**
 * Reads only the `WHERE` commands that come straight after a plain `FROM`. Any other command in
 * between (`EVAL`, `RENAME`, `STATS`, `ENRICH`, a join, ...) can give the service column another
 * meaning, so reading stops at the first one.
 */
const readEsql = (esql: unknown): QueryStatement => {
  const root = parseEsql(esql);
  if (typeof esql !== 'string' || root === undefined) return 'unparsable';
  const clauses: Stated[] = [];
  if (readsIndicesDirectly(root)) {
    for (const command of root.commands.slice(1)) {
      if (command.name.toLowerCase() !== 'where') break;
      clauses.push(...command.args.map(readEsqlExpression));
    }
  }
  return settle(allOf(clauses), esql);
};

/** Commands that filter, group, sort or drop, and never give a column another meaning. */
const KEEPS_COLUMN_MEANING: ReadonlySet<string> = new Set([
  'where',
  'stats',
  'sort',
  'limit',
  'keep',
  'drop',
]);

/** `service.name = ...` anywhere, such as `STATS service.name = VALUES(host.name)`. */
const isServiceAssignment = (node: unknown): boolean =>
  isBinaryExpression(node) && node.name === '=' && isServiceColumn(node.args[0]);

/** Whether the service column of an ES|QL rule's result still holds the original service field. */
const keepsEsqlServiceField = (esql: unknown): boolean => {
  const root = parseEsql(esql);
  return (
    root !== undefined &&
    readsIndicesDirectly(root) &&
    root.commands.slice(1).every(({ name }) => KEEPS_COLUMN_MEANING.has(name.toLowerCase())) &&
    Walker.find(root, isServiceAssignment) === undefined
  );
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
  if (!KEYWORD_SERVICE_FIELDS.has(field)) return undefined;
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

const readDslQuery = (query: unknown): QueryStatement =>
  settle(readDsl(query), JSON.stringify(query) ?? '');

const isQuery = (value: unknown): value is Query =>
  isRecord(value) && typeof value.language === 'string' && value.query !== undefined;

const isFilter = (value: unknown): value is Filter => isRecord(value);

const getSearchConfiguration = (params: Record<string, unknown>): Record<string, unknown> =>
  isRecord(params.searchConfiguration) ? params.searchConfiguration : {};

const parseDslBody = (esQuery: unknown): Record<string, unknown> | undefined => {
  const body: unknown = JSON.parse(String(esQuery));
  return isRecord(body) && isRecord(body.query) ? body : undefined;
};

/**
 * A runtime field can give a service field another meaning for this one query. An ad hoc data
 * view of a saved search can hold them too. A saved data view is stored as its id only, so its
 * runtime fields cannot be seen from here.
 */
const hasRuntimeFields = (params: Record<string, unknown>): boolean => {
  const hasEntries = (value: unknown) => isRecord(value) && !isEmpty(value);
  if (params.searchType === 'searchSource') {
    const { index } = getSearchConfiguration(params);
    return isRecord(index) && hasEntries(index.runtimeFieldMap);
  }
  return hasEntries(parseDslBody(params.esQuery)?.runtime_mappings);
};

/** What the rule's query states, for each of the three kinds of ES query rule. */
const readRuleQuery = (params: Record<string, unknown>): QueryStatement => {
  try {
    if (params.searchType === 'esqlQuery') {
      return readEsql(isRecord(params.esqlQuery) ? params.esqlQuery.esql : undefined);
    }
    if (params.searchType === 'searchSource') {
      const { query, filter, nonHighlightingFilters, parent } = getSearchConfiguration(params);
      // Kibana's own translation of a saved search: KQL and filter pills become query DSL, with
      // negated and disabled pills already handled. Filters of a parent search are not read.
      const dsl = buildEsQuery(
        undefined,
        isQuery(query) ? query : [],
        [...toArray(filter), ...toArray(nonHighlightingFilters)].filter(isFilter),
        {
          // A leading wildcard is valid KQL here; without this the translation throws.
          allowLeadingWildcards: true,
          queryStringOptions: {},
          ignoreFilterIfFieldNotInIndex: false,
        }
      );
      if (hasRuntimeFields(params)) return 'unclear';
      return parent === undefined ? readDslQuery(dsl) : (readDsl(dsl) ?? 'unclear');
    }
    const body = parseDslBody(params.esQuery);
    if (body === undefined) return 'unparsable';
    return hasRuntimeFields(params) ? 'unclear' : readDslQuery(body.query);
  } catch (error) {
    // Malformed KQL or JSON.
    return 'unparsable';
  }
};

/** Whether the field a rule groups its alerts by still means what it says in the alert. */
const keepsGroupField = (params: Record<string, unknown>): boolean => {
  try {
    if (params.searchType === 'esqlQuery') {
      return keepsEsqlServiceField(isRecord(params.esqlQuery) ? params.esqlQuery.esql : undefined);
    }
    return !hasRuntimeFields(params);
  } catch (error) {
    return false;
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
 * The services a rule can resolve to: lower-cased name to every distinct name the engine stores
 * for it. Two names that differ only in case are both kept, so neither is chosen by accident.
 */
export const toKnownServices = (features: readonly Feature[]): Map<string, string[]> => {
  const known = new Map<string, string[]>();
  for (const feature of features) {
    if (!isServiceFeature(feature)) continue;
    const name = getServiceName(feature);
    if (name === '') continue;
    const names = known.get(toKey(name)) ?? [];
    if (!names.includes(name)) known.set(toKey(name), [...names, name]);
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
  knownServices: ReadonlyMap<string, readonly string[]>;
  /** `kibana.alert.grouping` of the alert, when the rule groups its alerts. */
  alertGrouping?: unknown;
}): EsQueryEntityResolution => {
  const fromGroup = readAlertGroup(alertGrouping);
  // A group is final, so it is used only when the query keeps the meaning of the grouped field.
  if (fromGroup !== undefined && !keepsGroupField(rule.params)) {
    return { status: 'no_service_stated' };
  }
  const fromQuery = fromGroup === undefined ? readRuleQuery(rule.params) : undefined;
  if (fromQuery === 'unparsable') return { status: 'unparsable' };

  // A tag must agree with the query, so a query that may restrict the service leaves it unused.
  const fromRule = fromQuery === 'unclear' ? undefined : allOf([fromQuery, readTags(rule.tags)]);
  const stated = fromGroup ?? fromRule;
  if (stated === undefined) return { status: 'no_service_stated' };

  const keys = new Set(stated.map(toKey));
  if (keys.size !== 1) return { status: 'ambiguous' };

  const [key] = keys;
  const [first, ...others] = knownServices.get(key) ?? [];
  if (first === undefined) return { status: 'unknown_service' };
  // Known names that differ only in case: only the exact spelling decides.
  const name =
    others.length === 0
      ? first
      : [first, ...others].find((candidate) => stated.every((value) => value === candidate));
  return name === undefined
    ? { status: 'ambiguous' }
    : {
        status: 'resolved',
        entity: { type: 'service', name },
        statedBy: fromGroup === undefined ? 'rule' : 'alert_group',
      };
};
