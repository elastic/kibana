/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreSetup, IRouter, PluginInitializerContext } from '@kbn/core/server';
import { AI_AVAILABILITY_ROUTE } from '@kbn/esql-types';
import type { EsqlServerPluginStart } from '../types';
import { registerAiAvailabilityRoute } from './ai_availability_route';

jest.mock('./helpers', () => ({
  resolveConnectorId: jest.fn(),
}));

const { resolveConnectorId } = jest.requireMock('./helpers');

const buildMocks = ({ withInference = true }: { withInference?: boolean } = {}) => {
  const handler = jest.fn();
  const router = {
    get: jest.fn((_, routeHandler) => {
      handler.mockImplementation(routeHandler);
    }),
  };

  const hasPrivileges = jest.fn();
  const requestHandlerContext = {
    core: Promise.resolve({
      elasticsearch: { client: { asCurrentUser: { security: { hasPrivileges } } } },
    }),
  };
  const request = { headers: {} };
  const response = { ok: jest.fn((r) => ({ status: 200, ...r })) };

  const getConnectorById = jest.fn();
  const inference = { getConnectorById };
  const searchInferenceEndpoints = { endpoints: { getForFeature: jest.fn() } };
  const getStartServices = jest
    .fn()
    .mockResolvedValue([{}, withInference ? { inference, searchInferenceEndpoints } : {}]);
  const context = { logger: { get: () => ({ debug: jest.fn(), error: jest.fn() }) } };

  registerAiAvailabilityRoute(
    router as unknown as IRouter,
    getStartServices as unknown as CoreSetup<EsqlServerPluginStart>['getStartServices'],
    context as unknown as PluginInitializerContext
  );

  const callRoute = () => handler(requestHandlerContext, request, response);

  return {
    router,
    request,
    inference,
    searchInferenceEndpoints,
    response,
    getConnectorById,
    hasPrivileges,
    callRoute,
  };
};

describe('registerAiAvailabilityRoute', () => {
  beforeEach(() => jest.clearAllMocks());

  it('registers a GET handler at the shared path', () => {
    const { router } = buildMocks();
    expect(router.get).toHaveBeenCalledWith(
      expect.objectContaining({ path: AI_AVAILABILITY_ROUTE }),
      expect.any(Function)
    );
  });

  it('is unavailable without the inference plugin', async () => {
    const { response, callRoute } = buildMocks({ withInference: false });

    await callRoute();

    expect(response.ok).toHaveBeenCalledWith({ body: { available: false } });
    expect(resolveConnectorId).not.toHaveBeenCalled();
  });

  it('is unavailable without a connector', async () => {
    const { response, getConnectorById, callRoute } = buildMocks();
    resolveConnectorId.mockResolvedValue(undefined);

    await callRoute();

    expect(response.ok).toHaveBeenCalledWith({ body: { available: false } });
    expect(getConnectorById).not.toHaveBeenCalled();
  });

  it('is unavailable when the connector cannot be read', async () => {
    const { response, getConnectorById, hasPrivileges, callRoute } = buildMocks();
    resolveConnectorId.mockResolvedValue('missing-connector');
    getConnectorById.mockRejectedValue(new Error('Connector not found'));

    await callRoute();

    expect(response.ok).toHaveBeenCalledWith({ body: { available: false } });
    expect(hasPrivileges).not.toHaveBeenCalled();
  });

  it('is available for an inference endpoint when the user has monitor_inference', async () => {
    const {
      request,
      inference,
      searchInferenceEndpoints,
      response,
      getConnectorById,
      hasPrivileges,
      callRoute,
    } = buildMocks();
    resolveConnectorId.mockResolvedValue('.gp-llm-v2-chat_completion');
    getConnectorById.mockResolvedValue({ isInferenceEndpoint: true });
    hasPrivileges.mockResolvedValue({ has_all_requested: true });

    await callRoute();

    // The same connector the AI routes would call
    expect(resolveConnectorId).toHaveBeenCalledWith({
      inference,
      request,
      searchInferenceEndpoints,
    });
    expect(getConnectorById).toHaveBeenCalledWith('.gp-llm-v2-chat_completion', request);
    expect(hasPrivileges).toHaveBeenCalledWith({ cluster: ['monitor_inference'] });
    expect(response.ok).toHaveBeenCalledWith({ body: { available: true } });
  });

  it('is unavailable for an inference endpoint when the user lacks monitor_inference', async () => {
    const { response, getConnectorById, hasPrivileges, callRoute } = buildMocks();
    resolveConnectorId.mockResolvedValue('.gp-llm-v2-chat_completion');
    getConnectorById.mockResolvedValue({ isInferenceEndpoint: true });
    hasPrivileges.mockResolvedValue({ has_all_requested: false });

    await callRoute();

    expect(response.ok).toHaveBeenCalledWith({ body: { available: false } });
  });

  it('is available for a stack connector without checking privileges', async () => {
    const { response, getConnectorById, hasPrivileges, callRoute } = buildMocks();
    resolveConnectorId.mockResolvedValue('my-openai-connector');
    getConnectorById.mockResolvedValue({ isInferenceEndpoint: false });

    await callRoute();

    expect(hasPrivileges).not.toHaveBeenCalled();
    expect(response.ok).toHaveBeenCalledWith({ body: { available: true } });
  });

  it('is available when the privilege check fails, as before the check existed', async () => {
    const { response, getConnectorById, hasPrivileges, callRoute } = buildMocks();
    resolveConnectorId.mockResolvedValue('.gp-llm-v2-chat_completion');
    getConnectorById.mockResolvedValue({ isInferenceEndpoint: true });
    hasPrivileges.mockRejectedValue(new Error('Security must be explicitly enabled'));

    await callRoute();

    expect(response.ok).toHaveBeenCalledWith({ body: { available: true } });
  });
});
