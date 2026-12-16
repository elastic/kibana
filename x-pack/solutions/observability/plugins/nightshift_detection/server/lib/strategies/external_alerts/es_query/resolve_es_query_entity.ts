/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { fromKueryExpression } from '@kbn/es-query';
import type { Feature } from '@kbn/significant-events-schema';
import { getServiceName, isServiceFeature } from '../../service_features';

export type CandidateOrigin =
  | 'alert_group'
  | 'service_field'
  | 'workload_field'
  | 'dataset'
  | 'index_pattern'
  | 'rule_tag'
  | 'rule_name';

export interface Candidate {
  origin: CandidateOrigin;
  /** The value as written in the rule. */
  value: string;
  /** The field it was read from, when there is one. */
  field?: string;
}

export interface EsQueryRule {
  name: string;
  tags: string[];
  /** `kibana.alert.rule.parameters` of an `.es-query` alert. */
  params: Record<string, unknown>;
}

export interface Resolution {
  status: 'resolved' | 'ambiguous' | 'unknown_entity' | 'no_candidate' | 'unparsable';
  entity?: { type: 'service'; name: string };
  matchedBy?: Candidate;
  candidates: Candidate[];
  indexPatterns: string[];
}

/** Strongest first. A weaker origin is only used when no stronger one names a known service. */
export const ORIGIN_ORDER: readonly CandidateOrigin[] = [
  'alert_group',
  'service_field',
  'workload_field',
  'dataset',
  'index_pattern',
  'rule_tag',
  'rule_name',
];

/** `service.name` at any depth, and the `service_name` spelling custom logs use. */
const SERVICE_FIELD = /(^|\.)service[._-]name$/;

/**
 * Fields that name a workload. Pod names are left out: they carry a generated suffix.
 */
const WORKLOAD_FIELD =
  /^(?:(?:kubernetes|k8s)\.(?:deployment|statefulset|daemonset|cronjob|job|container)\.name|container\.name|kubernetes\.labels\..+)$/;

const DATASET_FIELDS = new Set(['data_stream.dataset', 'event.dataset']);

/**
 * Names of data types and integrations, not of services. A knowledge base can hold a "service"
 * called `apm` or `kubernetes`; an index or dataset with that name says what kind of data the rule
 * reads, not what it is about. Applied to every origin except an explicit service or workload filter.
 */
const GENERIC_NAMES = new Set([
  'apm',
  'logs',
  'metrics',
  'traces',
  'synthetics',
  'system',
  'kubernetes',
  'prometheus',
  'docker',
  'generic',
  'otel',
]);

/** Two letter names (`kb`, `ml`, `es`) are abbreviations; they match a knowledge base entry by accident. */
const MIN_NAME_LENGTH = 3;

/** A tag or a bracket in the rule name is a weak hint; very short ones (`ml`, `qa`) match by accident. */
const MIN_WEAK_NAME_LENGTH = 4;

const EXPLICIT_ORIGINS: ReadonlySet<CandidateOrigin> = new Set([
  'alert_group',
  'service_field',
  'workload_field',
]);
const WEAK_ORIGINS: ReadonlySet<CandidateOrigin> = new Set(['rule_tag', 'rule_name']);

const isUsable = ({ origin, value }: Candidate): boolean => {
  const name = normalizeName(value);
  if (name.length < MIN_NAME_LENGTH || hasWildcard(value)) return false;
  if (!EXPLICIT_ORIGINS.has(origin) && GENERIC_NAMES.has(name)) return false;
  if (WEAK_ORIGINS.has(origin) && name.length < MIN_WEAK_NAME_LENGTH) return false;
  return true;
};

