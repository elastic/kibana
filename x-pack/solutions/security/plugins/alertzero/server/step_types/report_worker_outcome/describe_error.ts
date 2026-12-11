/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const ELASTICSEARCH_TYPE = /^[a-z][a-z0-9_]{0,50}_exception$/;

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

const MAX_ELASTICSEARCH_TYPES = 5;
const MAX_NESTED = 3;
const MAX_CAUSES = 2;

const typeOf = (value: unknown): string | undefined =>
  isRecord(value) ? matching(value.type, ELASTICSEARCH_TYPE) : undefined;

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The error type, then its root causes, shard failures and `caused_by` chain, deduplicated. */
const elasticsearchTypesOf = (error: Record<string, unknown> | undefined): string[] => {
  if (error === undefined) {
    return [];
  }
  const causedBy: unknown[] = [];
  for (let next = error.caused_by; isRecord(next) && causedBy.length < MAX_NESTED;) {
    causedBy.push(next);
    next = next.caused_by;
  }
  const candidates = [
    error,
    ...listOf(error.root_cause).slice(0, MAX_NESTED),
    ...listOf(error.failed_shards)
      .slice(0, MAX_NESTED)
      .map((shard) => (isRecord(shard) ? shard.reason : undefined)),
    ...causedBy,
  ];
  const types = candidates.map(typeOf).filter((type): type is string => type !== undefined);
  return [...new Set(types)].slice(0, MAX_ELASTICSEARCH_TYPES);
};

const nameOf = (error: Error): string => matching(error.name, IDENTIFIER) ?? 'Error';

/** The class names of the errors this one wraps, outermost first. */
const causeNamesOf = (error: Error): string[] => {
  const names: string[] = [];
  for (
    let next = (error as Error & { cause?: unknown }).cause;
    next instanceof Error && names.length < MAX_CAUSES;
    next = (next as Error & { cause?: unknown }).cause
  ) {
    names.push(nameOf(next));
  }
  return names;
};

const describeKind = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return `non-error ${typeof error}`;
  }
  const { meta, code } = error as Error & { meta?: unknown; code?: unknown };
  const status = httpStatusOf(meta);
  const causes = causeNamesOf(error);
  const details = [
    status === undefined ? undefined : `status ${status}`,
    ...elasticsearchTypesOf(elasticsearchErrorOf(meta)),
    matching(code, IDENTIFIER),
    causes.length === 0 ? undefined : `caused by ${causes.join(' > ')}`,
  ].filter((detail): detail is string => detail !== undefined);
  const name = nameOf(error);
  return details.length === 0 ? name : `${name} (${details.join(', ')})`;
};

/**
 * An error's class, HTTP status, Elasticsearch error types (the type, root causes, shard
 * failures and nested causes), error code and the class names of the errors it wraps. Safe for
 * results and warn logs: it never reads the message, which may name indices, users or ids.
 *
 * Each value is a shape check, not an allowlist: names and codes must look like identifiers, and
 * Elasticsearch types must end in `_exception`, so free text and most data-derived strings are
 * dropped. It never throws, because it runs inside failure handlers.
 */
export const describeErrorKind = (error: unknown): string => {
  try {
    return describeKind(error);
  } catch {
    return 'Error';
  }
};
