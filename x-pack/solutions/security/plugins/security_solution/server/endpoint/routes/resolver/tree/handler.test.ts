/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import { elasticsearchServiceMock, httpServerMock } from '@kbn/core/server/mocks';
import { handleTree } from './handler';
import { Fetcher } from './utils/fetch';

jest.mock('./utils/fetch');
jest.mock('../../../services/feature_usage', () => ({
  featureUsageService: { notifyUsage: jest.fn() },
}));
jest.mock('../utils/cross_project_telemetry', () => ({
  reportAnalyzerCrossProjectRender: jest.fn(),
}));

const ALERTS_INDEX = '.alerts-security.alerts-default';
const EVENTS_PATTERN = 'logs-endpoint.events.process-*';

describe('handleTree', () => {
  const treeMock = jest.fn().mockResolvedValue([]);
  const findMock = jest.fn();
  const getRacClientWithRequest = jest.fn().mockResolvedValue({ find: findMock });

  const run = async (indexPatterns: string[], unreadable: string[], cpsRead = false) => {
    const client = elasticsearchServiceMock.createScopedClusterClient();
    client.asCurrentUser.security.hasPrivileges.mockImplementation((async (params: {
      index: Array<{ names: string[] }>;
    }) => ({
      has_all_requested: false,
      index: Object.fromEntries(
        params.index[0].names.map((name) => [name, { read: !unreadable.includes(name) }])
      ),
    })) as never);

    const handler = handleTree(
      (async () => ({ getRacClientWithRequest })) as never,
      (async () => ({ license$: of({ hasAtLeast: () => true }) })) as never,
      (async () => ({ client, cpsRead })) as never
    );
    const response = { ok: jest.fn() };
    const context = {
      core: Promise.resolve({
        uiSettings: { client: { get: jest.fn().mockResolvedValue(false) } },
      }),
      securitySolution: Promise.resolve({ getAnalytics: jest.fn() }),
    };
    const request = httpServerMock.createKibanaRequest({
      body: {
        descendantLevels: 5,
        descendants: 20,
        ancestors: 5,
        schema: { id: 'process.entity_id', parent: 'process.parent.entity_id' },
        nodes: ['a'],
        indexPatterns,
      },
    });
    await handler(context as never, request, response as never);
    return { client, response };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(Fetcher).mockImplementation((() => ({ tree: treeMock })) as never);
  });

  it('does not query an alerts index the user cannot read, so the analyzer still loads without alert data', async () => {
    const { response } = await run([EVENTS_PATTERN, ALERTS_INDEX], [ALERTS_INDEX]);

    expect(treeMock).toHaveBeenCalledWith(
      expect.objectContaining({ indexPatterns: [EVENTS_PATTERN] })
    );
    expect(response.ok).toHaveBeenCalled();
  });

  it('keeps every index when the user can read them all', async () => {
    await run([EVENTS_PATTERN, ALERTS_INDEX], []);

    expect(treeMock).toHaveBeenCalledWith(
      expect.objectContaining({ indexPatterns: [EVENTS_PATTERN, ALERTS_INDEX] })
    );
  });

  it('does not check privileges for wildcard-only patterns, which Elasticsearch already filters', async () => {
    const { client } = await run([EVENTS_PATTERN], []);

    expect(client.asCurrentUser.security.hasPrivileges).not.toHaveBeenCalled();
    expect(treeMock).toHaveBeenCalledWith(
      expect.objectContaining({ indexPatterns: [EVENTS_PATTERN] })
    );
  });

  it('keeps index exclusions in the search list and does not check them as concrete names', async () => {
    const { client } = await run([EVENTS_PATTERN, '-logs-endpoint.events.process-noisy'], []);

    expect(client.asCurrentUser.security.hasPrivileges).not.toHaveBeenCalled();
    expect(treeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        indexPatterns: [EVENTS_PATTERN, '-logs-endpoint.events.process-noisy'],
      })
    );
  });

  it('returns an empty tree without searching when no readable index remains, since an empty list would search every index', async () => {
    const { response } = await run([ALERTS_INDEX], [ALERTS_INDEX]);

    expect(treeMock).not.toHaveBeenCalled();
    expect(response.ok).toHaveBeenCalledWith({ body: [] });
  });

  it('does not filter indices under CPS, because hasPrivileges only sees the origin project and would drop indices readable on linked projects', async () => {
    const { client } = await run([EVENTS_PATTERN, ALERTS_INDEX], [ALERTS_INDEX], true);

    expect(client.asCurrentUser.security.hasPrivileges).not.toHaveBeenCalled();
    expect(treeMock).toHaveBeenCalledWith(
      expect.objectContaining({ indexPatterns: [EVENTS_PATTERN, ALERTS_INDEX] })
    );
  });
});
