/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { IUiSettingsClient } from '@kbn/core-ui-settings-server';
import type { EbtTelemetryClient } from '../../../lib/telemetry/ebt';
import type { GetScopedClients, RouteHandlerScopedClients } from '../../../routes/types';
import {
  createMockToolContext,
  createSignificantEventsServer,
  invokeHandler,
  sourceWithSlug,
} from '../../utils/test_helpers';
import {
  createQueryKnowledgeIndicatorTool,
  SIGNIFICANT_EVENTS_KNOWLEDGE_INDICATOR_CREATE_QUERY_TOOL_ID,
} from './tool';
import { assertSignificantEventsAccess } from '../../../routes/utils/assert_significant_events_access';

jest.mock('../../../routes/utils/assert_significant_events_access', () => ({
  assertSignificantEventsAccess: jest.fn(),
}));

describe('ki_query_create tool', () => {
  const logger = loggingSystemMock.createLogger();
  const server = createSignificantEventsServer({ featurePrivilege: 'all' });
  const request = {} as unknown as KibanaRequest;
  const uiSettings = {} as unknown as IUiSettingsClient;
  const telemetry = {
    trackAgentBuilderKnowledgeIndicatorCreated: jest.fn(),
  } as unknown as EbtTelemetryClient;

  const queryParams = {
    slug: 'logs.test',
    title: 'suspicious query',
    description: 'desc',
    esql: { query: 'FROM logs.test | WHERE level == "error"' },
  };

  // Scoped clients that let a write through, so only the privilege check can stop it.
  const createScopedClients = (kiClient: object) =>
    jest.fn(async () => {
      return {
        sourcesClient: {
          list: jest.fn().mockResolvedValue({
            sources: [sourceWithSlug('logs.test', { view_name: 'logs.test' })],
            total: 1,
          }),
        },
        getKnowledgeIndicatorClient: jest.fn().mockResolvedValue(kiClient),
        licensing: {},
        uiSettingsClient: { get: jest.fn().mockResolvedValue(false) },
      } as unknown as RouteHandlerScopedClients;
    }) as unknown as jest.MockedFunction<GetScopedClients>;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses the expected tool id', () => {
    const getScopedClients = jest.fn() as unknown as jest.MockedFunction<GetScopedClients>;
    const tool = createQueryKnowledgeIndicatorTool({
      getScopedClients,
      server,
      logger,
      telemetry,
    });

    expect(tool.id).toBe(SIGNIFICANT_EVENTS_KNOWLEDGE_INDICATOR_CREATE_QUERY_TOOL_ID);
    expect(tool.id).toBe('platform.sig_events.ki_query_create');
  });

  it('uses always confirmation policy with custom prompt', async () => {
    const getScopedClients = jest.fn() as unknown as jest.MockedFunction<GetScopedClients>;
    const tool = createQueryKnowledgeIndicatorTool({
      getScopedClients,
      server,
      logger,
      telemetry,
    });

    expect(tool.confirmation?.askUser).toBe('always');

    const confirmation = await tool.confirmation?.getConfirmation?.({
      toolParams: {
        slug: 'logs.test',
        title: 'Checkout 5xx burst detector',
        description: 'Detects 5xx bursts',
        esql: {
          query: 'FROM logs.test, logs.test.* | WHERE http.response.status_code >= 500',
        },
      },
      context: createMockToolContext(),
    });

    expect(confirmation).toEqual(
      expect.objectContaining({
        title: 'Save Query KI',
        confirm_text: 'Save',
        cancel_text: 'Cancel',
      })
    );
    expect(confirmation?.message).toContain('source "logs.test"');
    expect(confirmation?.message).toContain('title: "Checkout 5xx burst detector"');
    expect(confirmation?.message).toContain(
      'esql: "FROM logs.test, logs.test.* | WHERE http.response.status_code >= 500"'
    );
  });

  it('availability returns available when access check succeeds', async () => {
    (assertSignificantEventsAccess as jest.Mock).mockResolvedValueOnce(undefined);

    const getScopedClients = jest.fn(async () => {
      return { licensing: {}, uiSettingsClient: {} } as unknown as RouteHandlerScopedClients;
    }) as unknown as jest.MockedFunction<GetScopedClients>;

    const tool = createQueryKnowledgeIndicatorTool({
      getScopedClients,
      server,
      logger,
      telemetry,
    });

    const res = await tool.availability!.handler({ request, uiSettings, spaceId: 'default' });
    expect(res).toEqual({ status: 'available' });
  });

  it('availability returns unavailable when access check throws', async () => {
    (assertSignificantEventsAccess as jest.Mock).mockRejectedValueOnce(new Error('nope'));

    const getScopedClients = jest.fn(async () => {
      return { licensing: {}, uiSettingsClient: {} } as unknown as RouteHandlerScopedClients;
    }) as unknown as jest.MockedFunction<GetScopedClients>;

    const tool = createQueryKnowledgeIndicatorTool({
      getScopedClients,
      server,
      logger,
      telemetry,
    });

    const res = await tool.availability!.handler({ request, uiSettings, spaceId: 'default' });
    expect(res.status).toBe('unavailable');
  });

  it('tracks success telemetry when query KI is created', async () => {
    (assertSignificantEventsAccess as jest.Mock).mockResolvedValue(undefined);

    const queryClient = {
      upsertQuery: jest.fn().mockResolvedValue(undefined),
    };

    const getScopedClients = createScopedClients(queryClient);

    const tool = createQueryKnowledgeIndicatorTool({
      getScopedClients,
      server,
      logger,
      telemetry,
    });

    const context = createMockToolContext();
    context.request = httpServerMock.createKibanaRequest({ spaceId: 'space-a' });
    await invokeHandler(tool as never, queryParams, context);

    const [[reported]] = jest.mocked(telemetry.trackAgentBuilderKnowledgeIndicatorCreated).mock
      .calls;
    expect(reported).toEqual(
      expect.objectContaining({
        ki_kind: 'query',
        tool_id: 'ki_query_create',
        success: true,
        source_id: 'logs.test',
        space_id: 'space-a',
        knowledge_indicator_id: expect.any(String),
      })
    );
    expect(queryClient.upsertQuery).toHaveBeenCalledWith(
      'logs.test',
      expect.objectContaining({ id: reported.knowledge_indicator_id })
    );
  });

  it.each([
    [
      'acknowledges a write',
      { upsertQuery: jest.fn().mockResolvedValue(undefined) },
      { acknowledged: true },
    ],
    [
      'keeps the write error',
      { upsertQuery: jest.fn().mockRejectedValue(new Error('upsert failed')) },
      { message: 'Failed to create query knowledge indicator: upsert failed' },
    ],
  ])('%s when telemetry throws', async (_name, kiClient, expected) => {
    jest.mocked(assertSignificantEventsAccess).mockResolvedValue(undefined);
    jest.mocked(telemetry.trackAgentBuilderKnowledgeIndicatorCreated).mockImplementationOnce(() => {
      throw new Error('telemetry down');
    });
    const tool = createQueryKnowledgeIndicatorTool({
      getScopedClients: createScopedClients(kiClient),
      server,
      logger,
      telemetry,
    });

    const result = await invokeHandler(tool as never, queryParams, createMockToolContext());

    if (!('results' in result)) {
      throw new Error('expected a tool result');
    }

    expect(result.results[0].data).toEqual(expect.objectContaining(expected));
  });

  it('tracks failure telemetry when query KI creation fails', async () => {
    (assertSignificantEventsAccess as jest.Mock).mockResolvedValue(undefined);

    const queryClient = {
      upsertQuery: jest.fn().mockRejectedValue(new Error('upsert failed')),
    };

    const getScopedClients = createScopedClients(queryClient);

    const tool = createQueryKnowledgeIndicatorTool({
      getScopedClients,
      server,
      logger,
      telemetry,
    });

    const context = createMockToolContext();
    context.request = httpServerMock.createKibanaRequest({ spaceId: 'space-a' });
    await invokeHandler(tool as never, queryParams, context);

    const [[reported]] = jest.mocked(telemetry.trackAgentBuilderKnowledgeIndicatorCreated).mock
      .calls;
    expect(reported).toEqual(
      expect.objectContaining({
        ki_kind: 'query',
        tool_id: 'ki_query_create',
        success: false,
        source_id: 'logs.test',
        space_id: 'space-a',
        error_message: 'upsert failed',
      })
    );
    expect(reported).not.toHaveProperty('knowledge_indicator_id');
  });

  it('omits a caller-supplied id from failure telemetry', async () => {
    jest.mocked(assertSignificantEventsAccess).mockResolvedValue(undefined);
    const tool = createQueryKnowledgeIndicatorTool({
      getScopedClients: createScopedClients({
        upsertQuery: jest.fn().mockRejectedValue(new Error('upsert failed')),
      }),
      server,
      logger,
      telemetry,
    });

    await invokeHandler(tool as never, { ...queryParams, id: 'query-1' }, createMockToolContext());

    const [[reported]] = jest.mocked(telemetry.trackAgentBuilderKnowledgeIndicatorCreated).mock
      .calls;
    expect(reported).toEqual(expect.objectContaining({ success: false }));
    expect(reported).not.toHaveProperty('knowledge_indicator_id');
  });

  it('does not let a Nightshift reader create a query KI', async () => {
    (assertSignificantEventsAccess as jest.Mock).mockResolvedValue(undefined);

    const queryClient = { upsertQuery: jest.fn() };
    const tool = createQueryKnowledgeIndicatorTool({
      getScopedClients: createScopedClients(queryClient),
      server: createSignificantEventsServer({ featurePrivilege: 'read' }),
      logger,
      telemetry,
    });

    await invokeHandler(tool as never, queryParams, createMockToolContext());

    expect(queryClient.upsertQuery).not.toHaveBeenCalled();
    expect(telemetry.trackAgentBuilderKnowledgeIndicatorCreated).toHaveBeenCalledWith(
      expect.objectContaining({ ki_kind: 'query', success: false }),
      expect.anything()
    );
  });
});
