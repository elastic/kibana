/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  Parser,
  isAssignment,
  isBinaryExpression,
  isColumn,
  isFunctionExpression,
  isIdentifier,
  isList,
  isLiteral,
  isOptionNode,
  isSource,
  isStringLiteral,
  Walker,
} from '@elastic/esql';
import type { ESQLAstCommand, ESQLAstItem, ESQLAstQueryExpression } from '@elastic/esql/types';
import { buildEsQuery, nodeTypes } from '@kbn/es-query';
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
       * - `ambiguous`: cannot safely select one service because evidence conflicts or a relevant
       *   restriction was not accounted for.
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
const SERVICE_PATHS = [...SERVICE_FIELDS].flatMap((field) => {
  const parts = field.split('.');
  return parts.map((_, index) => parts.slice(0, index + 1).join('.'));
});
const SERVICE_TAG = /^service(?:\.name)?:(.+)$/;

/**
 * The services a clause requires a document to be one of. `undefined` means the clause does not
 * restrict the service.
 */
type Stated = string[] | undefined;

/** What a query states: the service names it requires, and whether a required part was not read. */
interface QueryEvidence {
  names: string[];
  unread: boolean;
}
type QueryStatement = QueryEvidence | 'unparsable';

const noService: QueryEvidence = { names: [], unread: false };
const unread: QueryEvidence = { names: [], unread: true };

/** Every clause must hold. */
const allQueries = (clauses: QueryEvidence[]): QueryEvidence => ({
  names: clauses.flatMap(({ names }) => names),
  unread: clauses.some((clause) => clause.unread),
});

/** One clause must hold, so a branch that states no service leaves the service open. */
const alternative = (clauses: QueryEvidence[]): QueryEvidence => {
  if (clauses.length === 0) return unread;
  const open = clauses.some(({ names }) => names.length === 0);
  return {
    names: open ? [] : clauses.flatMap(({ names }) => names),
    unread:
      clauses.some((clause) => clause.unread) ||
      (open && clauses.some(({ names }) => names.length > 0)),
  };
};

const isStated = (clause: Stated): clause is string[] => clause !== undefined;

/** Every clause must hold, so every service any of them states is stated. */
const allOf = (clauses: Stated[]): Stated => {
  const stated = clauses.filter(isStated);
  return stated.length > 0 ? stated.flat() : undefined;
};

const isEmpty = (value: Record<string, unknown>): boolean => Object.keys(value).length === 0;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value];

const serviceFieldOfColumn = (node: ESQLAstItem): string | undefined =>
  !Array.isArray(node) && isColumn(node) && node.args.every(isIdentifier)
    ? node.parts.join('.')
    : undefined;

const isValue = (node: ESQLAstItem): boolean =>
  !Array.isArray(node) &&
  ((isLiteral(node) && node.literalType !== 'param') ||
    (isList(node) &&
      node.values.every((value) => isLiteral(value) && value.literalType !== 'param')));

const mayTargetService = (field: string): boolean => {
  const unboosted = field.split('^', 1)[0];
  if (unboosted.includes('?')) return true;
  if (!unboosted.includes('*')) return SERVICE_PATHS.includes(unboosted);
  const pattern = nodeTypes.wildcard.buildNode(unboosted);
  return SERVICE_PATHS.some((path) => nodeTypes.wildcard.test(pattern, path));
};

const functionName = ({ name }: { name: string }): string =>
  (name.startsWith('`') && name.endsWith('`')
    ? name.slice(1, -1).replaceAll('``', '`')
    : name
  ).toLowerCase();

const SAFE_ESQL_FUNCTIONS: ReadonlySet<string> = new Set([
  '=',
  'as',
  '==',
  '!=',
  ':',
  'in',
  'not in',
  'like',
  'not like',
  'rlike',
  'not rlike',
  '<',
  '<=',
  '>',
  '>=',
  'and',
  'or',
  'not',
  'is null',
  'is not null',
  '+',
  '-',
  '*',
  '/',
  '%',
  'now',
  'date_diff',
  'date_trunc',
  'to_datetime',
  'count',
  'count_distinct',
  'avg',
  'sum',
  'min',
  'max',
  'first',
  'last',
  'values',
  'where',
  'case',
  'coalesce',
  'concat',
  'mv_concat',
  'mv_sort',
  'replace',
  'starts_with',
  'length',
  'to_lower',
  'to_string',
  'to_double',
  'floor',
  'round',
]);

const isCountAll = (root: ESQLAstItem | ESQLAstCommand, column: ESQLAstItem): boolean => {
  if (!isColumn(column) || column.parts.length !== 1 || column.parts[0] !== '*') return false;
  const parent = Walker.parent(root, column);
  return (
    parent?.type === 'function' &&
    functionName(parent) === 'count' &&
    parent.args.length === 1 &&
    parent.args[0] === column
  );
};

