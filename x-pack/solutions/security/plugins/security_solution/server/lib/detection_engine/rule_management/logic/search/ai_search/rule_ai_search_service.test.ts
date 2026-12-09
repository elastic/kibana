/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { alertsMock, rulesClientMock } from '@kbn/alerting-plugin/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import type { KibanaRequest } from '@kbn/core/server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { ProductFeaturesService } from '../../../../../product_features_service';
import { RuleAiSearchService } from './rule_ai_search_service';

const SPACE_ID = 'default';
const MARKER = {
  type: 'marker' as const,
  space_id: SPACE_ID,
  first_sync_complete: true,
  last_sync_at: '2026-12-08T10:00:00.000Z',
};

describe('RuleAiSearchService', () => {
  const setup = () => {
    const elasticsearch = elasticsearchServiceMock.createStart();
    const core = { ...coreMock.createStart(), elasticsearch };
    const esClient = elasticsearch.client.asInternalUser;
    const security = securityMock.createStart();
    const checkPrivileges = { globally: jest.fn().mockResolvedValue({ hasAllRequested: true }) };
    security.authz.checkPrivilegesWithRequest.mockReturnValue(checkPrivileges as never);
    jest.mocked(core.security.serviceAccounts.isEnabled).mockReturnValue(true);
    esClient.get.mockResolvedValue({ _index: '', _id: '', found: true, _source: MARKER });

    const licensing = licensingMock.createStart();
    licensing.getLicense.mockResolvedValue(
      licenseMock.createLicense({ license: { type: 'enterprise' } })
    );

    const managed = {
      getWorkflowStatus: jest.fn().mockResolvedValue({ installed: true, enabled: true }),
      execute: jest.fn().mockResolvedValue('execution-1'),
      disable: jest.fn(),
    };
    const workflowsExtensions = {
      initManagedWorkflowsClient: jest.fn().mockResolvedValue(managed),
    } as unknown as jest.Mocked<WorkflowsExtensionsServerPluginStart>;

    const service = new RuleAiSearchService({
      logger: loggingSystemMock.createLogger(),
      isFeatureFlagEnabled: true,
      productFeaturesService: { isEnabled: () => true } as unknown as ProductFeaturesService,
    });
    service.start({
      core,
      licensing,
      alerting: alertsMock.createStart(),
      security,
      workflowsExtensions,
      workflowsManagement: undefined,
    });
    return {
      service,
      esClient,
      checkPrivileges,
      managed,
      workflowsExtensions,
      request: httpServerMock.createKibanaRequest(),
    };
  };

  describe('model check', () => {
    const getStatus = (service: RuleAiSearchService, request: KibanaRequest) =>
      service.getStatus({ request, spaceId: SPACE_ID, rulesClient: rulesClientMock.create() });

    it('closes the gate when a model endpoint does not exist', async () => {
      const { service, esClient, request } = setup();
      esClient.inference.get.mockRejectedValue({ meta: { statusCode: 404 } });

      await expect(getStatus(service, request)).resolves.toMatchObject({
        gate: { open: false, reason: 'models_missing' },
      });
    });

    it('fails with index_failed when the endpoint check fails for another reason', async () => {
      const { service, esClient, request } = setup();
      esClient.inference.get.mockRejectedValue({ meta: { statusCode: 500 }, message: 'boom' });

      await expect(getStatus(service, request)).rejects.toMatchObject({ reason: 'index_failed' });
    });
  });

  it('creates the managed workflows client again after a failed start', async () => {
    const { service, workflowsExtensions, managed } = setup();
    workflowsExtensions.initManagedWorkflowsClient
      .mockRejectedValueOnce(new Error('not ready'))
      .mockResolvedValueOnce(managed as never);

    await expect(service.isEnabledInSpace(SPACE_ID)).rejects.toThrow('not ready');
    await expect(service.isEnabledInSpace(SPACE_ID)).resolves.toBe(true);
  });

  describe('without the manage_security privilege', () => {
    const setupWithoutPrivilege = () => {
      const context = setup();
      context.checkPrivileges.globally.mockResolvedValue({ hasAllRequested: false });
      return context;
    };

    it('rejects turning AI search on before any write', async () => {
      const { service, esClient, request } = setupWithoutPrivilege();

      await expect(service.enable({ request, spaceId: SPACE_ID })).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(esClient.index).not.toHaveBeenCalled();
    });

    it('rejects turning AI search off', async () => {
      const { service, managed, request } = setupWithoutPrivilege();

      await expect(service.disable({ request, spaceId: SPACE_ID })).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(managed.disable).not.toHaveBeenCalled();
    });
  });

  describe('rebuild', () => {
    it('marks the sync as not complete before the run starts', async () => {
      const { service, esClient, managed, request } = setup();

      await service.run({ request, spaceId: SPACE_ID, rebuild: true });

      expect(esClient.index).toHaveBeenCalledWith(
        expect.objectContaining({ document: { ...MARKER, first_sync_complete: false } })
      );
      expect(esClient.index.mock.invocationCallOrder[0]).toBeLessThan(
        managed.execute.mock.invocationCallOrder[0]
      );
    });

    it('restores the marker when the run does not start', async () => {
      const { service, esClient, managed, request } = setup();
      managed.execute.mockRejectedValue(new Error('queue full'));

      await expect(service.run({ request, spaceId: SPACE_ID, rebuild: true })).rejects.toThrow(
        'queue full'
      );
      expect(esClient.index).toHaveBeenLastCalledWith(
        expect.objectContaining({ document: MARKER })
      );
    });
  });
});
