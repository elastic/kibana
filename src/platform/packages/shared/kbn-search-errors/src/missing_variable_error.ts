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
import { getEsqlVariableProblems, isControlVariableName } from './get_esql_variable_problems';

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
// to a variable only when the query uses one the request has no usable value for, and the error
// points at it.
const VARIABLE_FALLBACK_TYPES: ReadonlySet<string> = new Set([
  'parsing_exception',
  'invalid_index_name_exception',
  'verification_exception',
]);

// The lexer can't read a variable at all in some positions, and doesn't say which one it was.
const UNREADABLE_VARIABLE_PATTERN = /token recognition error at: '\?'/;
// An identifier variable with an empty value is looked up as a column with no name.
const EMPTY_COLUMN_PATTERN = /Unknown column \[\]/;

const collectNames = (reasons: readonly string[], patterns: readonly RegExp[]): string[] => {
  const names = new Set<string>();
  for (const reason of reasons) {
    for (const pattern of patterns) {
      for (const [, name] of reason.matchAll(pattern)) names.add(name);
    }
  }
  return [...names].filter(isControlVariableName);
};

/**
 * Returns the variables of an ES|QL query that caused the error, or undefined when a variable
 * didn't cause it. The message identifies some of them; for the rest, the query is checked for a
 * variable the request has no value, or an empty value, for, and the error has to mention it.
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
  const causes = [err.attributes?.error, ...rootCauses];
  const hasFallbackType = causes.some(
    (errorCause) => errorCause?.type && VARIABLE_FALLBACK_TYPES.has(errorCause.type)
  );
  if (!hasFallbackType) return undefined;

  // Any other error that happens to come with a variable that has no value, such as a typo in a
  // column name, isn't caused by it. So a variable is only blamed when the error points at it.
  const reasons = causes.flatMap((errorCause) => (errorCause?.reason ? [errorCause.reason] : []));
  const isMentioned = (name: string) =>
    reasons.some((reason) => new RegExp(`\\?{1,2}${name}(?!\\w)`).test(reason));
  const hasUnreadableVariable = reasons.some((reason) => UNREADABLE_VARIABLE_PATTERN.test(reason));
  const hasEmptyColumn = reasons.some((reason) => EMPTY_COLUMN_PATTERN.test(reason));
  const isUsedAsIdentifier = (name: string) =>
    new RegExp(`\\?\\?${name}(?!\\w)`).test(esqlRequest?.query ?? '');

  const { unbound, empty } = getEsqlVariableProblems(esqlRequest);
  const blamed = {
    unbound: unbound.filter((name) => hasUnreadableVariable || isMentioned(name)),
    empty: empty.filter(
      (name) => isMentioned(name) || (hasEmptyColumn && isUsedAsIdentifier(name))
    ),
  };
  return blamed.unbound.length || blamed.empty.length ? blamed : undefined;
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