const originOfField = (field: string): CandidateOrigin | undefined => {
  if (SERVICE_FIELD.test(field)) return 'service_field';
  if (WORKLOAD_FIELD.test(field)) return 'workload_field';
  if (DATASET_FIELDS.has(field)) return 'dataset';
  return undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasWildcard = (value: string): boolean => /[*?]/.test(value);

/** Lowercase, and `_` or spaces as `-`, so `Project_API` and `project-api` are the same name. */
export const normalizeName = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-');

// ---------------------------------------------------------------------------------------------
// ES|QL

const EQUALITY_OPERATORS = new Set(['==', 'in', ':', 'match']);

const literalText = (node: unknown): string | undefined => {
  if (!isRecord(node) || node.type !== 'literal') return undefined;
  if (typeof node.valueUnquoted === 'string') return node.valueUnquoted;
  if (typeof node.value === 'string') return node.value.replace(/^"+|"+$/g, '');
  return undefined;
};

const columnName = (node: unknown): string | undefined => {
  if (!isRecord(node) || node.type !== 'column') return undefined;
  if (Array.isArray(node.parts) && node.parts.every((part) => typeof part === 'string')) {
    return (node.parts as string[]).join('.');
  }
  return typeof node.name === 'string' ? node.name : undefined;
};

const literalValues = (node: unknown): string[] => {
  if (Array.isArray(node)) return node.flatMap(literalValues);
  if (isRecord(node) && node.type === 'list' && Array.isArray(node.values)) {
    return node.values.flatMap(literalValues);
  }
  const text = literalText(node);
  return text === undefined ? [] : [text];
};

const walkEsql = (node: unknown, negated: boolean, out: Candidate[]): void => {
  if (Array.isArray(node)) {
    node.forEach((child) => walkEsql(child, negated, out));
    return;
  }
  if (!isRecord(node)) return;

  if (node.type === 'function' && typeof node.name === 'string' && Array.isArray(node.args)) {
    const name = node.name.toLowerCase();
    const isNegative = negated || name === 'not' || name === '!=' || name.startsWith('not ');
    if (!isNegative && EQUALITY_OPERATORS.has(name)) {
      const [left, ...right] = node.args;
      const field = columnName(Array.isArray(left) ? left[0] : left);
      const origin = field === undefined ? undefined : originOfField(field);
      if (field !== undefined && origin !== undefined) {
        literalValues(right).forEach((value) => out.push({ origin, value, field }));
      }
    }
    walkEsql(node.args, isNegative, out);
    return;
  }

  if (Array.isArray(node.args)) walkEsql(node.args, negated, out);
  if (Array.isArray(node.commands)) walkEsql(node.commands, negated, out);
};

const readEsql = (
  esql: string
): { candidates: Candidate[]; indexPatterns: string[] } | undefined => {
  let parsed: ReturnType<typeof Parser.parse>;
  try {
    parsed = Parser.parse(esql);
  } catch (error) {
    return undefined;
  }
  const { root } = parsed;
  const candidates: Candidate[] = [];
  const indexPatterns: string[] = [];
  for (const command of root.commands) {
    if (!isRecord(command) || typeof command.name !== 'string') continue;
    const commandName = command.name.toLowerCase();
    if (commandName === 'from' || commandName === 'ts') {
      const collect = (node: unknown): void => {
        if (Array.isArray(node)) return node.forEach(collect);
        if (!isRecord(node)) return;
        if (node.type === 'source' && typeof node.name === 'string') indexPatterns.push(node.name);
        if (Array.isArray(node.args)) collect(node.args);
      };
      collect(command.args);
    }
    // Only filters on raw documents name a thing; a WHERE after STATS filters an aggregate.
    if (commandName === 'stats' || commandName === 'inlinestats') break;
    if (commandName === 'where') walkEsql(command.args, false, candidates);
  }
  if (root.commands.length === 0) return undefined;
  return { candidates, indexPatterns };
};

// ---------------------------------------------------------------------------------------------
// KQL (saved search rules)

const walkKuery = (node: unknown, negated: boolean, out: Candidate[]): void => {
  if (!isRecord(node) || node.type !== 'function' || !Array.isArray(node.arguments)) return;
  if (node.function === 'not') {
    node.arguments.forEach((child) => walkKuery(child, true, out));
    return;
  }
  if (node.function === 'is' && !negated) {
    const [fieldNode, valueNode] = node.arguments;
    const field =
      isRecord(fieldNode) && typeof fieldNode.value === 'string' ? fieldNode.value : undefined;
    const value = isRecord(valueNode) && valueNode.type === 'literal' ? valueNode.value : undefined;
    const origin = field === undefined ? undefined : originOfField(field);
    if (field !== undefined && origin !== undefined && typeof value === 'string') {
      out.push({ origin, value, field });
    }
    return;
  }
  node.arguments.forEach((child) => walkKuery(child, negated, out));
};

const readKuery = (query: string): Candidate[] | undefined => {
  if (query.trim() === '') return [];
  try {
    const out: Candidate[] = [];
    walkKuery(fromKueryExpression(query), false, out);
    return out;
  } catch (error) {
    return undefined;
  }
};

/** A Kibana filter pill: `meta.key` and `meta.params.query` or `query.match_phrase`. */
const readFilterPills = (filters: unknown): Candidate[] => {
  if (!Array.isArray(filters)) return [];
  const out: Candidate[] = [];
  for (const filter of filters) {
    if (!isRecord(filter) || !isRecord(filter.meta)) continue;
    const { key, negate, disabled, params } = filter.meta;
    if (negate === true || disabled === true || typeof key !== 'string') continue;
    const origin = originOfField(key);
    if (origin === undefined) continue;
    const values = Array.isArray(params) ? params : isRecord(params) ? [params.query] : [params];
    values
      .filter((value): value is string => typeof value === 'string')
      .forEach((value) => out.push({ origin, value, field: key }));
  }
  return out;
};

// ---------------------------------------------------------------------------------------------
// Query DSL

const TERM_QUERIES = new Set(['term', 'terms', 'match', 'match_phrase']);

const walkDsl = (node: unknown, negated: boolean, out: Candidate[]): void => {
  if (Array.isArray(node)) {
    node.forEach((child) => walkDsl(child, negated, out));
    return;
  }
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'must_not') {
      walkDsl(value, true, out);
    } else if (TERM_QUERIES.has(key) && isRecord(value) && !negated) {
      for (const [field, condition] of Object.entries(value)) {
        const origin = originOfField(field);
        if (origin === undefined) continue;
        const raw = isRecord(condition) ? (condition.value ?? condition.query) : condition;
        (Array.isArray(raw) ? raw : [raw])
          .filter((item): item is string => typeof item === 'string')
          .forEach((item) => out.push({ origin, value: item, field }));
      }
    } else if (
      key === 'query_string' &&
      isRecord(value) &&
      typeof value.query === 'string' &&
      !negated
    ) {
      // Lucene syntax: KQL reads the simple `field:value` and `field:"value"` forms the same way.
      out.push(...(readKuery(value.query) ?? []));
    } else {
      walkDsl(value, negated, out);
    }
  }
};

