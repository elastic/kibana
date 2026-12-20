/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Attributes } from '@opentelemetry/api';
import { metrics, ValueType } from '@opentelemetry/api';
import type { ConnectorExecuteFailureClass } from '../../common';
import { ActionExecutionSourceType } from './action_execution_source';

const meter = metrics.getMeter('kibana.actions');

export const connectorCreateCounter = meter.createCounter('kibana.actions.connector.create.count', {
  description: 'Connector creation attempts by connector type, auth type and outcome.',
  unit: '{connector}',
  valueType: ValueType.INT,
});

export const connectorExecuteCounter = meter.createCounter(
  'kibana.actions.connector.execute.count',
  {
    description: 'Connector execution attempts by connector type, sub-action and outcome.',
    unit: '{execution}',
    valueType: ValueType.INT,
  }
);

export const connectorExecuteDuration = meter.createHistogram(
  'kibana.actions.connector.execute.duration',
  {
    description: 'Duration of connector executions that reached the connector executor.',
    unit: 'ms',
    valueType: ValueType.DOUBLE,
    advice: {
      explicitBucketBoundaries: [50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000],
    },
  }
);

export const connectorAuthCounter = meter.createCounter('kibana.actions.connector.auth.count', {
  description: 'Connector authentication attempts by auth type, phase and outcome.',
  unit: '{attempt}',
  valueType: ValueType.INT,
});

export const connectorRedirectCounter = meter.createCounter(
  'kibana.actions.connector.redirect.count',
  {
    description:
      'Redirects followed by connector requests, by connector type, whether the redirect left the original origin and whether headers were removed.',
    unit: '{redirect}',
    valueType: ValueType.INT,
  }
);

export type ConnectorCreateErrorType = 'conflict' | 'invalid' | 'unauthorized' | 'other';
export type ConnectorExecuteErrorType =
  | 'rate_limited'
  | 'invalid'
  | 'unauthorized'
  | 'auth_failed'
  | 'disabled'
  | 'other';
export type ConnectorAuthErrorType =
  | 'rate_limited'
  | 'invalid'
  | 'unauthorized'
  | 'provider_error'
  | 'user_mismatch'
  | 'token_request_failed'
  | 'authorization_failed'
  | 'other';

/** `initiate` starts the OAuth flow, `authorize` is the callback that completes it. */
export type ConnectorAuthPhase = 'initiate' | 'authorize' | 'token' | 'execute';

/** How an execution was triggered, derived from the execution source type. */
export type ConnectorExecuteOrigin =
  | 'saved_object'
  | 'http_request'
  | 'notification'
  | 'background_task'
  | 'agent_builder'
  | 'workflow'
  | 'none';

/** Who is responsible for a failed execution. */
export type ConnectorErrorSource = 'user' | 'framework';

/**
 * The vendor status codes reported as themselves. Anything else is reported as `unknown`, so
 * the label stays low-cardinality whatever a vendor answers; `error.failure_class` still
 * carries the 4xx/5xx split for the codes that fall through.
 */
const REPORTED_STATUS_CODES = new Set([
  400, 401, 403, 404, 408, 409, 413, 422, 429, 500, 502, 503, 504,
]);

/**
 * Error names reported as themselves. A `TypeError` or `SyntaxError` means the handler crashed
 * on the data it got, which is what a vendor changing a response looks like; a plain `Error`
 * means the connector rejected something deliberately. Anything else is `unknown`.
 */
const REPORTED_ERROR_NAMES = new Set([
  'AllowlistDeniedError',
  'AxiosError',
  'ConnectorAuthorizationError',
  'Error',
  'RangeError',
  'ReferenceError',
  'RelayRequestError',
  'SyntaxError',
  'TypeError',
]);

/**
 * Failure classes whose `error.failure_class` (and `error.status_code`) already say why the
 * call failed; the thrown error's name adds series without adding information, so it is left off.
 */
