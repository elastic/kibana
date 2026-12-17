/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { trim } from 'lodash';
import { matchWildcardPattern } from '@kbn/std';
import type { ESQLSourceTree } from './get_index_pattern_from_query';
import {
  flattenESQLSourceTree,
  getAnySourceCommandFromESQLQuery,
  getSourceCommandQueryFromESQLQuery,
  getSourceTreeFromESQLQuery,
} from './get_index_pattern_from_query';
import { getProjectRoutingFromEsqlQuery } from './set_instructions_helpers';

const PINNABLE_SOURCE_COMMANDS = new Set(['FROM', 'TS', 'PROMQL', 'EQL']);

/** Strip the quoting ES|QL allows around source names (`"metrics-*:metrics-*"`). */
const normalizeSource = (source: string): string => trim(source.trim(), '"\'`');

const parseSources = (value: string): string[] =>
  value.split(',').map(normalizeSource).filter(Boolean);

const isExclusion = (source: string): boolean => source.startsWith('-');

/**
 * The sources a query reads rows from, in subqueries at any depth and in the LET bindings it
 * reads included; filter subqueries (`WHERE id IN (FROM allowed-*)`) are checked on their own. A
 * PROMQL query without an `index` parameter reads the PROMQL default pattern.
 */
const getQuerySources = (query: string): string[] => {
  const tree = getSourceTreeFromESQLQuery(query);
  return tree ? flattenESQLSourceTree(tree).map(normalizeSource).filter(Boolean) : [];
};

/**
 * Returns a function that numbers source trees, equal for trees with the same sources and
 * exclusions in the same places: the sources of a command in any order, its subqueries in the
 * same order. With `withFilters`, the filter subqueries count too, in any order; without, they
 * are left out. A subtree shared by LET references is numbered once, and a stack replaces
 * recursion, as a LET chain can be as long as the query.
 */
const createSourceTreeNumbering = ({
  withFilters,
}: {
  withFilters: boolean;
}): ((tree: ESQLSourceTree) => number | undefined) => {
  const numberByKey = new Map<string, number>();
  const numbers = new Map<ESQLSourceTree, number>();
  const numberOf = (tree: ESQLSourceTree): number => numbers.get(tree) ?? -1;
  const childrenOf = (node: ESQLSourceTree): ESQLSourceTree[] =>
    withFilters ? [...node.subqueries, ...node.processingSubqueries] : node.subqueries;

  return (tree) => {
    const pending = [tree];
    while (pending.length > 0) {
      const node = pending[pending.length - 1];
      const unnumbered = numbers.has(node)
        ? []
        : childrenOf(node).filter((subquery) => !numbers.has(subquery));
      if (unnumbered.length > 0) {
        pending.push(...unnumbered);
      } else {
        pending.pop();
        if (!numbers.has(node)) {
          // Subqueries are told apart by position only, as edits change their pipelines.
          const key = JSON.stringify([
            [...new Set(node.sources.map(normalizeSource))].sort(),
            node.subqueries.map(numberOf),
            ...(withFilters ? [node.processingSubqueries.map(numberOf).sort((a, b) => a - b)] : []),
          ]);
          const number = numberByKey.get(key) ?? numberByKey.size;
          numberByKey.set(key, number);
          numbers.set(node, number);
        }
      }
    }
    return numbers.get(tree);
  };
};

/**
 * The filter subqueries of a tree (`WHERE id IN (FROM allowed-*)`), in its source command, its
 * subqueries and its LET bindings at any depth. Each is a whole tree, with its own subqueries.
 */
const getFilterSubqueries = (tree: ESQLSourceTree): ESQLSourceTree[] => {
  const filters: ESQLSourceTree[] = [];
  const visited = new Set<ESQLSourceTree>();
  const pending = [tree];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (!visited.has(next)) {
      visited.add(next);
      filters.push(...next.processingSubqueries);
      pending.push(...next.subqueries);
    }
  }
  return filters;
};

