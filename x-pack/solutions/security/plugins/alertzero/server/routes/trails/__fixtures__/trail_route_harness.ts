/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import type { httpServerMock } from '@kbn/core-http-server-mocks';
import { httpServiceMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { Type } from '@kbn/config-schema';
import { InvalidStartedAfterError } from '../../../services/watches/invalid_started_after_error';
import type { WatchWorkflowsManagementClient } from '../../../services/watches/watch_workflows_management_client';
import type { RouteDependencies } from '../../register_routes';

type RouteHandler = (
  context: unknown,
  request: ReturnType<typeof httpServerMock.createKibanaRequest>,
  response: ReturnType<typeof httpServerMock.createResponseFactory>
) => Promise<unknown>;

interface RequestSchemas {
  query?: Type<unknown>;
  params?: Type<unknown>;
}

export interface TrailRouteHarnessOptions {
  /** `null` is workflows management being unavailable. */
  management?: WatchWorkflowsManagementClient | null;
  /** Makes `getHuntServices().getProposalsService()` throw, as when the proposals plugin is missing. */
  proposalsMissing?: boolean;
  spaceId?: string;
}

/**
 * Registers one trail route against a mocked router with every dependency it can reach faked, and
 * hands back the registered route config, its handler and request schemas.
 */
export const setupTrailRoute = (
  register: (deps: RouteDependencies) => void,
  {
    management = null,
    proposalsMissing = false,
    spaceId = 'default',
  }: TrailRouteHarnessOptions = {}
) => {
  const router = httpServiceMock.createRouter();
  const addVersion = jest.fn();
  (router.versioned.get as jest.Mock).mockReturnValue({ addVersion });

  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const asScoped = jest.fn(() => ({ asCurrentUser: esClient }));
  const conversations = {} as ConversationPublicClient;
  const getScopedClient = jest.fn().mockResolvedValue(conversations);
  const proposalsService = { list: jest.fn(), getLatestRevisions: jest.fn() };
  const getProposalsService = jest.fn(() => {
    if (proposalsMissing) {
      throw new Error('proposals plugin start contract is not available');
    }
    return proposalsService;
  });
  const logger = loggingSystemMock.createLogger();

  register({
    router,
    logger,
    getSpaceId: () => spaceId,
    getClusterClient: () => ({ asScoped }),
    getWorkflowsManagement: () => management ?? undefined,
    getAgentBuilderConversations: () => ({ getScopedClient }),
    getHuntServices: () => ({ getProposalsService }),
  } as unknown as RouteDependencies);

  const [routeConfig] = (router.versioned.get as jest.Mock).mock.calls[0] as [
    {
      path: string;
      access: string;
      security: { authz: { requiredPrivileges: string[] } };
    },
  ];
  const [versionConfig, handler] = addVersion.mock.calls[0] as [
    { version: string; validate: { request: RequestSchemas } },
    RouteHandler,
  ];

  return {
    routeConfig,
    versionConfig,
    handler,
    schemas: versionConfig.validate.request,
    logger,
    esClient,
    asScoped,
    conversations,
    getScopedClient,
    proposalsService,
    getProposalsService,
  };
};

export type TrailRouteResponse = ReturnType<typeof httpServerMock.createResponseFactory>;

/**
 * Registers the shared error-mapping tests of a trail route. `run` makes the route's service reject
 * with the given error, calls the handler, and returns its response and the route logger.
 */
export const itMapsServiceErrors = (
  run: (error: unknown) => Promise<{
    response: TrailRouteResponse;
    logger: ReturnType<typeof loggingSystemMock.createLogger>;
  }>
) => {
  it('maps InvalidStartedAfterError to 400', async () => {
    const error = new InvalidStartedAfterError('not-a-date');
    const { response } = await run(error);

    expect(response.badRequest).toHaveBeenCalledWith({ body: { message: error.message } });
    expect(response.customError).not.toHaveBeenCalled();
  });

  it.each([
    ['statusCode', { statusCode: 403 }],
    ['meta.statusCode', { meta: { statusCode: 403 } }],
    ['Boom output.statusCode', { output: { statusCode: 403 } }],
  ])('maps a service error with status 403 to 403 (%s)', async (_label, error) => {
    const { response } = await run(error);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: { message: 'Forbidden' },
    });
  });

  it('maps any other service error to 500 without leaking the message', async () => {
    const { response, logger } = await run(new Error('boom: secret index name'));

    expect(response.customError).toHaveBeenCalledTimes(1);
    const [{ statusCode, body }] = response.customError.mock.calls[0];
    expect(statusCode).toBe(500);
    expect(JSON.stringify(body)).not.toContain('boom');
    expect(JSON.stringify(body)).not.toContain('secret');
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('boom: secret index name'));
  });

  it('maps a 404 service error to 500: a missing record is a resolution, not a route not-found', async () => {
    const { response } = await run({ statusCode: 404 });

    expect(response.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
  });
};