const CLASSES_WITHOUT_ERROR_NAME = new Set<ConnectorExecuteFailureClass>([
  'vendor_4xx',
  'vendor_5xx',
  'network',
  'denied',
]);

const NO_AUTH_TYPE = 'none';
/** Sub-action reported for connectors that have a single operation and no sub-actions. */
export const DEFAULT_SUB_ACTION = 'default';
const UNKNOWN_LABEL = 'unknown';
/** Sub-action reported when a request names an operation the connector doesn't register. */
export const UNKNOWN_SUB_ACTION = UNKNOWN_LABEL;

/** Bounds a request-supplied label: values that aren't known to the server are reported as "unknown". */
export const toBoundedLabel = (value: string, isKnown: boolean): string =>
  isKnown ? value : UNKNOWN_LABEL;

const OPERATION_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

/**
 * Bounds an operation a handler reports, such as the MCP tool behind a generic `callTool` action.
 * The name is caller-supplied, so only a tool-name shape is kept; anything else is "unknown".
 */
export const toBoundedOperation = (operation: string): string =>
  toBoundedLabel(operation, OPERATION_PATTERN.test(operation));

/** Reads the auth type of a connector from its secrets, falling back to its config. */
export const getConnectorAuthType = ({
  config,
  secrets,
}: {
  config?: { authType?: unknown } | null;
  secrets?: { authType?: unknown } | null;
}): string => {
  const authType = secrets?.authType ?? config?.authType;
  return typeof authType === 'string' && authType.length > 0 ? authType : NO_AUTH_TYPE;
};

/** Maps an execution source type onto a bounded origin label. */
export const getConnectorExecuteOrigin = (
  sourceType?: ActionExecutionSourceType
): ConnectorExecuteOrigin => {
  switch (sourceType) {
    case ActionExecutionSourceType.SAVED_OBJECT:
      return 'saved_object';
    case ActionExecutionSourceType.HTTP_REQUEST:
      return 'http_request';
    case ActionExecutionSourceType.NOTIFICATION:
      return 'notification';
    case ActionExecutionSourceType.BACKGROUND_TASK:
      return 'background_task';
    case ActionExecutionSourceType.AGENT_BUILDER:
      return 'agent_builder';
    case ActionExecutionSourceType.WORKFLOW:
      return 'workflow';
    default:
      return 'none';
  }
};

/** Maps an HTTP status carried by a thrown Boom error onto a connector create error type. */
export const getConnectorCreateErrorType = (error: unknown): ConnectorCreateErrorType => {
  const statusCode = (error as { output?: { statusCode?: number } } | undefined)?.output
    ?.statusCode;
  switch (statusCode) {
    case 400:
      return 'invalid';
    case 401:
    case 403:
      return 'unauthorized';
    case 409:
      return 'conflict';
    default:
      return 'other';
  }
};

/** Maps the HTTP status of a failed OAuth flow start onto a connector auth error type. */
export const getConnectorAuthInitiateErrorType = (statusCode: number): ConnectorAuthErrorType => {
  switch (statusCode) {
    case 400:
    case 404:
      return 'invalid';
    case 401:
    case 403:
      return 'unauthorized';
    case 429:
      return 'rate_limited';
    default:
      return 'other';
  }
};

export interface RecordConnectorCreateOpts {
  connectorType: string;
  authType: string;
  /** Whether the connector type is defined by a connector spec (v2) rather than a legacy connector type (v1). */
  specBased: boolean;
  errorType?: ConnectorCreateErrorType;
}

export const recordConnectorCreate = ({
  connectorType,
  authType,
  specBased,
  errorType,
}: RecordConnectorCreateOpts): void => {
  connectorCreateCounter.add(1, {
    'connector.type': connectorType,
    'connector.auth_type': authType,
    'connector.spec_based': specBased,
    success: errorType === undefined,
    ...(errorType ? { 'error.type': errorType } : {}),
  });
};

export interface BoundedConnectorFailure {
  failureClass?: ConnectorExecuteFailureClass;
  statusCode?: string;
  errorName?: string;
}

