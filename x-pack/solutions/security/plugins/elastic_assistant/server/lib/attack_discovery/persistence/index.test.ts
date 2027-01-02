/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { ruleRegistryMocks } from '@kbn/rule-registry-plugin/server/mocks';

import { AttackDiscoveryDataClient } from '.';
import { createAttackDiscoveryAlerts } from './create_attack_discovery_alerts';
import { mockAuthenticatedUser } from '../../../__mocks__/mock_authenticated_user';
import { mockCreateAttackDiscoveryAlertsParams } from '../../../__mocks__/mock_create_attack_discovery_alerts_params';

jest.mock('./create_attack_discovery_alerts', () => ({
  createAttackDiscoveryAlerts: jest.fn(),
}));

const mockCreateAttackDiscoveryAlerts = createAttackDiscoveryAlerts as jest.Mock;

describe('AttackDiscoveryDataClient', () => {
  const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
  const adhocAttackDiscoveryDataClient = ruleRegistryMocks.createRuleDataClient('mock-index');
  const logger = loggerMock.create();

  const createDataClient = ({
    publicBaseUrl,
    serverBasePath,
  }: {
    publicBaseUrl?: string;
    serverBasePath?: string;
  }) =>
    new AttackDiscoveryDataClient({
      adhocAttackDiscoveryDataClient,
      currentUser: mockAuthenticatedUser,
      elasticsearchClientPromise: Promise.resolve(esClient),
      indexPatternsResourceName: '',
      kibanaVersion: '9.7.0',
      logger,
      publicBaseUrl,
      serverBasePath,
      spaceId: 'default',
    });

  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateAttackDiscoveryAlerts.mockResolvedValue([]);
  });

  describe('createAttackDiscoveryAlerts', () => {
    it('forwards `publicBaseUrl` and `serverBasePath`, so the stored attack URL keeps the base path', async () => {
      await createDataClient({
        publicBaseUrl: 'https://example.com/kbn',
        serverBasePath: '/kbn',
      }).createAttackDiscoveryAlerts({
        authenticatedUser: mockAuthenticatedUser,
        createAttackDiscoveryAlertsParams: mockCreateAttackDiscoveryAlertsParams,
      });

      expect(mockCreateAttackDiscoveryAlerts).toHaveBeenCalledWith(
        expect.objectContaining({
          publicBaseUrl: 'https://example.com/kbn',
          serverBasePath: '/kbn',
        })
      );
    });

    it('forwards `serverBasePath` when `publicBaseUrl` is not set', async () => {
      await createDataClient({ serverBasePath: '/kbn' }).createAttackDiscoveryAlerts({
        authenticatedUser: mockAuthenticatedUser,
        createAttackDiscoveryAlertsParams: mockCreateAttackDiscoveryAlertsParams,
      });

      expect(mockCreateAttackDiscoveryAlerts).toHaveBeenCalledWith(
        expect.objectContaining({ publicBaseUrl: undefined, serverBasePath: '/kbn' })
      );
    });
  });
});