const isServiceFreeEsql = (node: ESQLAstItem | ESQLAstCommand): boolean =>
  Walker.find(
    node,
    (part) =>
      part.type === 'unknown' ||
      ('dialect' in part && part.dialect === 'promql') ||
      (part.type === 'function' && !SAFE_ESQL_FUNCTIONS.has(functionName(part))) ||
      (isColumn(part) &&
        !isCountAll(node, part) &&
        (serviceFieldOfColumn(part) === undefined ||
          mayTargetService(serviceFieldOfColumn(part) ?? '')))
  ) === undefined;

const isUnrelatedEsql = (node: ESQLAstItem): boolean =>
  Walker.findAll(node, isColumn).length > 0 && isServiceFreeEsql(node);

const ESQL_COMPARISONS = new Set([
  '==',
  '!=',
  ':',
  'in',
  'not in',
  'like',
  'not like',
  'rlike',
  'not rlike',
  '<',
  '<=',
  '>',
  '>=',
]);

/**
 * Reads `AND`, `OR`, `==`, `:` and `IN` on a service field. Any other part is unread, unless it
 * provably touches no service field.
 */
const readEsqlExpression = (node: ESQLAstItem): QueryEvidence => {
  if (Array.isArray(node) || !isBinaryExpression(node))
    return isUnrelatedEsql(node) ? noService : unread;
  const [left, right] = node.args;
  const operator = functionName(node);

  if (operator === 'and' || operator === 'or') {
    const clauses = [readEsqlExpression(left), readEsqlExpression(right)];
    return operator === 'and' ? allQueries(clauses) : alternative(clauses);
  }
  const field = serviceFieldOfColumn(left);
  if (field === undefined || !isValue(right)) return isUnrelatedEsql(node) ? noService : unread;
  if (!SERVICE_FIELDS.has(field)) {
    return ESQL_COMPARISONS.has(operator) && isUnrelatedEsql(node) ? noService : unread;
  }
  if (operator === ':' && !KEYWORD_SERVICE_FIELDS.has(field)) return unread;
  if ((operator === '==' || operator === ':') && !Array.isArray(right) && isStringLiteral(right)) {
    return { names: [right.valueUnquoted], unread: false };
  }
  if (
    !Array.isArray(right) &&
    operator === 'in' &&
    isList(right) &&
    right.values.length > 0 &&
    right.values.every(isStringLiteral)
  ) {
    return {
      names: right.values.filter(isStringLiteral).map(({ valueUnquoted }) => valueUnquoted),
      unread: false,
    };
  }
  return unread;
};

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

/** A plain `BY` column is an output reference. Any other use of a service field may restrict it. */
const statsMayRestrictService = (command: ESQLAstCommand): boolean =>
  command.args.some((arg) => {
    if (isOptionNode(arg) && arg.name === 'by') {
      return arg.args.some(
        (group) =>
          (isColumn(group) && serviceFieldOfColumn(group) === undefined) ||
          (!isColumn(group) && !isServiceFreeEsql(group))
      );
    }
    return !isServiceFreeEsql(arg);
  });

/**
 * Reads every `WHERE` after a plain `FROM`. A command that may filter on a service field, or give
 * it another meaning, marks the query unread. So does a service name in a `WHERE` that comes
 * after another command.
 */