/** Every source a tree reads, its filter subqueries included. */
const getAllSources = (tree: ESQLSourceTree): string[] => {
  const sources = new Set<string>();
  const visited = new Set<ESQLSourceTree>();
  const pending = [tree];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (!visited.has(next)) {
      visited.add(next);
      next.sources.map(normalizeSource).forEach((source) => sources.add(source));
      pending.push(...next.subqueries, ...next.processingSubqueries);
    }
  }
  return [...sources].filter(Boolean);
};

const quoteList = (sources: string[]): string => sources.map((source) => `"${source}"`).join(', ');

/** Errors by rule: the query's sources, its source command and its project routing. */
type RuleErrors = Partial<Record<'sources' | 'command' | 'routing', string>>;

const joinErrors = (errors: RuleErrors): string | undefined => {
  const messages = Object.values(errors).filter((error): error is string => Boolean(error));
  return messages.length > 0 ? messages.join('\n') : undefined;
};

export interface ValidateQueryTargetParams {
  /** The generated query. */
  query: string;
  /** The sources the query must read, exactly as they follow the source command. */
  target: string;
  /**
   * When true, the query must read every source of the target, not only a subset of it, e.g.
   * when it edits a query that reads the target.
   */
  requireAllSources?: boolean;
  /** When set, the query must use this source command (`FROM`, `TS` or `PROMQL`). */
  sourceCommand?: string;
  /**
   * A string: the query must keep `SET project_routing` with this value. `null`: the query must
   * not set one. Not checked when undefined.
   */
  projectRouting?: string | null;
}

const findSourceError = (
  query: string,
  target: string,
  requireAllSources: boolean
): string | undefined => {
  const expected = parseSources(target);
  const actual = getQuerySources(query);

  // Nothing to compare: a sourceless query (`ROW`, `SHOW`) or one the parser could not
  // extract sources from. Left to the regular validation step.
  if (expected.length === 0 || actual.length === 0) {
    return undefined;
  }

  const expectedSources = new Set(expected);
  const actualSources = new Set(actual);
  const unexpected = actual.filter((source) => !expectedSources.has(source));
  // Dropping an exclusion silently widens the data the query reads.
  const droppedExclusions = expected.filter(
    (source) => isExclusion(source) && !actualSources.has(source)
  );
  const droppedSources = requireAllSources
    ? expected.filter((source) => !isExclusion(source) && !actualSources.has(source))
    : [];

  if (unexpected.length > 0) {
    return `The query reads from ${quoteList(
      unexpected
    )}, which is not the requested index. The source command must read from exactly "${target}" — use that name verbatim, including any wildcards and any "cluster:" remote prefix. Narrow the results with a WHERE clause instead of changing the source.`;
  }
  if (droppedSources.length > 0) {
    return `The query no longer reads ${quoteList(
      droppedSources
    )}. The source command must read from exactly "${target}" — keep every source and exclusion verbatim, and narrow the results with a WHERE clause instead.`;
  }
  if (droppedExclusions.length > 0) {
    return `The query drops the exclusion ${quoteList(
      droppedExclusions
    )}. The source command must read from exactly "${target}" — keep every source and exclusion verbatim.`;
  }
  return undefined;
};

const findSourceCommandError = (query: string, sourceCommand: string): string | undefined => {
  const expected = sourceCommand.toUpperCase();
  const actual = getAnySourceCommandFromESQLQuery(query);
  if (!actual || !PINNABLE_SOURCE_COMMANDS.has(actual) || actual === expected) {
    return undefined;
  }
  return `The query starts with ${actual}, but it must keep the ${expected} source command of the original query.`;
};

const findProjectRoutingError = (
  query: string,
  projectRouting: string | null
): string | undefined => {
  const actual = getProjectRoutingFromEsqlQuery(query) ?? null;
  if (actual === projectRouting) {
    return undefined;
  }
  if (projectRouting === null) {
    return 'The query must not set project_routing: the original query reads the projects selected in the editor.';
  }
  return `The query must keep \`SET project_routing = "${projectRouting}";\` before the source command${
    actual ? `, not "${actual}"` : ''
  }.`;
};

