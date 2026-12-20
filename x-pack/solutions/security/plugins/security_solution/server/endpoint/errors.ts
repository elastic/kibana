/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable max-classes-per-file */

import { i18n } from '@kbn/i18n';
import { EndpointError } from '../../common/endpoint/errors';

export const ENDPOINT_AUTHZ_ERROR_MESSAGE = i18n.translate(
  'xpack.securitySolution.errors.noEndpointAuthzApiErrorMessage',
  { defaultMessage: 'Endpoint authorization failure' }
);

export class NotFoundError extends EndpointError {}

/**
 * Values of `attributes.code` on an endpoint route error body. Callers such as workflow steps branch on
 * these instead of matching the message.
 */
export const ENDPOINT_ROUTE_ERROR_CODES = {
  AGENT_NOT_IN_SPACE: 'AGENT_NOT_IN_SPACE',
  UNSUPPORTED_AGENT_CAPABILITY: 'UNSUPPORTED_AGENT_CAPABILITY',
} as const;
export type EndpointRouteErrorCode =
  (typeof ENDPOINT_ROUTE_ERROR_CODES)[keyof typeof ENDPOINT_ROUTE_ERROR_CODES];

/** An agent does not exist in the active space (it may exist in another one). Returned as a `404`. */
export class EndpointAgentNotInSpaceError extends NotFoundError {
  /** Core copies `attributes` into the response body. */
  public readonly attributes = { code: ENDPOINT_ROUTE_ERROR_CODES.AGENT_NOT_IN_SPACE };
}

export class EndpointAppContentServicesNotSetUpError extends EndpointError {
  constructor() {
    super('EndpointAppContextService has not been set up (EndpointAppContextService.setup())');
  }
}

export class EndpointAppContentServicesNotStartedError extends EndpointError {
  constructor() {
    super('EndpointAppContextService has not been started (EndpointAppContextService.start())');
  }
}

export class EndpointAuthorizationError extends EndpointError {
  constructor(meta?: unknown) {
    super(ENDPOINT_AUTHZ_ERROR_MESSAGE, meta);
  }
}

export class EndpointHttpError extends EndpointError {
  constructor(
    message: string,
    public readonly statusCode: number = 500,
    public readonly meta?: unknown
  ) {
    super(message, meta);
  }
}
