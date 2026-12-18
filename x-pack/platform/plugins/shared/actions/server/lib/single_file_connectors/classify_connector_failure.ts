/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isConnectorAuthorizationError } from '@kbn/connector-specs';
import { McpFetchTimeoutError } from '@kbn/connector-specs/src/lib/mcp/client/fetch_resource';
import { McpError, McpErrorCode, StreamableHTTPError } from '@kbn/mcp-client';
import { isUserError } from '@kbn/task-manager-plugin/server/task_running';
import type { ConnectorExecuteFailureClass } from '../../../common';
import { AllowlistDeniedError } from './connector_network_errors';

interface AxiosLikeError {
  code?: unknown;
  request?: { res?: unknown };
  response?: { status?: unknown };
  /** Transports that aren't axios put the status at the top level, as Relay's errors do. */
  statusCode?: unknown;
}

/**
 * Error codes for a request that never produced a response: DNS, TLS, refused or reset
 * connections, and the codes axios and undici, which pooled MCP clients use, have for their own
 * timeout and transport failures.
 */
const NETWORK_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'EPROTO',
  'ETIMEDOUT',
  'ERR_CANCELED',
  'ERR_NETWORK',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/** Deep enough for the wrapping axios and the MCP client add; bounded in case causes loop. */
const MAX_CAUSE_DEPTH = 5;

/**
 * The error followed by its causes, outermost first. What actually failed is often wrapped:
 * follow-redirects and then axios wrap a refused redirect, and the MCP client wraps any error
 * from connecting in a plain `Error`.
 */
const getErrorChain = (error: unknown): unknown[] => {
  const chain: unknown[] = [];
  let current = error;
  while (current != null && chain.length < MAX_CAUSE_DEPTH) {
    chain.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  return chain;
};

/** The HTTP status an axios error carries, used for `errorMeta` and the retry date. */
export const getHttpStatus = (error: unknown): number | undefined => {
  const status = (error as AxiosLikeError | undefined)?.response?.status;
  return typeof status === 'number' ? status : undefined;
};

const getOwnVendorStatus = (error: unknown): number | undefined => {
  const fromResponse = getHttpStatus(error);
  if (fromResponse !== undefined) return fromResponse;

  if (error instanceof StreamableHTTPError) {
    // The SDK also uses `code` for failures of its own, as -1.
    const { code } = error;
    return code !== undefined && code >= 400 && code <= 599 ? code : undefined;
  }

  const { statusCode } = error as AxiosLikeError;
  return typeof statusCode === 'number' ? statusCode : undefined;
};

/**
 * The status the vendor answered with, over any transport a connector can use: axios puts it on
 * the response, Relay's `RelayRequestError` carries it at the top level, and the MCP SDK's
 * `StreamableHTTPError` as its `code`. Kept separate from `getHttpStatus` so classifying a
 * failure doesn't change `errorMeta` or the retry date.
 */
export const getVendorStatus = (error: unknown): number | undefined =>
  getErrorChain(error)
    .map(getOwnVendorStatus)
    .find((status) => status !== undefined);

/**
 * Whether the vendor answered at all. `request.res` is the raw response, which axios attaches
 * for errors raised after the reply arrived, such as a body over `maxContentLength`.
 */
const hasResponse = (error: unknown): boolean => {
  const { response, request } = (error ?? {}) as AxiosLikeError;
  return (response ?? request?.res) != null;
};

const isNetworkError = (error: unknown): boolean => {
  if (error instanceof McpFetchTimeoutError) return true;

  if (error instanceof McpError) {
    return (
      error.code === McpErrorCode.RequestTimeout || error.code === McpErrorCode.ConnectionClosed
    );
  }

  const { code, request } = (error ?? {}) as AxiosLikeError;
  if (typeof code === 'string' && NETWORK_ERROR_CODES.has(code)) return true;

  // A request went out and nothing came back.
  return request != null && !hasResponse(error);
};

/** Whether the user has to act: reauthorize the connector, or fix its credentials or settings. */
const isKnownUserError = (error: unknown): boolean =>
  isConnectorAuthorizationError(error) || (error instanceof Error && isUserError(error));

/**
 * Tells a vendor's rejection apart from a vendor outage, an unreachable vendor, a call Kibana's
 * own egress policy refused, a problem the user has to fix, and a bug in the connector's own
 * code, so a rise in connector bugs can be seen in telemetry.
 *
 * Only called for failures the connector returns; failures the framework handles itself
 * (missing Kibana privileges, rate limiting, disabled connectors, invalid config) never reach
 * here.
 */
export const classifyConnectorFailure = (error: unknown): ConnectorExecuteFailureClass => {
  const chain = getErrorChain(error);

  // Checked first: a refused redirect otherwise looks like a request that got no response. An
  // admin has to widen `xpack.actions.allowedHosts`; neither the connector nor the vendor is at
  // fault.
  if (chain.some((current) => current instanceof AllowlistDeniedError)) return 'denied';

  const status = getVendorStatus(error);

  if (status !== undefined && status >= 500) return 'vendor_5xx';
  if (status !== undefined && status >= 400) return 'vendor_4xx';
  // A response outside the error ranges means the handler threw for a reason of its own.
  if (status === undefined && chain.some(isNetworkError)) return 'network';

  // Checked after the vendor and the network, which say more about what went wrong.
  return chain.some(isKnownUserError) ? 'user' : 'handler';
};
