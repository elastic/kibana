/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const ELASTICSEARCH_TYPE = /^[a-z][a-z0-9_]{0,63}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const matching = (value: unknown, pattern: RegExp): string | undefined =>
  typeof value === 'string' && pattern.test(value) ? value : undefined;

const httpStatusOf = (meta: unknown): number | undefined => {
  const statusCode = isRecord(meta) ? meta.statusCode : undefined;
  return typeof statusCode === 'number' && statusCode >= 100 && statusCode <= 599
    ? statusCode
    : undefined;
};

const elasticsearchErrorOf = (meta: unknown): Record<string, unknown> | undefined => {
  const body = isRecord(meta) ? meta.body : undefined;
  const error = isRecord(body) ? body.error : undefined;
  return isRecord(error) ? error : undefined;
};

/** An error's type and message, for debug logs only: the message may name indices or ids. */
export const describeError = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : `non-error ${typeof error}`;

/**
 * An error's class, HTTP status, Elasticsearch error types and error code, each checked against
 * a closed vocabulary. Safe for results and warn logs: it never carries the message, which may
 * name indices, users or ids.
 */
export const describeErrorKind = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return `non-error ${typeof error}`;
  }
  const { meta, code } = error as Error & { meta?: unknown; code?: unknown };
  const elasticsearchError = elasticsearchErrorOf(meta);
  const type = matching(elasticsearchError?.type, ELASTICSEARCH_TYPE);
  const rootCause = Array.isArray(elasticsearchError?.root_cause)
    ? elasticsearchError.root_cause[0]
    : undefined;
  const rootCauseType = matching(
    isRecord(rootCause) ? rootCause.type : undefined,
    ELASTICSEARCH_TYPE
  );
  const status = httpStatusOf(meta);
  const details = [
    status === undefined ? undefined : `status ${status}`,
    type,
    rootCauseType === type ? undefined : rootCauseType,
    matching(code, IDENTIFIER),
  ].filter((detail): detail is string => detail !== undefined);
  const name = matching(error.name, IDENTIFIER) ?? 'Error';
  return details.length === 0 ? name : `${name} (${details.join(', ')})`;
};
