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

const PINNABLE_SOURCE_COMMANDS = new Set(['FROM', 'TS', 'PROMQL']);

/** Strip the quoting ES|QL allows around source names (`"metrics-*:metrics-*"`). */
const normalizeSource = (source: string): string => trim(source.trim(), '"\'`');

const parseSources = (value: string): string[] =>
  value.split(',').map(normalizeSource).filter(Boolean);

/**
 * The sources a query reads, subqueries at any depth included. A PROMQL query without an
 * `index` parameter reads the PROMQL default pattern.
 */
const getQuerySources = (query: string): string[] => {
  const tree = getSourceTreeFromESQLQuery(query);
  return tree ? flattenESQLSourceTree(tree).map(normalizeSource).filter(Boolean) : [];
};

/** An order-independent key of a source tree, to compare where each source and exclusion sits. */
const getSourceTreeKey = ({ sources, subqueries }: ESQLSourceTree): string =>
  JSON.stringify([
    [...new Set(sources.map(normalizeSource))].sort(),
    subqueries.map(getSourceTreeKey).sort(),
  ]);

const quoteList = (sources: string[]): string => sources.map((source) => `"${source}"`).join(', ');

/** A rule a generated query can break: its sources, its source command or its project routing. */
export type QuerySourcesRule = 'sources' | 'command' | 'routing';

type RuleErrors = Partial<Record<QuerySourcesRule, string>>;

const joinErrors = (errors: RuleErrors): string | undefined => {
  const messages = Object.values(errors).filter((error): error is string => Boolean(error));
  return messages.length > 0 ? messages.join('\n') : undefined;
};

const brokenRules = (errors: RuleErrors): QuerySourcesRule[] =>
  (Object.keys(errors) as QuerySourcesRule[]).filter((rule) => Boolean(errors[rule]));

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
    (source) => source.startsWith('-') && !actualSources.has(source)
  );
  const droppedSources = requireAllSources
    ? expected.filter((source) => !source.startsWith('-') && !actualSources.has(source))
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
 * exclusion moved out of the subquery it constrained.
 */
const findSourceStructureError = (query: string, referenceQuery: string): string | undefined => {
  const actual = getSourceTreeFromESQLQuery(query);
  const expected = getSourceTreeFromESQLQuery(referenceQuery);
  if (!actual || !expected || getSourceTreeKey(actual) === getSourceTreeKey(expected)) {
    return undefined;
  }
  return `The query moves sources or exclusions between the source command and its subqueries. Keep each one where the original query has it: "${getSourceCommandQueryFromESQLQuery(
    referenceQuery
  )}".`;
};

const findRuleErrors = ({
  query,
  target,
  requireAllSources = false,
  sourceCommand,
  projectRouting,
}: ValidateQueryTargetParams): RuleErrors => {
  const errors: RuleErrors = {};
  const sources = findSourceError(query, target, requireAllSources);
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
 * `SET project_routing`. Sources in subqueries at any depth count, and a PROMQL query without an
 * `index` parameter reads the PROMQL default pattern.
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
 * Whether a source of a query exists in a list of source names; a pattern must match one. The
 * wildcard match runs in linear time and ignores letter case, which index, alias and data stream
 * names, always lowercase, never depend on.
 */
const sourceExists = (source: string, availableSources: string[]): boolean => {
  const [name] = source.split('::');
  return name.includes('*')
    ? availableSources.some((available) => matchWildcardPattern({ pattern: name, str: available }))
    : availableSources.includes(name);
};

/** The outcome of {@link checkQuerySources}. */
export type QuerySourcesCheck =
  /** The query reads the target (or has no sources to compare). */
  | { status: 'kept' }
  /** The query reads other sources, which all exist. `target` is what it reads, as written. */
  | { status: 'switched'; target: string }
  /**
   * The query breaks the rules: `error` is the message to feed back to the model, and `rules`
   * says which rules it breaks.
   */
  | { status: 'invalid'; error: string; rules: QuerySourcesRule[] };

export interface CheckQuerySourcesParams {
  /** The generated query. */
  query: string;
  /** The sources the query is expected to read, exactly as they follow the source command. */
  target: string;
  /**
   * The query being edited. When set, a query that keeps the target must also keep each source
   * and exclusion in the same place: the source command or the same subquery.
   */
  referenceQuery?: string;
  /**
   * The names of every source the query may switch to. When set, the query may read other
   * sources instead of the target, as long as each one is in this list (a pattern must match at
   * least one). Without it, the query must read exactly the target.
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
  return error ? { status: 'invalid', error, rules: brokenRules(errors) } : valid;
};

/**
 * Checks the sources of a query generated as an edit of another one. Reading exactly the target
 * (and, with `referenceQuery`, in the same places) is `kept`. Reading other sources is
 * `switched` when `availableSources` lists all of them and `allowSwitch` accepts the switch, and
 * `invalid` otherwise. Dropping only an exclusion of the target is `invalid` too, as it is almost
 * always a slip rather than a request. The source command and project routing checks of
 * {@link validateQueryTarget} apply in every case.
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
  const inclusions = (sources: string[]) => sources.filter((source) => !source.startsWith('-'));
  const sameSources = (a: string[], b: string[]) =>
    a.length === b.length && a.every((source) => b.includes(source));
  const onlyDropsExclusions =
    sameSources(inclusions(expected), inclusions(actual)) &&
    actual.every((source) => expected.includes(source));
  const isSwitch =
    availableSources !== undefined &&
    expected.length > 0 &&
    actual.length > 0 &&
    !sameSources(expected, actual) &&
    !onlyDropsExclusions;

  if (!isSwitch) {
    const errors = findRuleErrors({
      query,
      target,
      requireAllSources: true,
      sourceCommand,
      projectRouting,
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
      rules: ['sources'],
    };
  }

  const missing = inclusions(actual).filter((source) => !sourceExists(source, availableSources));
  if (missing.length > 0) {
    return {
      status: 'invalid',
      error: `${quoteList(missing)} ${
        missing.length > 1 ? 'match' : 'matches'
      } no source. Read only sources from the list of available sources, or keep reading "${target}".`,
      rules: ['sources'],
    };
  }

  return toCheck(
    findRuleErrors({
      query,
      target: switchedTarget,
      requireAllSources: true,
      sourceCommand,
      projectRouting,
    }),
    { status: 'switched', target: switchedTarget }
  );
};
