/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { rulesClientMock } from '@kbn/alerting-plugin/server/rules_client.mock';
import type { RulesClientApi } from '@kbn/alerting-plugin/server/types';
import type { MockedLogger } from '@kbn/logging-mocks';
import type { ScopedClusterClientMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { SloTelemetryReporter } from '../lib/telemetry';
import { hashSloId } from '../lib/telemetry/build_slo_ebt_data';
import {
  createSloTelemetryReporterMock,
  getReportedEvents,
} from '../lib/telemetry/slo_telemetry_service.mock';
import { SLONotFound } from '../errors';
import { DeleteSLO } from './delete_slo';
import { EsqlRollupStateRepository } from './esql_rollup/esql_rollup_state_repository';
import {
  createAPMTransactionErrorRateIndicator,
  createESQLCustomIndicator,
  createSLO,
} from './fixtures/slo';
import {
  createSLORepositoryMock,
  createSummaryTransformManagerMock,
  createTransformManagerMock,
} from './mocks';
import type { SLODefinitionRepository } from './slo_definition_repository';
import type { ITransformManager } from './transform_manager';
import { createEsqlRollupApiKeyServiceMock } from './esql_rollup/esql_rollup_api_key.mock';

describe('DeleteSLO', () => {
  let mockApiKeyService: ReturnType<typeof createEsqlRollupApiKeyServiceMock>;
  let mockRepository: jest.Mocked<SLODefinitionRepository>;
  let mockTransformManager: jest.Mocked<ITransformManager>;
  let mockSummaryTransformManager: jest.Mocked<ITransformManager>;
  let mockScopedClusterClient: ScopedClusterClientMock;
  let mockRulesClient: jest.Mocked<RulesClientApi>;
  let mockLogger: MockedLogger;
  let mockTelemetry: jest.Mocked<SloTelemetryReporter>;
  let mockSoClient: jest.Mocked<SavedObjectsClientContract>;
  let deleteSLO: DeleteSLO;

  beforeEach(() => {
    mockRepository = createSLORepositoryMock();
    mockTransformManager = createTransformManagerMock();
    mockSummaryTransformManager = createSummaryTransformManagerMock();
    mockScopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    mockRulesClient = rulesClientMock.create();
    mockLogger = loggingSystemMock.createLogger();
    mockTelemetry = createSloTelemetryReporterMock();
    mockSoClient = savedObjectsClientMock.create();
    mockApiKeyService = createEsqlRollupApiKeyServiceMock();
    deleteSLO = new DeleteSLO(
      mockRepository,
      mockTransformManager,
      mockSummaryTransformManager,
      mockScopedClusterClient,
      mockRulesClient,
      mockLogger,
      mockTelemetry,
      new EsqlRollupStateRepository(mockSoClient),
      mockApiKeyService
    );
  });

  describe('happy path', () => {
    it('removes all resources associated to the slo', async () => {
      const slo = createSLO({
        id: 'irrelevant',
        indicator: createAPMTransactionErrorRateIndicator(),
      });
      mockRepository.findById.mockResolvedValueOnce(slo);

      await deleteSLO.execute(slo.id);

      expect(mockRepository.findById).toMatchSnapshot();
      expect(mockSummaryTransformManager.uninstall).toMatchSnapshot();
      expect(mockTransformManager.uninstall).toMatchSnapshot();
      expect(mockScopedClusterClient.asSecondaryAuthUser.ingest.deletePipeline).toMatchSnapshot();
      expect(mockScopedClusterClient.asCurrentUser.deleteByQuery).toMatchSnapshot();
      expect(mockRulesClient.bulkDeleteRules).toMatchSnapshot();
      expect(mockRepository.deleteById).toMatchSnapshot();
    });

    it('does not delete an ES|QL rollup state for other indicator types', async () => {
      const slo = createSLO({ id: 'irrelevant' });
      mockRepository.findById.mockResolvedValueOnce(slo);

      await deleteSLO.execute(slo.id);

      expect(mockSoClient.delete).not.toHaveBeenCalled();
      expect(mockApiKeyService.invalidateAndDelete).not.toHaveBeenCalled();
    });

    it('deletes the ES|QL rollup state of the current revision', async () => {
      const slo = createSLO({
        id: 'esql-slo',
        revision: 3,
        indicator: createESQLCustomIndicator(),
      });
      mockRepository.findById.mockResolvedValueOnce(slo);

      await deleteSLO.execute(slo.id);

      expect(mockSoClient.delete).toHaveBeenCalledWith('slo-esql-rollup-state', 'esql-slo-3');
      expect(mockApiKeyService.invalidateAndDelete).toHaveBeenCalledWith('esql-slo');
      expect(mockRepository.deleteById).toHaveBeenCalledWith('esql-slo', { ignoreNotFound: true });
    });

    it('reports the slo_deleted telemetry event', async () => {
      const slo = createSLO({ id: 'irrelevant' });
      mockRepository.findById.mockResolvedValueOnce(slo);

      await deleteSLO.execute(slo.id);

      expect(mockTelemetry.report).toHaveBeenCalledTimes(1);
      expect(getReportedEvents(mockTelemetry)).toEqual([
        ['slo_deleted', expect.objectContaining({ slo_id: hashSloId('irrelevant'), bulk: false })],
      ]);
    });

    it('reports a bulk deletion', async () => {
      const slo = createSLO({ id: 'irrelevant' });
      mockRepository.findById.mockResolvedValueOnce(slo);

      await deleteSLO.execute(slo.id, {
        skipDataDeletion: true,
        skipRuleDeletion: true,
        bulk: true,
      });

      expect(getReportedEvents(mockTelemetry)).toEqual([
        ['slo_deleted', expect.objectContaining({ slo_id: hashSloId('irrelevant'), bulk: true })],
      ]);
    });
  });

  describe('unhappy path', () => {
    it('reports the deletion when cleaning up the SLO data fails', async () => {
      const slo = createSLO({ id: 'irrelevant' });
      mockRepository.findById.mockResolvedValueOnce(slo);
      mockScopedClusterClient.asCurrentUser.deleteByQuery.mockRejectedValue(
        new Error('cleanup failure')
      );

      await expect(deleteSLO.execute(slo.id)).rejects.toThrow('cleanup failure');

      expect(getReportedEvents(mockTelemetry)).toEqual([
        ['slo_deleted', expect.objectContaining({ slo_id: hashSloId('irrelevant'), bulk: false })],
      ]);
    });

    it('does not report telemetry when the SLO is not found', async () => {
      mockRepository.findById.mockRejectedValueOnce(new SLONotFound('SLO [irrelevant] not found'));

      await expect(deleteSLO.execute('irrelevant')).rejects.toThrow(SLONotFound);

      expect(mockTelemetry.report).not.toHaveBeenCalled();
    });
  });

  describe('deleteAssociatedRules', () => {
    it('does not log a warning when bulkDeleteRules throws because no rules matched', async () => {
      const slo = createSLO({
        id: 'irrelevant',
        indicator: createAPMTransactionErrorRateIndicator(),
      });
      mockRepository.findById.mockResolvedValueOnce(slo);
      mockRulesClient.bulkDeleteRules.mockRejectedValueOnce(
        Boom.badRequest('No rules found for bulk delete')
      );

      await expect(deleteSLO.execute(slo.id)).resolves.not.toThrow();

      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('logs a warning when bulkDeleteRules throws for any other reason', async () => {
      const slo = createSLO({
        id: 'irrelevant',
        indicator: createAPMTransactionErrorRateIndicator(),
      });
      mockRepository.findById.mockResolvedValueOnce(slo);
      mockRulesClient.bulkDeleteRules.mockRejectedValueOnce(new Error('unexpected failure'));

      await expect(deleteSLO.execute(slo.id)).resolves.not.toThrow();

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Failed to delete associated rules for SLO.',
        expect.objectContaining({
          labels: expect.objectContaining({ slo_id: slo.id, error_type: 'cleanup_failed' }),
        })
      );
    });
  });
});
