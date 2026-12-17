/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { IEsError } from './types';
import { EsError } from './es_error';
import type { EsqlRequestContext, EsqlVariableProblems } from './get_esql_variable_problems';
import { getEsqlVariableProblems } from './get_esql_variable_problems';

// Elasticsearch words these differently depending on where the variable is, so the message only
// identifies some of them. All name the variable, without ("Unknown query parameter [x]") or with
// ("Query parameter [??x] is null") the leading "?" or "??".
const UNBOUND_REASON_PATTERNS: readonly RegExp[] = [
  /Unknown query parameter \[([^\]]+)\]/g,
  /Query parameter \[\?{0,2}([^\]]+)\] is null or undefined/g,
];
// A variable with an empty list as its value.
const EMPTY_REASON_PATTERN = /Query parameter \[\?{0,2}([^\]]+)\] is null(?! or undefined)/g;

// A variable can also surface as a syntax, index name, type or metadata error. These are attributed
// to a variable only when the query uses one the request has no usable value for.
const VARIABLE_FALLBACK_TYPES: ReadonlySet<string> = new Set([
  'parsing_exception',
  'invalid_index_name_exception',
  'verification_exception',
]);

const collectNames = (reasons: readonly string[], patterns: readonly RegExp[]): string[] => {
  const names = new Set<string>();
  for (const reason of reasons) {
    for (const pattern of patterns) {
      for (const [, name] of reason.matchAll(pattern)) names.add(name);
    }
  }
  return [...names];
};

/**
 * Returns the variables of an ES|QL query that caused the error, or undefined when a variable
 * didn't cause it. The message identifies some of them; for the rest, the query is checked for a
 * variable the request has no value, or an empty value, for. An empty value can't be proven to be
 * the cause, so it's only blamed for the error types a variable can lead to.
 */
export const getMissingVariables = (
  err: IEsError,
  rootCauses: readonly estypes.ErrorCause[],
  esqlRequest?: EsqlRequestContext
): EsqlVariableProblems | undefined => {
  const parsingReasons = rootCauses.flatMap(({ type, reason }) =>
    type === 'parsing_exception' && reason ? [reason] : []
  );
  const unboundInReasons = collectNames(parsingReasons, UNBOUND_REASON_PATTERNS);
  const emptyInReasons = collectNames(parsingReasons, [EMPTY_REASON_PATTERN]);
  if (unboundInReasons.length || emptyInReasons.length) {
    return { unbound: unboundInReasons, empty: emptyInReasons };
  }

  // Syntax errors are reported as a parsing_exception that is caused by a more specific ANTLR
  // exception (for example input_mismatch_exception), which is the one the nested causes end at.
  // So the type of the error itself is checked as well as the types of its causes.
  const hasFallbackType = [err.attributes?.error, ...rootCauses].some(
    (errorCause) => errorCause?.type && VARIABLE_FALLBACK_TYPES.has(errorCause.type)
  );
  if (!hasFallbackType) return undefined;

  const problems = getEsqlVariableProblems(esqlRequest);
  return problems.unbound.length || problems.empty.length ? problems : undefined;
};

/** A search that failed because variables of its ES|QL query have no value, or no control. */
export class MissingVariableError extends EsError {
  constructor(
    err: IEsError,
    message: string,
    openInInspector: () => void,
    public readonly variables: EsqlVariableProblems
  ) {
    super(err, message, openInInspector);
  }
}
