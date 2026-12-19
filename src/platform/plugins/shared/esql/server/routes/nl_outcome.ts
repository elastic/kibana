/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger, LogMeta } from '@kbn/logging';
import { getIndexPatternFromESQLQuery } from '@kbn/esql-utils';
import type { NlToEsqlCode, NlToEsqlResultStatus, NlToEsqlStage } from '@kbn/esql-types';

const MAX_CAUSE_DEPTH = 5;

const STAGES: ReadonlySet<string> = new Set<NlToEsqlStage>([
  'connector',
  'setup',
  'selection',
  'generation',
  'completion',
]);

const LLM_ERROR_CODES: ReadonlySet<string> = new Set(['providerError', 'requestError']);

const CODE_BY_STATUS: Readonly<Record<NlToEsqlResultStatus, NlToEsqlCode>> = {
  valid: 'ok',
  invalid: 'validation_failed',
  no_query: 'no_query',
};

type NlRoute = 'nl_to_esql' | 'suggest_fix';

/** What each route does, as its log lines name it: `ES|QL <action> failed: …` and `ES|QL <action> <code>`. */
export const NL_ROUTE_ACTION: Readonly<Record<NlRoute, string>> = {
  nl_to_esql: 'natural language to ES|QL',
  suggest_fix: 'suggest fix',
};

export interface NlErrorClassification {
  code: NlToEsqlCode;
  /** Set when the error says where it failed; otherwise the route's own stage applies. */
  stage?: NlToEsqlStage;
  /** The root cause's Elasticsearch `error.type`, or its class name. */
  errorType: string;
}

export interface NlOutcome {
  route: NlRoute;
  mode: 'full' | 'completion' | 'fix';
  /** `Date.now()` when the request started. */
  startTime: number;
  currentQuery?: string;
  code: NlToEsqlCode;
  stage: NlToEsqlStage;
  statusCode: number;
  status?: NlToEsqlResultStatus;
  attempts?: number;
  errorType?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getStringField = (value: unknown, key: string): string | undefined => {
  const field = isObject(value) ? value[key] : undefined;
  return typeof field === 'string' ? field : undefined;
};

const getCauseChain = (error: unknown): unknown[] => {
  const chain: unknown[] = [];
  let current = error;
  while (current !== undefined && current !== null && chain.length < MAX_CAUSE_DEPTH) {
    chain.push(current);
    current = isObject(current) ? current.cause : undefined;
  }
  return chain;
};

/** Reads the status and `error.type` of an Elasticsearch `ResponseError`. */
const getEsResponse = (value: unknown): { statusCode: number; type?: string } | undefined => {
  const meta = isObject(value) ? value.meta : undefined;
  if (!isObject(meta) || typeof meta.statusCode !== 'number') {
    return undefined;
  }
  const esError = isObject(meta.body) ? meta.body.error : undefined;
  return { statusCode: meta.statusCode, type: getStringField(esError, 'type') };
};

const getCode = (chain: readonly unknown[], aborted: boolean): NlToEsqlCode => {
  const codes = chain.map((error) => getStringField(error, 'code'));
  if (aborted || codes.includes('requestAborted')) {
    return 'aborted';
  }
  if (codes.includes('NO_DATA')) {
    return 'source_not_determined';
  }
  if (chain.some((error) => getStringField(error, 'reason')?.startsWith('license_'))) {
    return 'license_required';
  }
  const esResponse = chain.map(getEsResponse).find(Boolean);
  if (esResponse) {
    const { statusCode, type } = esResponse;
    return statusCode === 403 || type === 'security_exception' ? 'es_forbidden' : 'es_error';
  }
  if (codes.some((code) => code !== undefined && LLM_ERROR_CODES.has(code))) {
    return 'llm_error';
  }
  // Stopgap until resource resolution throws a typed error.
  if (chain.some((error) => getStringField(error, 'message')?.startsWith('No resource found'))) {
    return 'source_not_found';
  }
  return 'internal';
};

const getStage = (chain: readonly unknown[]): NlToEsqlStage | undefined =>
  chain
    .map((error) => getStringField(error, 'stage'))
    .find((stage): stage is NlToEsqlStage => stage !== undefined && STAGES.has(stage));

const getErrorType = (rootCause: unknown): string => {
  const esType = getEsResponse(rootCause)?.type;
  if (esType) {
    return esType;
  }
  return rootCause instanceof Error ? rootCause.constructor.name : typeof rootCause;
};

/** Maps an error thrown while handling an NL request to a code, a stage and a content-free type. */
export const classifyNlError = (error: unknown, aborted: boolean): NlErrorClassification => {
  const chain = getCauseChain(error);
  const code = getCode(chain, aborted);
  return {
    code,
    stage: code === 'source_not_determined' ? 'selection' : getStage(chain),
    errorType: getErrorType(chain[chain.length - 1]),
  };
};

/** Whether full generation returned a query, and whether it passed validation. */
export const getResultStatus = ({
  query,
  error,
}: {
  query?: string;
  error?: string;
}): NlToEsqlResultStatus => {
  if (!query) {
    return 'no_query';
  }
  return error ? 'invalid' : 'valid';
};

/** The code that a full-generation result status is reported with. */
export const getResultCode = (status: NlToEsqlResultStatus): NlToEsqlCode => CODE_BY_STATUS[status];

const getEventOutcome = (code: NlToEsqlCode): string => {
  if (code === 'ok') {
    return 'success';
  }
  return code === 'aborted' ? 'unknown' : 'failure';
};

/** The content-free meta of the single log record for an NL request. */
export const getNlOutcomeMeta = (outcome: NlOutcome): LogMeta => {
  const {
    route,
    mode,
    startTime,
    currentQuery,
    code,
    stage,
    statusCode,
    status,
    attempts,
    errorType,
  } = outcome;

  return {
    event: {
      action: 'esql_nl_request',
      outcome: getEventOutcome(code),
      duration: (Date.now() - startTime) * 1_000_000,
    },
    http: { response: { status_code: statusCode } },
    ...(errorType ? { error: { type: errorType } } : {}),
    labels: {
      esql_nl_route: route,
      esql_nl_mode: mode,
      esql_nl_code: code,
      esql_nl_stage: stage,
      esql_nl_current_query_has_source: Boolean(getIndexPatternFromESQLQuery(currentQuery)),
      ...(status ? { esql_nl_status: status } : {}),
      ...(attempts !== undefined ? { esql_nl_attempts: attempts } : {}),
    },
  };
};

/**
 * Writes the log record for an NL request that did not throw. Caught exceptions are logged by
 * `failureResponse` with {@link getNlOutcomeMeta}.
 */
export const logNlOutcome = (logger: Logger, outcome: NlOutcome): void => {
  logger.info(`ES|QL ${NL_ROUTE_ACTION[outcome.route]} ${outcome.code}`, getNlOutcomeMeta(outcome));
};
