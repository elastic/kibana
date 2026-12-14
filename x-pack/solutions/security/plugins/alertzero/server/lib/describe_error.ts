/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Class names are PascalCase. Codes are camelCase with a hump (`conversationNotFound`) or
// SCREAMING_CASE (`ECONNRESET`, `UND_ERR_CONNECT_TIMEOUT`). A single lower case word, or anything
// with a lower case underscore or a dash, the usual shape of an index, user or id, is dropped.
const CLASS_NAME = /^[A-Z][A-Za-z0-9]{0,63}$/;
const CODE = /^(?:(?=[a-z][A-Za-z0-9]{0,63}$)[a-z]+[A-Z][A-Za-z0-9]*|[A-Z][A-Z0-9_]{1,30})$/;
const ELASTICSEARCH_TYPE = /^[a-z][a-z0-9_]{0,50}_exception$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const matching = (value: unknown, pattern: RegExp): string | undefined =>
  typeof value === 'string' && pattern.test(value) ? value : undefined;

/** Elasticsearch clients put the status in `statusCode`, server-sent errors in `status`. */
const httpStatusOf = (meta: unknown): number | undefined => {
  const statusCode = isRecord(meta) ? (meta.statusCode ?? meta.status) : undefined;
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
const MAX_CAUSE_TYPES = 1;
// The failed result's message is capped at 1024 characters, with a prefix of up to ~80.
const MAX_KIND_LENGTH = 800;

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

/** The error name, or the class name when the class never set one. */
const nameOf = (error: Error): string => {
  const name = matching(error.name, CLASS_NAME);
  if (name !== undefined && name !== 'Error') {
    return name;
  }
  return matching(error.constructor?.name, CLASS_NAME) ?? name ?? 'Error';
};

type WithCause = Error & { cause?: unknown; meta?: unknown; code?: unknown };

/** The status, Elasticsearch types and codes of one error, never its message or its causes. */
const detailsOf = (error: WithCause, maxTypes: number): string[] => {
  const { meta, code } = error;
  const status = httpStatusOf(meta);
  const errCode = isRecord(meta) ? matching(meta.errCode, CODE) : undefined;
  const details = [
    status === undefined ? undefined : `status ${status}`,
    ...elasticsearchTypesOf(elasticsearchErrorOf(meta)).slice(0, maxTypes),
    matching(code, CODE),
    errCode,
  ].filter((detail): detail is string => detail !== undefined);
  return [...new Set(details)];
};

const describeOne = (error: WithCause, maxTypes: number): string => {
  const details = detailsOf(error, maxTypes);
  const name = nameOf(error);
  return details.length === 0 ? name : `${name} (${details.join(', ')})`;
};

/** The errors this one wraps, outermost first, each with its status and codes. */
const causesOf = (error: WithCause): string[] => {
  const causes: string[] = [];
  for (
    let next = error.cause;
    next instanceof Error && causes.length < MAX_CAUSES;
    next = (next as WithCause).cause
  ) {
    causes.push(describeOne(next, MAX_CAUSE_TYPES));
  }
  return causes;
};

const describeKind = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return `non-error ${typeof error}`;
  }
  const causes = causesOf(error);
  const details = [
    ...detailsOf(error, MAX_ELASTICSEARCH_TYPES),
    causes.length === 0 ? undefined : `caused by ${causes.join(' > ')}`,
  ].filter((detail): detail is string => detail !== undefined);
  const name = nameOf(error);
  return details.length === 0 ? name : `${name} (${details.join(', ')})`;
};

/**
 * An error's class, HTTP status, Elasticsearch error types (the type, root causes, shard
 * failures and nested causes), error codes, and the same for the errors it wraps. Safe for
 * results and warn logs: it never reads the message, which may name indices, users or ids.
 *
 * Each value is a shape check, not an allowlist: names must be PascalCase, codes camelCase with a
 * hump or SCREAMING_CASE, and Elasticsearch types must end in `_exception`, so free text and most
 * data-derived strings are dropped. The result is capped at 800 characters. It never throws,
 * because it runs inside failure handlers.
 */
export const describeErrorKind = (error: unknown): string => {
  try {
    const kind = describeKind(error);
    return kind.length <= MAX_KIND_LENGTH ? kind : `${kind.slice(0, MAX_KIND_LENGTH - 1)}…`;
  } catch {
    return 'Error';
  }
};