/**
 * Finds a query whose sources sit in other places than in the reference query, e.g. an
 * exclusion moved out of the subquery it constrained, or into another branch. Filter subqueries
 * are left to {@link findFilterSourceError}.
 */
const findSourceStructureError = (query: string, referenceQuery: string): string | undefined => {
  const actual = getSourceTreeFromESQLQuery(query);
  const expected = getSourceTreeFromESQLQuery(referenceQuery);
  if (!actual || !expected) {
    return undefined;
  }
  const numberOf = createSourceTreeNumbering({ withFilters: false });
  if (numberOf(actual) === numberOf(expected)) {
    return undefined;
  }
  return `The query moves sources or exclusions between the source command and its subqueries, or reorders the subqueries. Keep each one where the original query has it, with the subqueries in the same order: "${getSourceCommandQueryFromESQLQuery(
    referenceQuery
  )}".`;
};

/**
 * Finds a filter subquery (`WHERE id IN (FROM allowed-*)`) that reads other data. Edits add and
 * remove filters like any WHERE condition, so each filter of the query must either be one of the
 * reference query, with the same sources and exclusions in the same places, or read only sources
 * of the target, with all of its exclusions.
 */
const findFilterSourceError = (
  query: string,
  target: string,
  referenceQuery: string | undefined
): string | undefined => {
  const tree = getSourceTreeFromESQLQuery(query);
  const filters = tree ? getFilterSubqueries(tree) : [];
  const expected = parseSources(target);
  if (filters.length === 0 || expected.length === 0) {
    return undefined;
  }

  const numberOf = createSourceTreeNumbering({ withFilters: true });
  const referenceTree = referenceQuery ? getSourceTreeFromESQLQuery(referenceQuery) : undefined;
  const referenceFilters = new Set(
    (referenceTree ? getFilterSubqueries(referenceTree) : []).map(numberOf)
  );
  const readsOnlyTarget = (sources: string[]) =>
    sources.every((source) => isExclusion(source) || expected.includes(source)) &&
    expected.filter(isExclusion).every((exclusion) => sources.includes(exclusion));
  const unexpected = filters
    .filter((filter) => !referenceFilters.has(numberOf(filter)))
    .map(getAllSources)
    .filter((sources) => !readsOnlyTarget(sources));
  if (unexpected.length === 0) {
    return undefined;
  }
  return `A filter subquery such as "WHERE … IN (FROM …)" reads ${quoteList([
    ...new Set(unexpected.flat()),
  ])}. Keep the filter subqueries of the original query as they are, and read only "${target}", with every exclusion, in a new one.`;
};

const findRuleErrors = ({
  query,
  target,
  requireAllSources = false,
  sourceCommand,
  projectRouting,
  referenceQuery,
}: ValidateQueryTargetParams & { referenceQuery?: string }): RuleErrors => {
  const errors: RuleErrors = {};
  const sources =
    findSourceError(query, target, requireAllSources) ??
    findFilterSourceError(query, target, referenceQuery);
  const command = sourceCommand ? findSourceCommandError(query, sourceCommand) : undefined;
  const routing =
    projectRouting !== undefined ? findProjectRoutingError(query, projectRouting) : undefined;
  if (sources) errors.sources = sources;
  if (command) errors.command = command;
  if (routing) errors.routing = routing;
  return errors;
};

