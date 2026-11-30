/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  getAnySourceCommandFromESQLQuery,
  getIndexPatternFromESQLQuery,
} from './get_index_pattern_from_query';
import { getProjectRoutingFromEsqlQuery } from './set_instructions_helpers';

const PINNABLE_SOURCE_COMMANDS = new Set(['FROM', 'TS', 'PROMQL']);

/** Strip the quoting ES|QL allows around source names (`"metrics-*:metrics-*"`). */
const normalizeSource = (source: string): string => source.trim().replace(/^["'`]+|["'`]+$/g, '');

const parseSources = (value: string): string[] =>
  value.split(',').map(normalizeSource).filter(Boolean);

const quoteList = (sources: string[]): string => sources.map((source) => `"${source}"`).join(', ');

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
  const actual = parseSources(getIndexPatternFromESQLQuery(query));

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
 * Checks that a generated query reads only from the target it was grounded against (with
 * `requireAllSources`, from all of it), and optionally that it keeps the same source command and
 * `SET project_routing`.
 *
 * Neither guardrail in a generation loop catches a hallucinated source: the ES|QL validator
 * skips its unknown-source check for names containing a wildcard, and Elasticsearch answers a
 * wildcard matching nothing with an empty result rather than an error. A query against an
 * invented `something*` pattern therefore passes validation and execution unnoticed.
 *
 * Returns a message to feed back to the model, or undefined when the query is grounded.
 */
export const validateQueryTarget = ({
  query,
  target,
  requireAllSources = false,
  sourceCommand,
  projectRouting,
}: ValidateQueryTargetParams): string | undefined => {
  const errors = [
    findSourceError(query, target, requireAllSources),
    sourceCommand ? findSourceCommandError(query, sourceCommand) : undefined,
    projectRouting !== undefined ? findProjectRoutingError(query, projectRouting) : undefined,
  ].filter((error): error is string => Boolean(error));

  return errors.length > 0 ? errors.join('\n') : undefined;
};

/** Whether a source of a query exists in a list of source names; a pattern must match one. */
const sourceExists = (source: string, availableSources: string[]): boolean => {
  const [name] = source.split('::');
  if (!name.includes('*')) {
    return availableSources.includes(name);
  }
  const pattern = new RegExp(
    `^${name.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`
  );
  return availableSources.some((available) => pattern.test(available));
};

/** The outcome of {@link checkQuerySources}. */
export type QuerySourcesCheck =
  /** The query reads the target (or has no sources to compare). */
  | { status: 'kept' }
  /** The query reads other sources, which all exist. `target` is what it reads, as written. */
  | { status: 'switched'; target: string }
  /** The query breaks the rules; `error` is the message to feed back to the model. */
  | { status: 'invalid'; error: string };

export interface CheckQuerySourcesParams {
  /** The generated query. */
  query: string;
  /** The sources the query is expected to read, exactly as they follow the source command. */
  target: string;
  /**
   * The names of every source the user can query. When set, the query may read other sources
   * instead of the target, as long as each one is in this list (a pattern must match at least
   * one). Without it, the query must read exactly the target.
   */
  availableSources?: string[];
  /** When set, the query must use this source command (`FROM`, `TS` or `PROMQL`). */
  sourceCommand?: string;
  /**
   * A string: the query must keep `SET project_routing` with this value. `null`: the query must
   * not set one. Not checked when undefined.
   */
  projectRouting?: string | null;
}

/**
 * Checks the sources of a query generated as an edit of another one. Reading exactly the target
 * is `kept`. Reading other sources is `switched` when `availableSources` lists all of them, and
 * `invalid` otherwise. Dropping only an exclusion of the target is `invalid` too, as it is almost
 * always a slip rather than a request. The source command and project routing checks of
 * {@link validateQueryTarget} apply in every case.
 */
export const checkQuerySources = ({
  query,
  target,
  availableSources,
  sourceCommand,
  projectRouting,
}: CheckQuerySourcesParams): QuerySourcesCheck => {
  const expected = parseSources(target);
  const actual = parseSources(getIndexPatternFromESQLQuery(query));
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
    const error = validateQueryTarget({
      query,
      target,
      requireAllSources: true,
      sourceCommand,
      projectRouting,
    });
    return error ? { status: 'invalid', error } : { status: 'kept' };
  }

  const missing = inclusions(actual).filter((source) => !sourceExists(source, availableSources));
  if (missing.length > 0) {
    return {
      status: 'invalid',
      error: `${quoteList(missing)} ${
        missing.length > 1 ? 'match' : 'matches'
      } no source. Read only sources from the list of available sources, or keep reading "${target}".`,
    };
  }

  const switchedTarget = actual.join(',');
  const error = validateQueryTarget({
    query,
    target: switchedTarget,
    requireAllSources: true,
    sourceCommand,
    projectRouting,
  });
  return error ? { status: 'invalid', error } : { status: 'switched', target: switchedTarget };
};
