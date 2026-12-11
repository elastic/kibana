/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { RequestHandler } from '@kbn/core/server';
import { requestContextMock } from '../../lib/detection_engine/routes/__mocks__';
import type { EndpointApiNeededAuthz } from './with_endpoint_authz';
import { withEndpointAuthz } from './with_endpoint_authz';
import type { EndpointAuthz } from '../../../common/endpoint/types/authz';
import { EndpointAuthorizationError, NotFoundError } from '../errors';
import { getEndpointAuthzInitialStateMock } from '../../../common/endpoint/service/authz/mocks';

describe('When using `withEndpointAuthz()`', () => {
  let mockRequestHandler: jest.Mocked<RequestHandler>;
  let mockContext: ReturnType<typeof requestContextMock.create>;
  let mockRequest: ReturnType<typeof httpServerMock.createKibanaRequest>;
  let mockResponse: ReturnType<typeof httpServerMock.createResponseFactory>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  beforeEach(() => {
    mockRequestHandler = jest.fn(async (_context, _request, response) => {
      return response.ok();
    });
    mockContext = requestContextMock.create();
    mockResponse = httpServerMock.createResponseFactory();
    mockRequest = httpServerMock.createKibanaRequest();
    logger = loggingSystemMock.createLogger();
  });

  it.each<EndpointApiNeededAuthz[]>([
    [{}],
    [{ all: undefined }],
    [{ all: [] }],
    [{ any: undefined }],
    [{ any: [] }],
    [{ all: undefined, any: undefined }],
    [{ all: [], any: [] }],
  ])('should turn off authz validation when using %j', (neededAuthz) => {
    withEndpointAuthz(neededAuthz, logger, mockRequestHandler);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Authorization disabled for API route:')
    );
  });

  it.each<[EndpointApiNeededAuthz, Partial<EndpointAuthz>]>([
    [{ all: ['canAccessEndpointManagement', 'canCreateArtifactsByPolicy'] }, {}],
    [
      { any: ['canAccessEndpointManagement', 'canCreateArtifactsByPolicy'] },
      { canCreateArtifactsByPolicy: false },
    ],
    [
      {
        all: ['canAccessEndpointManagement'],
        any: ['canCreateArtifactsByPolicy', 'canIsolateHost'],
      },
      { canCreateArtifactsByPolicy: false },
    ],
  ])('should grant access when needed authz is %j', async (neededAuthz, authzOverrides) => {
    mockContext.securitySolution.getEndpointAuthz.mockResolvedValue(
      getEndpointAuthzInitialStateMock(authzOverrides)
    );

    await withEndpointAuthz(neededAuthz, logger, mockRequestHandler)(
      coreMock.createCustomRequestHandlerContext(mockContext),
      mockRequest,
      mockResponse
    );

    expect(mockRequestHandler).toHaveBeenCalled();
  });

  it.each<[EndpointApiNeededAuthz, Partial<EndpointAuthz>]>([
    [
      { all: ['canAccessEndpointManagement', 'canCreateArtifactsByPolicy'] },
      { canCreateArtifactsByPolicy: false },
    ],
    [
      { any: ['canAccessEndpointManagement', 'canCreateArtifactsByPolicy'] },
      { canAccessEndpointManagement: false, canCreateArtifactsByPolicy: false },
    ],
    [
      {
        all: ['canAccessEndpointManagement'],
        any: ['canCreateArtifactsByPolicy'],
      },
      { canCreateArtifactsByPolicy: false },
    ],
  ])('should deny access when not authorized for %j', async (neededAuthz, authzOverrides) => {
    mockContext.securitySolution.getEndpointAuthz.mockResolvedValue(
      getEndpointAuthzInitialStateMock(authzOverrides)
    );
    await withEndpointAuthz(neededAuthz, logger, mockRequestHandler)(
      coreMock.createCustomRequestHandlerContext(mockContext),
      mockRequest,
      mockResponse
    );

    expect(mockRequestHandler).not.toHaveBeenCalled();
    expect(mockResponse.forbidden).toHaveBeenCalledWith({
      body: expect.any(EndpointAuthorizationError),
    });
  });

  it('should call additionalChecks callback if defined', async () => {
    const additionalChecks = jest.fn();
    const routeContextMock = coreMock.createCustomRequestHandlerContext(mockContext);
    await withEndpointAuthz(
      { any: ['canGetRunningProcesses'] },
      logger,
      mockRequestHandler,
      additionalChecks
    )(routeContextMock, mockRequest, mockResponse);

    expect(additionalChecks).toHaveBeenCalledWith(routeContextMock, mockRequest);
    expect(mockRequestHandler).toHaveBeenCalled();
  });

  it('should deny access if additionalChecks callback throws an error', async () => {
    const error = new NotFoundError('something happen');
    const additionalChecks = jest.fn(async () => {
      throw error;
    });
    const routeContextMock = coreMock.createCustomRequestHandlerContext(mockContext);
    await withEndpointAuthz(
      { any: ['canGetRunningProcesses'] },
      logger,
      mockRequestHandler,
      additionalChecks
    )(routeContextMock, mockRequest, mockResponse);

    expect(mockRequestHandler).not.toHaveBeenCalled();
    expect(mockResponse.notFound).toHaveBeenCalledWith({
      body: error,
    });
  });

  it('should call onForbidden with the returned authorization error when denying access', async () => {
    mockContext.securitySolution.getEndpointAuthz.mockResolvedValue(
      getEndpointAuthzInitialStateMock({ canWritePolicyManagement: false })
    );
    const onForbidden = jest.fn();
    const routeContextMock = coreMock.createCustomRequestHandlerContext(mockContext);

    await withEndpointAuthz(
      { all: ['canWritePolicyManagement'] },
      logger,
      mockRequestHandler,
      undefined,
      onForbidden
    )(routeContextMock, mockRequest, mockResponse);

    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(onForbidden).toHaveBeenCalledWith(
      routeContextMock,
      mockRequest,
      expect.any(EndpointAuthorizationError)
    );
    expect(mockResponse.forbidden).toHaveBeenCalledWith({ body: onForbidden.mock.calls[0][2] });
  });

  it('should still deny access when onForbidden throws', async () => {
    mockContext.securitySolution.getEndpointAuthz.mockResolvedValue(
      getEndpointAuthzInitialStateMock({ canWritePolicyManagement: false })
    );
    const onForbidden = jest.fn(async () => {
      throw new Error('audit failed');
    });

    await withEndpointAuthz(
      { all: ['canWritePolicyManagement'] },
      logger,
      mockRequestHandler,
      undefined,
      onForbidden
    )(coreMock.createCustomRequestHandlerContext(mockContext), mockRequest, mockResponse);

    expect(mockRequestHandler).not.toHaveBeenCalled();
    expect(mockResponse.forbidden).toHaveBeenCalledWith({
      body: expect.any(EndpointAuthorizationError),
    });
  });

  it('should not call onForbidden when granting access', async () => {
    mockContext.securitySolution.getEndpointAuthz.mockResolvedValue(
      getEndpointAuthzInitialStateMock()
    );
    const onForbidden = jest.fn();

    await withEndpointAuthz(
      { all: ['canAccessEndpointManagement'] },
      logger,
      mockRequestHandler,
      undefined,
      onForbidden
    )(coreMock.createCustomRequestHandlerContext(mockContext), mockRequest, mockResponse);

    expect(onForbidden).not.toHaveBeenCalled();
    expect(mockRequestHandler).toHaveBeenCalled();
  });
});