/**
 * Checks that a generated query reads only from the target it was grounded against (with
 * `requireAllSources`, from all of it), and optionally that it keeps the same source command and
 * `SET project_routing`. Sources in subqueries at any depth and in the LET bindings the query
 * reads count, a filter subquery (`WHERE id IN (FROM …)`) may read only target sources with all of
 * the target's exclusions, and a PROMQL query without an `index` parameter reads the PROMQL
 * default pattern.
 *
 * Neither guardrail in a generation loop catches a hallucinated source: the ES|QL validator
 * skips its unknown-source check for names containing a wildcard, and Elasticsearch answers a
 * wildcard matching nothing with an empty result rather than an error. A query against an
 * invented `something*` pattern therefore passes validation and execution unnoticed.
 *
 * Returns a message to feed back to the model, or undefined when the query is grounded.
 */
export const validateQueryTarget = (params: ValidateQueryTargetParams): string | undefined =>
  joinErrors(findRuleErrors(params));

/**
 * Whether a source of a query reads a source name, ignoring its `::` selector. The wildcard match
 * runs in linear time and ignores letter case, which index, alias and data stream names, always
 * lowercase, never depend on.
 */
const readsName = (source: string, name: string): boolean => {
  const [pattern] = source.split('::');
  return pattern.includes('*') ? matchWildcardPattern({ pattern, str: name }) : pattern === name;
};

/** The `::` selector of a source: `data` unless it names another one, such as `failures`. */
const getSelector = (source: string): string => source.split('::')[1] ?? 'data';

/** Whether a source of a query exists in a list of source names; a pattern must match one. */
const sourceExists = (source: string, availableSources: string[]): boolean =>
  availableSources.some((name) => readsName(source, name));

/**
 * Whether a source reads only data the target already reads: each listed name it reads is read
 * by a target source with the same selector, and by no exclusion of the target. Over `logs-*`,
 * `logs-errors-default` reads nothing new; `logs-*::failures` and a source matching no listed
 * name do.
 */
const readsOnlyTargetData = (
  source: string,
  target: string[],
  availableSources: string[]
): boolean => {
  const selector = getSelector(source);
  const inclusions = target.filter(
    (targetSource) =>
      !isExclusion(targetSource) && [selector, '*'].includes(getSelector(targetSource))
  );
  const exclusions = target.filter(isExclusion).map((exclusion) => exclusion.slice(1));
  const names = availableSources.filter((name) => readsName(source, name));
  return (
    names.length > 0 &&
    names.every(
      (name) =>
        inclusions.some((inclusion) => readsName(inclusion, name)) &&
        !exclusions.some((exclusion) => readsName(exclusion, name))
    )
  );
};

/** The outcome of {@link checkQuerySources}. */
export type QuerySourcesCheck =
  /** The query reads the target (or has no sources to compare). */
  | { status: 'kept' }
  /**
   * The query reads data outside the target from sources that all exist, or only adds exclusions
   * to the target. `target` is what it reads, as written.
   */
  | { status: 'switched'; target: string }
  /** The query breaks the rules: `error` is the message to feed back to the model. */
  | { status: 'invalid'; error: string };

export interface CheckQuerySourcesParams {
  /** The generated query. */
  query: string;
  /** The sources the query is expected to read, exactly as they follow the source command. */
  target: string;
  /**
   * The query being edited. When set, a query that keeps the target must also keep each source
   * and exclusion in the same place: the source command or the same subquery. Its filter
   * subqueries (`WHERE id IN (FROM allowed-*)`) may be kept as they are, besides new ones over
   * the target.
   */
  referenceQuery?: string;
  /**
   * The names of every source the query may switch to. When set, the query may read other
   * sources instead of the target, as long as each source it adds is in this list (a pattern must
   * match at least one) and one of them reads a name the target doesn't. Without it, the query
   * must read exactly the target.
   */
  availableSources?: string[];
  /**
   * Decides whether a switch to the given sources was asked for; a switch it rejects is invalid.
   * Without it, every switch to existing sources is accepted.
   */
  allowSwitch?: (target: string) => boolean;
  /** When set, the query must use this source command (`FROM`, `TS` or `PROMQL`). */
  sourceCommand?: string;
  /**
   * A string: the query must keep `SET project_routing` with this value. `null`: the query must
   * not set one. Not checked when undefined.
   */
  projectRouting?: string | null;
}

