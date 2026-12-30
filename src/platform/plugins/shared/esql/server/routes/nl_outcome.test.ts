/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors } from '@elastic/elasticsearch';
import { loggerMock } from '@kbn/logging-mocks';
import { GenerateEsqlError, GenerateEsqlNoDataError } from '@kbn/agent-builder-genai-utils';
import {
  createInferenceProviderError,
  createInferenceRequestAbortedError,
} from '@kbn/inference-common';
import {
  classifyNlError,
  getNlOutcomeMeta,
  getResultCode,
  getResultStatus,
  logNlOutcome,
} from './nl_outcome';
import type { NlOutcome } from './nl_outcome';

const createResponseError = (statusCode: number, type: string) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type, reason: 'details' } },
    warnings: [],
    headers: {},
    meta: {} as never,
  });

describe('classifyNlError', () => {
  it('classifies a 403 security_exception wrapped by generateEsql', () => {
    const error = new GenerateEsqlError('Could not generate ESQL query: forbidden', {
      stage: 'generation',
      cause: createResponseError(403, 'security_exception'),
    });

    expect(classifyNlError(error, false)).toEqual({
      code: 'es_forbidden',
      stage: 'generation',
      errorType: 'security_exception',
    });
  });

  it('classifies any other Elasticsearch response error as es_error', () => {
    const error = new GenerateEsqlError('Could not generate ESQL query: missing', {
      stage: 'selection',
      cause: createResponseError(404, 'index_not_found_exception'),
    });

    expect(classifyNlError(error, false)).toEqual({
      code: 'es_error',
      stage: 'selection',
      errorType: 'index_not_found_exception',
    });
  });

  it('classifies a NO_DATA error as source_not_determined in the selection stage', () => {
    const error = new GenerateEsqlNoDataError('Could not discover a suitable index');

    expect(classifyNlError(error, false)).toEqual({
      code: 'source_not_determined',
      stage: 'selection',
      errorType: 'GenerateEsqlNoDataError',
    });
  });

  it('classifies a license_ reason as license_required', () => {
    const error = Object.assign(new Error('license_expired'), { reason: 'license_expired' });

    expect(classifyNlError(error, false)).toEqual({
      code: 'license_required',
      stage: undefined,
      errorType: 'Error',
    });
  });

  it('classifies an inference provider error as llm_error', () => {
    const error = new GenerateEsqlError('Could not generate ESQL query: rate limited', {
      stage: 'generation',
      cause: createInferenceProviderError('rate limited', { status: 429 }),
    });

    expect(classifyNlError(error, false)).toMatchObject({
      code: 'llm_error',
      stage: 'generation',
    });
  });

  it('classifies an aborted request signal as aborted, whatever the error', () => {
    expect(classifyNlError(new Error('socket hang up'), true)).toMatchObject({ code: 'aborted' });
  });

  it('classifies an inference requestAborted error as aborted', () => {
    expect(classifyNlError(createInferenceRequestAbortedError(), false)).toMatchObject({
      code: 'aborted',
    });
  });

  it('classifies an unresolved source as source_not_found', () => {
    const error = new GenerateEsqlError(
      "Could not generate ESQL query: No resource found for 'x'",
      {
        stage: 'generation',
        cause: new Error("No resource found for 'x'"),
      }
    );

    expect(classifyNlError(error, false)).toMatchObject({ code: 'source_not_found' });
  });

  it('classifies a plain Error as internal', () => {
    expect(classifyNlError(new Error('boom'), false)).toEqual({
      code: 'internal',
      stage: undefined,
      errorType: 'Error',
    });
  });

  it('stops walking a cyclic cause chain', () => {
    const error = new Error('outer') as Error & { cause?: unknown };
    error.cause = error;

    expect(classifyNlError(error, false)).toMatchObject({ code: 'internal' });
  });

  it('ignores a stage outside the vocabulary', () => {
    const error = Object.assign(new Error('boom'), { stage: 'somewhere_else' });

    expect(classifyNlError(error, false).stage).toBeUndefined();
  });
});