/**
 * Bounds what a failed execution reports about why it failed, so the OTel counter and the
 * event log (and the telemetry built from it) carry the same low-cardinality values.
 */
export const getBoundedConnectorFailure = ({
  failureClass,
  statusCode,
  errorName,
}: {
  failureClass?: ConnectorExecuteFailureClass;
  statusCode?: number;
  errorName?: string;
}): BoundedConnectorFailure => ({
  ...(failureClass ? { failureClass } : {}),
  ...(statusCode !== undefined
    ? { statusCode: toBoundedLabel(String(statusCode), REPORTED_STATUS_CODES.has(statusCode)) }
    : {}),
  ...(errorName && !(failureClass && CLASSES_WITHOUT_ERROR_NAME.has(failureClass))
    ? { errorName: toBoundedLabel(errorName, REPORTED_ERROR_NAMES.has(errorName)) }
    : {}),
});

export interface RecordConnectorExecuteOpts {
  connectorType: string;
  /** Whether the connector type is defined by a connector spec (v2) rather than a legacy connector type (v1). */
  specBased: boolean;
  origin: ConnectorExecuteOrigin;
  subAction?: string;
  errorType?: ConnectorExecuteErrorType;
  errorSource?: ConnectorErrorSource;
  /** Why a connector's own handler failed, when the failure came from one. */
  failureClass?: ConnectorExecuteFailureClass;
  /** The HTTP status the vendor answered with, reported bounded. */
  statusCode?: number;
  /** The thrown error's name, reported bounded. */
  errorName?: string;
  durationMs?: number;
}

export const recordConnectorExecute = ({
  connectorType,
  specBased,
  origin,
  subAction,
  errorType,
  errorSource,
  failureClass,
  statusCode,
  errorName,
  durationMs,
}: RecordConnectorExecuteOpts): void => {
  const attributes: Attributes = {
    'connector.type': connectorType,
    'connector.spec_based': specBased,
    'connector.origin': origin,
    ...(subAction ? { 'connector.sub_action': subAction } : {}),
    success: errorType === undefined,
    ...(errorType ? { 'error.type': errorType } : {}),
  };

  const failure = errorType
    ? getBoundedConnectorFailure({ failureClass, statusCode, errorName })
    : {};

  connectorExecuteCounter.add(1, {
    ...attributes,
    ...(errorType && errorSource ? { 'error.source': errorSource } : {}),
    ...(failure.failureClass ? { 'error.failure_class': failure.failureClass } : {}),
    ...(failure.statusCode ? { 'error.status_code': failure.statusCode } : {}),
    ...(failure.errorName ? { 'error.name': failure.errorName } : {}),
  });

  if (durationMs !== undefined) {
    connectorExecuteDuration.record(durationMs, attributes);
  }
};

export interface RecordConnectorAuthOpts {
  phase: ConnectorAuthPhase;
  authType: string;
  connectorType?: string;
  errorType?: ConnectorAuthErrorType;
}

export const recordConnectorAuth = ({
  phase,
  authType,
  connectorType,
  errorType,
}: RecordConnectorAuthOpts): void => {
  connectorAuthCounter.add(1, {
    'auth.phase': phase,
    'connector.auth_type': authType,
    ...(connectorType ? { 'connector.type': connectorType } : {}),
    success: errorType === undefined,
    ...(errorType ? { 'error.type': errorType } : {}),
  });
};

export interface RecordConnectorRedirectOpts {
  connectorType?: string;
  statusCode: number;
  crossOrigin: boolean;
  headersRemoved: boolean;
}

export const recordConnectorRedirect = ({
  connectorType,
  statusCode,
  crossOrigin,
  headersRemoved,
}: RecordConnectorRedirectOpts): void => {
  connectorRedirectCounter.add(1, {
    'connector.type': connectorType ?? UNKNOWN_LABEL,
    'http.response.status_code': statusCode,
    'redirect.cross_origin': crossOrigin,
    'redirect.headers_removed': headersRemoved,
  });
};