const toCheck = (errors: RuleErrors, valid: QuerySourcesCheck): QuerySourcesCheck => {
  const error = joinErrors(errors);
  return error ? { status: 'invalid', error } : valid;
};

/**
 * Checks the sources of a query generated as an edit of another one. Reading exactly the target
 * (and, with `referenceQuery`, in the same places) is `kept`. Reading data outside the target, or
 * only adding exclusions to it, is `switched` when `availableSources` lists every added source
 * and `allowSwitch` accepts the switch, and `invalid` otherwise. Reading less of the target
 * without reading new data is `invalid`, as the results are narrowed with a WHERE clause instead:
 * dropping a source or an exclusion, or replacing `logs-*` with `logs-errors-default`, which it
 * already reads. So is a switch that keeps a source of the target but drops one of its
 * exclusions. The source command and project routing checks of {@link validateQueryTarget} apply
 * in every case.
 */
export const checkQuerySources = ({
  query,
  target,
  referenceQuery,
  availableSources,
  allowSwitch,
  sourceCommand,
  projectRouting,
}: CheckQuerySourcesParams): QuerySourcesCheck => {
  const expected = parseSources(target);
  const actual = getQuerySources(query);
  const added = actual.filter((source) => !expected.includes(source));
  const dropped = expected.filter((source) => !actual.includes(source));
  // Only a source that reads new data makes a switch, whatever words the request shares with its
  // name; without one, the query may add exclusions but drop nothing.
  const isSwitch =
    availableSources !== undefined &&
    expected.length > 0 &&
    actual.length > 0 &&
    added.length > 0 &&
    (added.some(
      (source) => !isExclusion(source) && !readsOnlyTargetData(source, expected, availableSources)
    ) ||
      (added.every(isExclusion) && dropped.length === 0));

  if (!isSwitch) {
    const errors = findRuleErrors({
      query,
      target,
      requireAllSources: true,
      sourceCommand,
      projectRouting,
      referenceQuery,
    });
    const structureError =
      !errors.sources && referenceQuery
        ? findSourceStructureError(query, referenceQuery)
        : undefined;
    return toCheck(structureError ? { ...errors, sources: structureError } : errors, {
      status: 'kept',
    });
  }

  const switchedTarget = actual.join(',');
  if (allowSwitch && !allowSwitch(switchedTarget)) {
    return {
      status: 'invalid',
      error: `The request does not ask for other data, so the query must keep reading exactly "${target}". Narrow the results with a WHERE clause instead of changing the source.`,
    };
  }

  // The target's own sources were read by the query being edited, so only added ones must exist.
  const missing = added.filter(
    (source) => !isExclusion(source) && !sourceExists(source, availableSources)
  );
  if (missing.length > 0) {
    return {
      status: 'invalid',
      error: `${quoteList(missing)} ${
        missing.length > 1 ? 'match' : 'matches'
      } no source. Read only sources from the list of available sources, or keep reading "${target}".`,
    };
  }

  const errors = findRuleErrors({
    query,
    target: switchedTarget,
    requireAllSources: true,
    sourceCommand,
    projectRouting,
    referenceQuery,
  });
  // Which source an exclusion constrains is not checked: keeping one that no longer applies is
  // harmless, while dropping one that does silently widens the data the query reads.
  const keepsTargetSource = actual.some(
    (source) => !isExclusion(source) && expected.includes(source)
  );
  const droppedExclusions = dropped.filter(isExclusion);
  const exclusionError =
    keepsTargetSource && droppedExclusions.length > 0
      ? `The query drops the exclusion ${quoteList(
          droppedExclusions
        )} while it still reads sources of "${target}". Keep every exclusion of the sources it keeps.`
      : undefined;
  return toCheck(exclusionError ? { ...errors, sources: exclusionError } : errors, {
    status: 'switched',
    target: switchedTarget,
  });
};