describe('getResultStatus', () => {
  it.each([
    [{ query: 'FROM logs' }, 'valid', 'ok'],
    [{ query: 'FROM logs', error: 'Unknown column' }, 'invalid', 'validation_failed'],
    [{ error: 'No query' }, 'no_query', 'no_query'],
    [{}, 'no_query', 'no_query'],
  ] as const)('maps %j to %s', (result, status, code) => {
    expect(getResultStatus(result)).toBe(status);
    expect(getResultCode(status)).toBe(code);
  });
});

describe('logNlOutcome', () => {
  const baseOutcome: NlOutcome = {
    route: 'nl_to_esql',
    mode: 'full',
    startTime: Date.now(),
    currentQuery: 'FROM logs',
    code: 'ok',
    stage: 'generation',
    statusCode: 200,
    status: 'valid',
    attempts: 2,
  };

  it('writes a content-free info record for a request without an exception', () => {
    const logger = loggerMock.create();

    logNlOutcome(logger, baseOutcome);

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith('ES|QL natural language to ES|QL ok', {
      event: { action: 'esql_nl_request', outcome: 'success', duration: expect.any(Number) },
      http: { response: { status_code: 200 } },
      labels: {
        esql_nl_route: 'nl_to_esql',
        esql_nl_mode: 'full',
        esql_nl_code: 'ok',
        esql_nl_stage: 'generation',
        esql_nl_status: 'valid',
        esql_nl_current_query_has_source: true,
        esql_nl_attempts: 2,
      },
    });
  });

  it('names the suggest-fix route by its action', () => {
    const logger = loggerMock.create();

    logNlOutcome(logger, { ...baseOutcome, route: 'suggest_fix', mode: 'fix' });

    expect(logger.info).toHaveBeenCalledWith('ES|QL suggest fix ok', expect.anything());
  });

  it('builds the meta of a caught exception with its error type', () => {
    expect(
      getNlOutcomeMeta({
        ...baseOutcome,
        route: 'suggest_fix',
        mode: 'fix',
        code: 'internal',
        stage: 'setup',
        statusCode: 500,
        status: undefined,
        attempts: undefined,
        errorType: 'Error',
      })
    ).toEqual({
      event: { action: 'esql_nl_request', outcome: 'failure', duration: expect.any(Number) },
      error: { type: 'Error' },
      http: { response: { status_code: 500 } },
      labels: {
        esql_nl_route: 'suggest_fix',
        esql_nl_mode: 'fix',
        esql_nl_code: 'internal',
        esql_nl_stage: 'setup',
        esql_nl_current_query_has_source: true,
      },
    });
  });

  it('reports aborted requests with an unknown outcome', () => {
    expect(getNlOutcomeMeta({ ...baseOutcome, code: 'aborted', statusCode: 500 })).toMatchObject({
      event: { outcome: 'unknown' },
    });
  });

  it('records a request whose signal was aborted as aborted, keeping its result labels', () => {
    const logger = loggerMock.create();
    const controller = new AbortController();
    controller.abort();

    logNlOutcome(logger, { ...baseOutcome, signal: controller.signal });

    expect(logger.info).toHaveBeenCalledWith(
      'ES|QL natural language to ES|QL aborted',
      expect.objectContaining({
        event: expect.objectContaining({ outcome: 'unknown' }),
        labels: expect.objectContaining({
          esql_nl_code: 'aborted',
          esql_nl_status: 'valid',
          esql_nl_attempts: 2,
        }),
      })
    );
  });

  it('reports the duration in nanoseconds', () => {
    const logger = loggerMock.create();

    logNlOutcome(logger, { ...baseOutcome, startTime: Date.now() - 1500 });

    const duration = logger.info.mock.calls[0][1]?.event?.duration ?? 0;
    expect(duration).toBeGreaterThanOrEqual(1500 * 1_000_000);
  });

  it.each([
    ['FROM logs | LIMIT 10', true],
    ['TS metrics | STATS AVG(cpu)', true],
    ['', false],
    [undefined, false],
    ['ROW a = 1', false],
  ])('reports whether %j has a source as %s', (currentQuery, hasSource) => {
    const logger = loggerMock.create();

    logNlOutcome(logger, { ...baseOutcome, currentQuery });

    expect(logger.info.mock.calls[0][1]?.labels?.esql_nl_current_query_has_source).toBe(hasSource);
  });
});
