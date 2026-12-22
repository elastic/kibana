/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** The parts of an ES|QL request needed to tell which of its variables have a problem. */
export interface EsqlRequestContext {
  query?: string;
  /** Named parameters sent with the query, one single-key object per variable. */
  params?: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

export interface EsqlVariableProblems {
  /** Used by the query, but the request has no value for it, as when no control provides it. */
  readonly unbound: readonly string[];
  /** Used by the query, and the request has an empty value for it, as when a control has no selection. */
  readonly empty: readonly string[];
}

// Quoted strings, backtick identifiers and comments can contain a "?" (for example a LIKE pattern)
// that isn't a variable, so they're blanked out before looking for variables. Triple-quoted strings
// come first so that their content isn't read as a series of empty strings.
const NON_VARIABLE_TEXT_PATTERN =
  /"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|`(?:``|[^`])*`|\/\*[\s\S]*?\*\/|\/\/.*/g;

// Named variables: "?name" for values and "??name" for identifiers. Positional parameters ("?",
// "?1") don't start with a letter or underscore, so they're deliberately not matched.
const NAMED_VARIABLE_PATTERN = /\?{1,2}([A-Za-z_]\w*)/g;

/** Variables starting with "_" are built in, such as ?_tstart and ?_tend, not provided by a control. */
export const isControlVariableName = (name: string): boolean => !name.startsWith('_');

const isParamObject = (param: unknown): param is Readonly<Record<string, unknown>> =>
  typeof param === 'object' && param !== null && !Array.isArray(param);

// A control without a selection sends "" when it allows one value and [] when it allows several.
const isEmptyValue = (value: unknown): boolean =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);

/**
 * Sorts the variables the query uses that can't work into those the request has no value for and
 * those it has an empty value for, each in order of first use.
 */
export const getEsqlVariableProblems = (
  esqlRequest: EsqlRequestContext | undefined
): EsqlVariableProblems => {
  const { query, params } = esqlRequest ?? {};
  if (!query) return { unbound: [], empty: [] };

  // Positional params are plain values, and can be null, so only the named ones are read.
  const values = new Map<string, unknown>(
    params?.flatMap((param) => (isParamObject(param) ? Object.entries(param) : [])) ?? []
  );
  const usedNames = new Set<string>();
  const queryWithoutLiterals = query.replace(NON_VARIABLE_TEXT_PATTERN, ' ');
  for (const [, name] of queryWithoutLiterals.matchAll(NAMED_VARIABLE_PATTERN)) {
    usedNames.add(name);
  }

  const used = [...usedNames].filter(isControlVariableName);
  return {
    unbound: used.filter((name) => !values.has(name)),
    empty: used.filter((name) => values.has(name) && isEmptyValue(values.get(name))),
  };
};
