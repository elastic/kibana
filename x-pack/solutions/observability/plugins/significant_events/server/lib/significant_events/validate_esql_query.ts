/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser, Walker } from '@elastic/esql';
import type { ESQLAstQueryExpression } from '@elastic/esql/types';
import { isFilterOnlyQuery } from '@kbn/streams-schema';
import { StatusError } from '../errors/status_error';

export class EsqlQueryValidationError extends StatusError {
  constructor(message: string, data?: unknown) {
    super(message, 400);
    this.data = data;
  }
}

const NOT_FILTER_ONLY_ERROR =
  'ES|QL query must only select documents: FROM <source> | WHERE <condition>';

/** Requires a query that only selects documents: `FROM` plus one or more `WHERE`. */
export function assertFilterOnlyQueryOrThrow(esqlQuery: string): void {
  parseOrThrow(esqlQuery);
  if (!isFilterOnlyQuery(esqlQuery)) {
    throw new EsqlQueryValidationError(NOT_FILTER_ONLY_ERROR);
  }
}

/** Requires a filter-only query whose FROM index sources are exactly the Nightshift source view. */
export function validateEsqlQueryForSourceOrThrow({
  esqlQuery,
  viewName,
}: {
  esqlQuery: string;
  viewName: string;
}): void {
  const fromCmd = Walker.match(parseOrThrow(esqlQuery), { type: 'command', name: 'from' });
  if (!fromCmd) {
    throw new EsqlQueryValidationError('ES|QL query must contain a FROM clause');
  }

  const sourcesPattern = Walker.matchAll(fromCmd, { type: 'source', sourceType: 'index' })
    .map((node) => node.name)
    .join(', ');
  if (sourcesPattern !== viewName) {
    throw new EsqlQueryValidationError(`ES|QL query must use FROM ${viewName}`);
  }
  if (!isFilterOnlyQuery(esqlQuery)) {
    throw new EsqlQueryValidationError(NOT_FILTER_ONLY_ERROR);
  }
}

function parseOrThrow(esqlQuery: string): ESQLAstQueryExpression {
  let root: ESQLAstQueryExpression;
  let parseErrors: ReturnType<typeof Parser.parse>['errors'];

  try {
    ({ root, errors: parseErrors } = Parser.parse(esqlQuery));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new EsqlQueryValidationError(`Invalid ES|QL query: ${message}`);
  }

  if (parseErrors.length > 0) {
    throw new EsqlQueryValidationError(
      `Invalid ES|QL query: ${parseErrors.map((error) => error.message).join('; ')}`
    );
  }

  return root;
}
