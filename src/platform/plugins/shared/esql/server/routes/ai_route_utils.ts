/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  KibanaRequest,
  KibanaResponseFactory,
  Logger,
  LogMeta,
  ResponseErrorAttributes,
} from '@kbn/core/server';
import { NO_AI_CONNECTOR_ERROR_CODE } from '@kbn/esql-types';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { FastInferenceEndpointsProvider } from '../types';
import { resolveConnectorId } from './helpers';

/** The chat model of the connector a request can use, or nothing when no connector is set up. */
export const getChatModelForRequest = async ({
  inference,
  request,
  searchInferenceEndpoints,
}: {
  inference: InferenceServerStart;
  request: KibanaRequest;
  searchInferenceEndpoints?: FastInferenceEndpointsProvider;
}): Promise<Awaited<ReturnType<InferenceServerStart['getChatModel']>> | undefined> => {
  const connectorId = await resolveConnectorId({ inference, request, searchInferenceEndpoints });
  return connectorId
    ? inference.getChatModel({ request, connectorId, chatModelOptions: {} })
    : undefined;
};

/** The answer to a request that needs the inference plugin when it is not there. */
export const inferenceUnavailableResponse = (
  response: KibanaResponseFactory,
  attributes?: ResponseErrorAttributes
) =>
  response.customError({
    statusCode: 503,
    body: { message: 'Inference plugin is unavailable.', ...(attributes ? { attributes } : {}) },
  });

/** The answer to a request that needs a connector when there is none. The UI knows it by its code. */
export const noConnectorResponse = (response: KibanaResponseFactory) =>
  response.badRequest({
    body: {
      message: 'No AI connector available.',
      attributes: { code: NO_AI_CONNECTOR_ERROR_CODE },
    },
  });

const normalizeQuery = (query: string): string => query.replace(/\s+/g, ' ').trim();

/** A query the model gave back is only worth showing when it is not empty and not the same query. */
export const toUsableQuery = (suggested: string, original: string): string | null => {
  const query = suggested.trim();
  return query.length > 0 && normalizeQuery(query) !== normalizeQuery(original) ? query : null;
};

const MAX_CAUSE_DEPTH = 5;

/** An error and its causes, outermost first, at most five deep. */
export const getCauseChain = (error: unknown): unknown[] => {
  const chain: unknown[] = [];
  let current = error;
  while (current !== undefined && current !== null && chain.length < MAX_CAUSE_DEPTH) {
    chain.push(current);
    current = typeof current === 'object' && 'cause' in current ? current.cause : undefined;
  }
  return chain;
};

/**
 * Whether an error, or one of its causes, is a license error, such as a connector the license
 * doesn't allow. Causes count because `generateEsql` wraps what its model calls throw.
 */
export const isLicenseError = (error: unknown): boolean =>
  getCauseChain(error).some(
    (cause) =>
      cause instanceof Error &&
      'reason' in cause &&
      typeof cause.reason === 'string' &&
      cause.reason.startsWith('license_')
  );

/** The status a failed request is answered with: 403 for a license problem, 500 for anything else. */
export const getFailureStatusCode = (error: unknown): 403 | 500 =>
  isLicenseError(error) ? 403 : 500;

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Answers a failed request with {@link getFailureStatusCode}, without logging it. */
export const errorResponse = ({
  error,
  response,
  attributes,
}: {
  error: unknown;
  response: KibanaResponseFactory;
  /** Added to the error body, such as a code the client can recognize. */
  attributes?: ResponseErrorAttributes;
}) => {
  const message = getErrorMessage(error);
  const body = attributes ? { message, attributes } : { message };
  return getFailureStatusCode(error) === 403
    ? response.forbidden({ body })
    : response.customError({ statusCode: 500, body });
};

/** Logs a failed request and answers it with {@link errorResponse}. */
export const failureResponse = ({
  error,
  action,
  logger,
  response,
  attributes,
  logMeta,
}: {
  error: unknown;
  /** What was being done, for the log, such as `error explanation`. */
  action: string;
  logger: Logger;
  response: KibanaResponseFactory;
  /** Added to the error body, such as a code the client can recognize. */
  attributes?: ResponseErrorAttributes;
  /** Added to the log line. */
  logMeta?: LogMeta;
}) => {
  const logLine = `ES|QL ${action} failed: ${getErrorMessage(error)}`;
  if (logMeta) {
    logger.error(logLine, logMeta);
  } else {
    logger.error(logLine);
  }
  return errorResponse({ error, response, attributes });
};
