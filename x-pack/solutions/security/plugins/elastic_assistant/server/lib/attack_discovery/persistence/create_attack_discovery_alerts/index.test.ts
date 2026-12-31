/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { ruleRegistryMocks } from '@kbn/rule-registry-plugin/server/mocks';

import { createAttackDiscoveryAlerts } from '.';
import { mockAuthenticatedUser } from '../../../../__mocks__/mock_authenticated_user';
import { mockCreateAttackDiscoveryAlertsParams } from '../../../../__mocks__/mock_create_attack_discovery_alerts_params';

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { ALERT_URL } from '@kbn/rule-data-utils';

const ADHOC_ALERTS_INDEX = 'mock-index' as const;
const ruleDataClientMock = ruleRegistryMocks.createRuleDataClient(ADHOC_ALERTS_INDEX);
const esClientMock = elasticsearchServiceMock.createClusterClient().asInternalUser;

describe('createAttackDiscoveryAlerts', () => {
  const mockLogger = loggerMock.create();
  const mockNow = new Date('2025-04-24T17:36:25.812Z');
  const spaceId = 'default';
  const bulkMock = jest.fn();

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: mockNow });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns an empty array if no alert documents are created', async () => {
    const mockParams = {
      ...mockCreateAttackDiscoveryAlertsParams,
      attackDiscoveries: [],
    };

    const result = await createAttackDiscoveryAlerts({
      adhocAttackDiscoveryDataClient: ruleDataClientMock,
      authenticatedUser: mockAuthenticatedUser,
      createAttackDiscoveryAlertsParams: mockParams,
      esClient: esClientMock,
      logger: mockLogger,
      spaceId,
    });

    expect(result).toEqual([]);
  });

  it('throws an error if bulk insertion fails', async () => {
    bulkMock.mockResolvedValue({
      body: {
        items: [
          {
            create: {
              _index: 'mock-index',
              status: 400,
              error: { reason: 'Test error', type: 'test_error' },
            },
          },
        ],
        errors: true,
        took: 1,
      },
    });
    (ruleDataClientMock.getWriter as jest.Mock).mockResolvedValue({ bulk: bulkMock });

    await expect(
      createAttackDiscoveryAlerts({
        adhocAttackDiscoveryDataClient: ruleDataClientMock,
        authenticatedUser: mockAuthenticatedUser,
        createAttackDiscoveryAlertsParams: mockCreateAttackDiscoveryAlertsParams,
        esClient: esClientMock,
        logger: mockLogger,
        spaceId,
      })
    ).rejects.toThrow('Failed to bulk insert Attack discovery alerts');
  });

  describe('kibana.alert.url', () => {
    const getStoredAlertUrl = async ({
      publicBaseUrl,
      serverBasePath,
    }: {
      publicBaseUrl?: string;
      serverBasePath?: string;
    }) => {
      bulkMock.mockResolvedValue({ body: { items: [], errors: false, took: 1 } });
      (ruleDataClientMock.getWriter as jest.Mock).mockResolvedValue({ bulk: bulkMock });
      (ruleDataClientMock.indexNameWithNamespace as jest.Mock).mockReturnValue(ADHOC_ALERTS_INDEX);

      await createAttackDiscoveryAlerts({
        adhocAttackDiscoveryDataClient: ruleDataClientMock,
        authenticatedUser: mockAuthenticatedUser,
        createAttackDiscoveryAlertsParams: mockCreateAttackDiscoveryAlertsParams,
        esClient: esClientMock,
        logger: mockLogger,
        publicBaseUrl,
        serverBasePath,
        spaceId,
      });

      expect(bulkMock).toHaveBeenCalledTimes(1);

      // the bulk body alternates `create` action lines and the alert documents
      const { body } = bulkMock.mock.calls[0][0] as { body: Array<Record<string, unknown>> };
      const alertUrls = body
        .filter((operation) => !('create' in operation))
        .map((alertDocument) => alertDocument[ALERT_URL]);

      expect(alertUrls.length).toBeGreaterThan(0);
      return alertUrls[0];
    };

    it('keeps the server base path when `publicBaseUrl` is not set', async () => {
      expect(await getStoredAlertUrl({ serverBasePath: '/kbn' })).toMatch(
        /^\/kbn\/app\/security\/attacks\/redirect\//
      );
    });

    it('is an absolute URL when `publicBaseUrl` is set', async () => {
      expect(
        await getStoredAlertUrl({
          publicBaseUrl: 'https://example.com/kbn',
          serverBasePath: '/kbn',
        })
      ).toMatch(/^https:\/\/example\.com\/kbn\/app\/security\/attacks\/redirect\//);
    });
  });

  it('logs an error if fetching created alerts fails', async () => {
    bulkMock.mockResolvedValue({
      body: {
        items: [
          {
            create: {
              result: 'created',
              _id: 'mock-id-1',
              _index: 'mock-index',
              status: 201,
            },
          },
        ],
        errors: false,
        took: 1,
      },
    });
    (ruleDataClientMock.getWriter as jest.Mock).mockResolvedValue({ bulk: bulkMock });

    const searchMock = jest.fn().mockRejectedValue(new Error('Search error'));
    (ruleDataClientMock.getReader as jest.Mock).mockReturnValue({ search: searchMock });

    await expect(
      createAttackDiscoveryAlerts({
        adhocAttackDiscoveryDataClient: ruleDataClientMock,
        authenticatedUser: mockAuthenticatedUser,
        createAttackDiscoveryAlertsParams: mockCreateAttackDiscoveryAlertsParams,
        esClient: esClientMock,
        logger: mockLogger,
        spaceId,
      })
    ).rejects.toThrow('Search error');

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining('Error getting created Attack discovery alerts')
    );
  });

  it('returns an empty array if bulk response is undefined', async () => {
    bulkMock.mockResolvedValue({ body: undefined });
    (ruleDataClientMock.getWriter as jest.Mock).mockResolvedValue({ bulk: bulkMock });

    const result = await createAttackDiscoveryAlerts({
      adhocAttackDiscoveryDataClient: ruleDataClientMock,
      authenticatedUser: mockAuthenticatedUser,
      createAttackDiscoveryAlertsParams: mockCreateAttackDiscoveryAlertsParams,
      esClient: esClientMock,
      logger: mockLogger,
      spaceId,
    });

    expect(result).toEqual([]);
  });
});
