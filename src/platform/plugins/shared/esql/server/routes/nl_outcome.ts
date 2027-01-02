/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaResponseFactory } from '@kbn/core/server';
import type { Logger, LogMeta } from '@kbn/logging';
import { getIndexPatternFromESQLQuery } from '@kbn/esql-utils';
import type {
  NlToEsqlCode,
  NlToEsqlErrorAttributes,
  NlToEsqlResultStatus,
  NlToEsqlStage,
} from '@kbn/esql-types';
import {
  errorResponse,
  failureResponse,
  getCauseChain,
  getFailureStatusCode,
  inferenceUnavailableResponse,
  isLicenseError,
  noConnectorResponse,
} from './ai_route_utils';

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
  /** The request's abort signal. Once it is aborted, the request is recorded as `aborted`. */
  signal?: AbortSignal;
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
  // The same check as the 403 status, so the code and the status agree.
  if (isLicenseError(chain[0])) {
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

// A request the user left is aborted, also when generation finished: no one got the answer.
const getRecordedCode = ({ code, signal }: NlOutcome): NlToEsqlCode =>
  signal?.aborted ? 'aborted' : code;

/** The content-free meta of the single log record for an NL request. */
export const getNlOutcomeMeta = (outcome: NlOutcome): LogMeta => {
  const { route, mode, startTime, currentQuery, stage, statusCode, status, attempts, errorType } =
    outcome;
  const code = getRecordedCode(outcome);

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
 * Writes the info record for an NL request that did not fail. Failures are logged by
 * {@link respondWithNlFailure}.
 */
export const logNlOutcome = (logger: Logger, outcome: NlOutcome): void => {
  logger.info(
    `ES|QL ${NL_ROUTE_ACTION[outcome.route]} ${getRecordedCode(outcome)}`,
    getNlOutcomeMeta(outcome)
  );
};

/** What is known about an NL request when it starts. */
export type NlRequestInfo = Pick<
  NlOutcome,
  'route' | 'mode' | 'startTime' | 'currentQuery' | 'signal'
>;

/**
 * Answers a request that can't use AI, without the inference plugin (503) or without a connector
 * (400), and writes its record. Both are found before a model exists, in the connector stage.
 */
export const respondAiUnavailable = ({
  code,
  outcome,
  logger,
  response,
}: {
  code: Extract<NlToEsqlCode, 'inference_unavailable' | 'no_ai_connector'>;
  outcome: NlRequestInfo;
  logger: Logger;
  response: KibanaResponseFactory;
}) => {
  if (code === 'inference_unavailable') {
    logNlOutcome(logger, { ...outcome, code, stage: 'connector', statusCode: 503 });
    return inferenceUnavailableResponse(response, { code });
  }
  logNlOutcome(logger, { ...outcome, code, stage: 'connector', statusCode: 400 });
  return noConnectorResponse(response);
};

/**
 * Answers a request whose handling threw, with its code and stage in the body, and writes its
 * record: the `ES|QL <action> failed: …` error line, or an info record when the user aborted.
 */
export const respondWithNlFailure = ({
  error,
  outcome,
  stage,
  logger,
  response,
}: {
  error: unknown;
  outcome: NlRequestInfo;
  /** The route's stage when it threw, used when the error does not say. */
  stage: NlToEsqlStage;
  logger: Logger;
  response: KibanaResponseFactory;
}) => {
  const classification = classifyNlError(error, Boolean(outcome.signal?.aborted));
  const failed: NlOutcome = {
    ...outcome,
    code: classification.code,
    stage: classification.stage ?? stage,
    statusCode: getFailureStatusCode(error),
    errorType: classification.errorType,
  };
  const attributes: NlToEsqlErrorAttributes = { code: failed.code, stage: failed.stage };
  if (failed.code === 'aborted') {
    // Stop is the user's choice, not a server failure, and no one reads this answer.
    logNlOutcome(logger, failed);
    return errorResponse({ error, response, attributes });
  }
  return failureResponse({
    error,
    action: NL_ROUTE_ACTION[outcome.route],
    logger,
    response,
    attributes,
    logMeta: getNlOutcomeMeta(failed),
  });
};