const readEsql = (esql: unknown): QueryStatement => {
  const root = parseEsql(esql);
  if (root === undefined) return 'unparsable';
  if (!readsIndicesDirectly(root)) return unread;
  const clauses: QueryEvidence[] = [];
  let canReadWhere = true;
  for (const command of root.commands.slice(1)) {
    const name = command.name.toLowerCase();
    if (name === 'where') {
      const evidence = allQueries(command.args.map(readEsqlExpression));
      clauses.push(canReadWhere || evidence.names.length === 0 ? evidence : unread);
    } else if (['keep', 'drop', 'sort', 'limit'].includes(name)) {
      if (
        Walker.find(
          command,
          (node) =>
            node.type === 'unknown' ||
            (node.type === 'function' &&
              ('dialect' in node || !isFunctionExpression(node) || !isServiceFreeEsql(node)))
        ) !== undefined
      ) {
        clauses.push(unread);
      }
      canReadWhere = false;
    } else if (name === 'stats' || name === 'inline stats') {
      if (statsMayRestrictService(command)) clauses.push(unread);
      canReadWhere = false;
    } else if (['eval', 'rename'].includes(name) && isServiceFreeEsql(command)) {
      canReadWhere = false;
    } else {
      clauses.push(unread);
      canReadWhere = false;
    }
  }
  return allQueries(clauses);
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
  isAssignment(node) && SERVICE_FIELDS.has(serviceFieldOfColumn(node.args[0]) ?? '');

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
 * An exact value on a keyword service field, with no other option, states a name. Any other
 * condition on a service field is unread.
 */
const readDslLeaf = (clause: unknown, exact: boolean): QueryEvidence => {
  if (!isRecord(clause)) return unread;
  const entries = Object.entries(clause);
  if (entries.length !== 1) return unread;
  const [[field, condition]] = entries;
  if (!mayTargetService(field)) return noService;
  if (!exact || !KEYWORD_SERVICE_FIELDS.has(field)) return unread;
  const hasOptions = isRecord(condition) && Object.keys(condition).length !== 1;
  if (hasOptions) return unread;
  const values = toArray(isRecord(condition) ? (condition.value ?? condition.query) : condition);
  return values.length > 0 && values.every((value) => typeof value === 'string')
    ? { names: values.map(String), unread: false }
    : unread;
};

const readFieldList = (fields: unknown): QueryEvidence =>
  Array.isArray(fields) &&
  fields.length > 0 &&
  fields.every(
    (field) => typeof field === 'string' && field !== '_exists_' && !mayTargetService(field)
  )
    ? noService
    : unread;

const SAFE_QUERY_STRING_OPTIONS: ReadonlySet<string> = new Set([
  'query',
  'fields',
  'default_field',
  'boost',
  'analyzer',
  'default_operator',
  'lenient',
  'allow_leading_wildcard',
  'analyze_wildcard',
]);
const SAFE_MULTI_MATCH_OPTIONS: ReadonlySet<string> = new Set([
  'query',
  'fields',
  'type',
  'boost',
  'analyzer',
  'operator',
  'lenient',
]);

/**
 * Reads what a matching document must satisfy. A clause it cannot classify is unread, never
 * ignored. Optional `should` clauses do not restrict and state nothing.
 */
const readDsl = (query: unknown): QueryEvidence => {
  if (!isRecord(query)) return unread;
  if (isEmpty(query)) return noService;
  if (Object.keys(query).length !== 1) return unread;
  if (isRecord(query.bool)) {
    const {
      must,
      filter,
      should,
      must_not: mustNot,
      minimum_should_match: minimumShouldMatch,
    } = query.bool;
    const required = [...toArray(must), ...toArray(filter)].map(readDsl);
    const shouldClauses = toArray(should);
    if (shouldClauses.length > 0) {
      const minimum = minimumShouldMatch ?? (required.length === 0 ? 1 : 0);
      if (
        minimum === 1 ||
        minimum === '1' ||
        (required.length === 0 && (minimum === 0 || minimum === '0'))
      ) {
        required.push(alternative(shouldClauses.map(readDsl)));
      } else if (minimum !== 0 && minimum !== '0') required.push(unread);
    }
    const exclusions = toArray(mustNot).map(readDsl);
    if (exclusions.some(({ names, unread: unclassified }) => unclassified || names.length > 0)) {
      required.push(unread);
    }
    if (
      Object.keys(query.bool).some(
        (key) =>
          ![
            'must',
            'filter',
            'should',
            'must_not',
            'minimum_should_match',
            'boost',
            'adjust_pure_negative',
          ].includes(key)
      )
    ) {
      required.push(unread);
    }
    return allQueries(required);
  }
  if (isRecord(query.constant_score)) return readDsl(query.constant_score.filter);
  if (isRecord(query.nested)) {
    const child = readDsl(query.nested.query);
    return child.unread || child.names.length > 0 ? unread : noService;
  }
  if (isRecord(query.query_string)) {
    const { fields, default_field: defaultField, query: text } = query.query_string;
    if (
      typeof text !== 'string' ||
      text.includes(':') ||
      Object.keys(query.query_string).some((key) => !SAFE_QUERY_STRING_OPTIONS.has(key)) ||
      (typeof defaultField === 'string' &&
        (defaultField === '_exists_' || mayTargetService(defaultField)))
    )
      return unread;
    return fields === undefined
      ? readFieldList(defaultField === undefined ? [] : [defaultField])
      : readFieldList(fields);
  }
  if (isRecord(query.multi_match)) {
    return Object.keys(query.multi_match).every((key) => SAFE_MULTI_MATCH_OPTIONS.has(key))
      ? readFieldList(query.multi_match.fields)
      : unread;
  }
  if (isRecord(query.ids) || isRecord(query.match_all) || isRecord(query.match_none)) {
    return noService;
  }
  if (
    query.term !== undefined ||
    query.terms !== undefined ||
    query.match_phrase !== undefined ||
    query.match !== undefined
  ) {
    return readDslLeaf(query.term ?? query.terms ?? query.match_phrase ?? query.match, true);
  }
  if (query.exists !== undefined) {
    return isRecord(query.exists) && typeof query.exists.field === 'string'
      ? mayTargetService(query.exists.field)
        ? unread
        : noService
      : unread;
  }
  if (
    query.range !== undefined ||
    query.wildcard !== undefined ||
    query.prefix !== undefined ||
    query.regexp !== undefined ||
    query.fuzzy !== undefined
  ) {
    return readDslLeaf(
      query.range ?? query.wildcard ?? query.prefix ?? query.regexp ?? query.fuzzy,
      false
    );
  }
  return unread;
};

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
 * view of a saved search can hold them too, and a parent search can add both runtime fields and
 * filters, so it is not read. A saved data view is stored as its id only, so its runtime fields
 * cannot be seen from here.
 */
const mayRedefineFields = (params: Record<string, unknown>): boolean => {
  const hasEntries = (value: unknown) => isRecord(value) && !isEmpty(value);
  if (params.searchType === 'searchSource') {
    const { index, parent } = getSearchConfiguration(params);
    const hasScriptedField = (fields: unknown) =>
      isRecord(fields) &&
      Object.values(fields).some((field) => isRecord(field) && field.scripted === true);
    return (
      parent !== undefined ||
      (isRecord(index) && (hasEntries(index.runtimeFieldMap) || hasScriptedField(index.fields)))
    );
  }
  return hasEntries(parseDslBody(params.esQuery)?.runtime_mappings);
};

/** The saved search's query in a form `buildEsQuery` translates, or `undefined` when it has none. */
const toTranslatableQuery = (query: unknown): Query | [] | undefined => {
  if (query === undefined) return [];
  if (isQuery(query)) return ['kuery', 'lucene'].includes(query.language) ? query : undefined;
  // A legacy saved query: Lucene text or a query DSL object.
  return typeof query === 'string' || (isRecord(query) && !('language' in query))
    ? { language: 'lucene', query }
    : undefined;
};

/** What the rule's query states, for each of the three kinds of ES query rule. */
const readRuleQuery = (params: Record<string, unknown>): QueryStatement => {
  try {
    if (params.searchType === 'esqlQuery') {
      return readEsql(isRecord(params.esqlQuery) ? params.esqlQuery.esql : undefined);
    }
    if (params.searchType === 'searchSource') {
      if (mayRedefineFields(params)) return unread;
      const { query, filter, nonHighlightingFilters } = getSearchConfiguration(params);
      const translatable = toTranslatableQuery(query);
      // Kibana's own translation of a saved search: KQL and filter pills become query DSL.
      const translated = readDsl(
        buildEsQuery(
          undefined,
          translatable ?? [],
          [...toArray(filter), ...toArray(nonHighlightingFilters)].filter(isFilter),
          {
            // A leading wildcard is valid KQL here; without this the translation throws.
            allowLeadingWildcards: true,
            queryStringOptions: {},
            ignoreFilterIfFieldNotInIndex: false,
          }
        )
      );
      return translatable === undefined ? allQueries([translated, unread]) : translated;
    }
    const body = parseDslBody(params.esQuery);
    if (body === undefined) return 'unparsable';
    return mayRedefineFields(params) ? unread : readDsl(body.query);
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
    return !mayRedefineFields(params);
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
 * reads only what is stated outright: the alert's service group, or a positive service filter in
 * the rule's query, which a `service:` tag can contradict. It never infers a service from an
 * index, a dataset or a name.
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

  if (fromQuery?.unread && fromQuery.names.length > 0) return { status: 'ambiguous' };
  const stated = fromGroup ?? fromQuery?.names;
  if (stated === undefined || stated.length === 0) return { status: 'no_service_stated' };

  const exact = new Set(stated);
  if (exact.size !== 1) return { status: 'ambiguous' };

  const [value] = exact;
  const key = toKey(value);
  const tags = fromGroup === undefined ? (readTags(rule.tags) ?? []) : [];
  if (tags.some((tag) => toKey(tag) !== key)) return { status: 'ambiguous' };

  const [first, ...others] = knownServices.get(key) ?? [];
  if (first === undefined) return { status: 'unknown_service' };
  // A knowledge feature can name the same service with different casing than the raw field value.
  // Once two known names differ only in case, the query and every tag must give the exact one.
  const name =
    others.length === 0
      ? first
      : tags.every((tag) => tag === value)
        ? [first, ...others].find((candidate) => candidate === value)
        : undefined;
  return name === undefined
    ? { status: 'ambiguous' }
    : {
        status: 'resolved',
        entity: { type: 'service', name },
        statedBy: fromGroup === undefined ? 'rule' : 'alert_group',
      };
};
