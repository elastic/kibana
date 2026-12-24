/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { ResponseActionsUnsupportedCapabilityError } from '../services/actions/clients/errors';
import { errorHandler } from './error_handler';
import {
  ENDPOINT_ROUTE_ERROR_CODES,
  EndpointAgentNotInSpaceError,
  EndpointAuthorizationError,
  NotFoundError,
} from '../errors';

describe('endpoint route errorHandler', () => {
  let res: ReturnType<typeof httpServerMock.createResponseFactory>;
  const logger = loggingSystemMock.createLogger();

  beforeEach(() => {
    res = httpServerMock.createResponseFactory();
  });

  it('should return 404 with the route error code for an agent outside the space', () => {
    const error = new EndpointAgentNotInSpaceError('Agent 123 not found');
    errorHandler(logger, res, error);

    expect(res.notFound).toHaveBeenCalledWith({ body: error });
    expect(error).toMatchObject({
      message: 'Agent 123 not found',
      attributes: { code: ENDPOINT_ROUTE_ERROR_CODES.AGENT_NOT_IN_SPACE },
    });
  });

  it('should return 400 with the capability code in the response body', () => {
    const error = new ResponseActionsUnsupportedCapabilityError('Unsupported capability');

    errorHandler(logger, res, error);

    expect(res.customError).toHaveBeenCalledWith({
      statusCode: 400,
      body: expect.objectContaining({
        message: 'Unsupported capability',
        attributes: { code: 'UNSUPPORTED_AGENT_CAPABILITY' },
      }),
    });
  });

  it('should return any other NotFoundError as a 404 without a route error code', () => {
    const error = new NotFoundError('Action [1] not found');
    errorHandler(logger, res, error);

    expect(res.notFound).toHaveBeenCalledWith({ body: error });
  });

  it('should return EndpointAuthorizationError as a 403', () => {
    const error = new EndpointAuthorizationError();
    errorHandler(logger, res, error);

    expect(res.forbidden).toHaveBeenCalledWith({ body: error });
  });
});