// ---------------------------------------------------------------------------------------------
// Index patterns, tags, rule name

const INDEX_TYPE_PREFIX = /^(logs|metrics|traces|service|cluster|filebeat|metricbeat)-/;

/** `logging-*:service-allocator-*` gives `allocator`; `logs-iam-service.log-default` gives `iam-service`. */
export const nameFromIndexPattern = (pattern: string): string | undefined => {
  const withoutCluster = pattern.includes(':')
    ? pattern.slice(pattern.lastIndexOf(':') + 1)
    : pattern;
  const name = withoutCluster
    .replace(/^\.ds-/, '')
    .replace(INDEX_TYPE_PREFIX, '')
    .replace(/[-.]?\*.*$/, '')
    .replace(/-(default|prod|production)$/, '')
    .replace(/\.(log|logs|otel)$/, '');
  return name.length >= 3 && !hasWildcard(name) ? name : undefined;
};

/** `elasticsearch.node.stats` also names `elasticsearch`; `agentless.log` names `agentless`. */
const datasetNames = (dataset: string): string[] => {
  const [first] = dataset.split('.');
  return first !== dataset ? [dataset, first] : [dataset];
};

const tagCandidates = (tags: string[]): Candidate[] =>
  tags.flatMap((tag): Candidate[] => {
    const service = /^service(?:\.name)?:(.+)$/.exec(tag);
    if (service) return [{ origin: 'service_field', value: service[1], field: 'tag' }];
    return tag.includes(':') ? [] : [{ origin: 'rule_tag', value: tag }];
  });

const ruleNameCandidates = (name: string): Candidate[] =>
  [...name.matchAll(/\[([^\]]+)\]/g)].map((match) => ({ origin: 'rule_name', value: match[1] }));

// ---------------------------------------------------------------------------------------------

const toStringList = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(toStringList);
  if (isRecord(value) && typeof value.title === 'string') return [value.title];
  return [];
};

const flattenKeys = (value: unknown, prefix = ''): Array<[string, unknown]> =>
  isRecord(value)
    ? Object.entries(value).flatMap(([key, child]) => flattenKeys(child, `${prefix}${key}.`))
    : [[prefix.replace(/\.$/, ''), value]];

/**
 * A rule grouped by a service field has one alert per service, so the alert's own group value says
 * which service this alert is about. It wins over anything the rule says.
 */
const groupCandidates = (grouping: unknown): Candidate[] =>
  flattenKeys(grouping)
    .filter(([field, value]) => SERVICE_FIELD.test(field) && typeof value === 'string')
    .map(([field, value]) => ({ origin: 'alert_group', value: value as string, field }));

/** Everything in an ES query rule that could name what the rule is about, with where it came from. */
export const extractCandidates = (
  rule: EsQueryRule,
  alertGrouping?: unknown
): { candidates: Candidate[]; indexPatterns: string[]; parsed: boolean } => {
  const { params } = rule;
  const candidates: Candidate[] = [];
  let indexPatterns: string[] = [];
  let parsed = true;

  if (params.searchType === 'esqlQuery') {
    const esql = isRecord(params.esqlQuery) ? params.esqlQuery.esql : undefined;
    const read = typeof esql === 'string' ? readEsql(esql) : undefined;
    if (read) {
      candidates.push(...read.candidates);
      indexPatterns = read.indexPatterns;
    } else {
      parsed = false;
    }
  } else if (params.searchType === 'searchSource') {
    const config = isRecord(params.searchConfiguration) ? params.searchConfiguration : {};
    indexPatterns = toStringList(config.index);
    const query = isRecord(config.query) ? config.query : {};
    if (typeof query.query === 'string' && query.language !== 'lucene') {
      const read = readKuery(query.query);
      if (read) candidates.push(...read);
      else parsed = false;
    } else if (typeof query.query === 'string') {
      candidates.push(...(readKuery(query.query) ?? []));
    }
    candidates.push(...readFilterPills(config.filter));
  } else {
    indexPatterns = toStringList(params.index);
    try {
      walkDsl(JSON.parse(String(params.esQuery)), false, candidates);
    } catch (error) {
      parsed = false;
    }
  }

  const expanded = candidates.flatMap((candidate): Candidate[] =>
    candidate.origin === 'dataset'
      ? datasetNames(candidate.value).map((value) => ({ ...candidate, value }))
      : [candidate]
  );
  for (const pattern of indexPatterns) {
    const name = nameFromIndexPattern(pattern);
    if (name) expanded.push({ origin: 'index_pattern', value: name, field: pattern });
  }
  expanded.push(...tagCandidates(rule.tags), ...ruleNameCandidates(rule.name));
  expanded.unshift(...groupCandidates(alertGrouping));

  return {
    candidates: expanded.filter(isUsable),
    indexPatterns,
    parsed,
  };
};

/**
 * The service an ES query rule is about, when the rule names exactly one service the engine knows.
 * Matching is exact on the normalized name. A partial or family match never counts.
 */
export const resolveEsQueryEntity = (
  rule: EsQueryRule,
  knownServices: ReadonlyMap<string, string>,
  /** `kibana.alert.grouping` of the alert, when the rule groups its alerts. */
  alertGrouping?: unknown
): Resolution => {
  const { candidates, indexPatterns, parsed } = extractCandidates(rule, alertGrouping);
  if (candidates.length === 0) {
    return { status: parsed ? 'no_candidate' : 'unparsable', candidates, indexPatterns };
  }
  for (const origin of ORIGIN_ORDER) {
    const matches = candidates
      .filter((candidate) => candidate.origin === origin)
      .map((candidate) => ({ candidate, name: knownServices.get(normalizeName(candidate.value)) }))
      .filter((match): match is { candidate: Candidate; name: string } => match.name !== undefined);
    const names = new Set(matches.map(({ name }) => name));
    if (names.size === 1) {
      const [{ candidate, name }] = matches;
      return {
        status: 'resolved',
        entity: { type: 'service', name },
        matchedBy: candidate,
        candidates,
        indexPatterns,
      };
    }
    if (names.size > 1) return { status: 'ambiguous', candidates, indexPatterns };
    // The rule says in its own filter what it is about, and the engine does not know it. A weaker
    // hint, such as the index it reads, would then name the wrong thing.
    if (origin === 'workload_field' && candidates.some((c) => EXPLICIT_ORIGINS.has(c.origin))) {
      return { status: 'unknown_entity', candidates, indexPatterns };
    }
  }
  return { status: 'unknown_entity', candidates, indexPatterns };
};

/**
 * The services a rule can resolve to: normalized name to the name the engine stores. Features come
 * most confident first, so the first one keeps a name two of them share.
 */
export const toKnownServices = (features: readonly Feature[]): Map<string, string> => {
  const known = new Map<string, string>();
  for (const feature of features) {
    if (!isServiceFeature(feature)) continue;
    const name = getServiceName(feature);
    const key = normalizeName(name);
    if (!known.has(key)) known.set(key, name);
  }
  return known;
};
