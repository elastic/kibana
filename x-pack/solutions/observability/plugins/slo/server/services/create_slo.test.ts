/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { SecurityHasPrivilegesResponse } from '@elastic/elasticsearch/lib/api/types';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import type { ScopedClusterClientMock } from '@kbn/core/server/mocks';
import {
  elasticsearchServiceMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { SUMMARY_TEMP_INDEX_NAME } from '../../common/constants';
import { ALL_PROJECT_ROUTING, LOCAL_PROJECT_ROUTING } from '../../common/project_routings';
import type { SLODefinition } from '../domain/models';
import { SLOOperationTimeout } from '../errors';
import { REQUEST_DEADLINE_MS } from '../utils/with_deadline';
import type { SloTelemetryReporter } from '../lib/telemetry';
import { hashSloId } from '../lib/telemetry/build_slo_ebt_data';
import {
  createSloTelemetryReporterMock,
  getReportedEvents,
} from '../lib/telemetry/slo_telemetry_service.mock';
import { CreateSLO } from './create_slo';
import { fiveMinute, oneMinute } from './fixtures/duration';
import {
  createAPMTransactionErrorRateIndicator,
  createESQLCustomIndicator,
  createSLOParams,
} from './fixtures/slo';
import {
  createSLORepositoryMock,
  createSummaryTransformManagerMock,
  createTransformManagerMock,
} from './mocks';
import type { SLODefinitionRepository } from './slo_definition_repository';
import type { ITransformManager } from './transform_manager';
import { createEsqlExecutionRepositoryMock } from './esql_rollup/esql_execution_repository.mock';

describe('CreateSLO', () => {
  let mockExecutionRepository: ReturnType<typeof createEsqlExecutionRepositoryMock>;
  let mockScopedClusterClient: ScopedClusterClientMock;
  let mockSavedObjectsClient: jest.Mocked<SavedObjectsClientContract>;
  let mockLogger: jest.Mocked<MockedLogger>;
  let mockRepository: jest.Mocked<SLODefinitionRepository>;
  let mockTransformManager: jest.Mocked<ITransformManager>;
  let mockSummaryTransformManager: jest.Mocked<ITransformManager>;
  let mockTelemetry: jest.Mocked<SloTelemetryReporter>;
  let createSLO: CreateSLO;

  jest.useFakeTimers().setSystemTime(new Date('2024-01-01'));

  beforeEach(() => {
    mockScopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
    mockSavedObjectsClient = savedObjectsClientMock.create();
    mockLogger = loggingSystemMock.createLogger();
    mockRepository = createSLORepositoryMock();
    mockTransformManager = createTransformManagerMock();
    mockTelemetry = createSloTelemetryReporterMock();
    mockSummaryTransformManager = createSummaryTransformManagerMock();
    mockExecutionRepository = createEsqlExecutionRepositoryMock();
    createSLO = new CreateSLO(
      mockScopedClusterClient,
      mockRepository,
      mockSavedObjectsClient,
      mockTransformManager,
      mockSummaryTransformManager,
      mockLogger,
      'some-space',
      httpServiceMock.createStartContract().basePath,
      'some-user-id',
      mockTelemetry,
      mockExecutionRepository
    );
  });

  describe('happy path', () => {
    beforeEach(() => {
      mockScopedClusterClient.asCurrentUser.security.hasPrivileges.mockResolvedValue({
        has_all_requested: true,
      } as SecurityHasPrivilegesResponse);
      mockSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [],
        per_page: 20,
        page: 0,
        total: 0,
      });
    });

    it('reports the slo_created telemetry event', async () => {
      const sloParams = createSLOParams({
        id: 'unique-id',
        indicator: createAPMTransactionErrorRateIndicator(),
      });

      await createSLO.execute(sloParams);

      expect(mockTelemetry.report).toHaveBeenCalledTimes(1);
      expect(getReportedEvents(mockTelemetry)).toEqual([
        [
          'slo_created',
          expect.objectContaining({
            slo_id: hashSloId('unique-id'),
            indicator_type: 'sli.apm.transactionErrorRate',
            budgeting_method: sloParams.budgetingMethod,
          }),
        ],
      ]);
    });

    it('does not report telemetry when inspecting', async () => {
      await createSLO.inspect(
        createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() })
      );

      expect(mockTelemetry.report).not.toHaveBeenCalled();
    });

    it('calls the expected services', async () => {
      const sloParams = createSLOParams({
        id: 'unique-id',
        indicator: createAPMTransactionErrorRateIndicator(),
      });

      mockTransformManager.install.mockResolvedValue('slo-id-revision');
      mockSummaryTransformManager.install.mockResolvedValue('slo-summary-id-revision');

      const response = await createSLO.execute(sloParams);

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ...sloParams,
          id: 'unique-id',
          settings: {
            syncDelay: oneMinute(),
            frequency: oneMinute(),
            preventInitialBackfill: false,
          },
          revision: 1,
          tags: [],
          enabled: true,
          version: 2,
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
        })
      );

      expect(mockTransformManager.install).toHaveBeenCalled();
      expect(
        mockScopedClusterClient.asSecondaryAuthUser.ingest.putPipeline.mock.calls[0]
      ).toMatchSnapshot();
      expect(mockSummaryTransformManager.install).toHaveBeenCalled();
      expect(mockScopedClusterClient.asCurrentUser.index.mock.calls[0]).toMatchSnapshot();

      expect(response).toEqual(expect.objectContaining({ id: 'unique-id' }));
    });

    it('creates an ES|QL SLO without a rollup transform', async () => {
      const sloParams = createSLOParams({ id: 'esql-slo', indicator: createESQLCustomIndicator() });
      mockScopedClusterClient.asCurrentUser.esql.query.mockResolvedValueOnce({
        columns: [
          { name: 'slo.numerator', type: 'long' },
          { name: 'slo.denominator', type: 'long' },
          { name: '@timestamp', type: 'date' },
        ],
        values: [],
      });

      await createSLO.execute(sloParams);

      expect(mockScopedClusterClient.asCurrentUser.security.hasPrivileges).toHaveBeenCalledWith(
        { index: [{ names: ['my-index*'], privileges: ['read', 'view_index_metadata'] }] },
        expect.anything()
      );
      expect(mockScopedClusterClient.asCurrentUser.esql.query).toHaveBeenCalledWith(
        expect.objectContaining({ query: expect.stringContaining('| LIMIT 0') }),
        expect.anything()
      );
      expect(mockTransformManager.install).not.toHaveBeenCalled();
      expect(mockTransformManager.start).not.toHaveBeenCalled();
      expect(mockSummaryTransformManager.install).toHaveBeenCalled();
      expect(mockSummaryTransformManager.start).toHaveBeenCalled();
      expect(mockScopedClusterClient.asSecondaryAuthUser.ingest.putPipeline).toHaveBeenCalledTimes(
        2
      );
      expect(mockRepository.create).toHaveBeenCalled();
      expect(mockExecutionRepository.grantApiKey).toHaveBeenCalledWith('esql-slo');
      expect(mockExecutionRepository.create).toHaveBeenCalledWith(
        { sloId: 'esql-slo', revision: 1, spaceId: 'some-space' },
        { id: 'new-key-id', apiKey: 'new-key' }
      );
      expect(mockExecutionRepository.invalidateApiKey).not.toHaveBeenCalled();
    });

    it('does not grant a key nor create an execution document for other indicators', async () => {
      await createSLO.execute(
        createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() })
      );

      expect(mockExecutionRepository.grantApiKey).not.toHaveBeenCalled();
      expect(mockExecutionRepository.create).not.toHaveBeenCalled();
    });

    it('invalidates the granted API key when the creation fails', async () => {
      const sloParams = createSLOParams({ id: 'esql-slo', indicator: createESQLCustomIndicator() });
      mockScopedClusterClient.asCurrentUser.esql.query.mockResolvedValueOnce({
        columns: [
          { name: 'slo.numerator', type: 'long' },
          { name: 'slo.denominator', type: 'long' },
          { name: '@timestamp', type: 'date' },
        ],
        values: [],
      });
      mockSummaryTransformManager.install.mockRejectedValueOnce(new Error('boom'));

      await expect(createSLO.execute(sloParams)).rejects.toThrow('boom');

      expect(mockExecutionRepository.invalidateApiKey).toHaveBeenCalledWith('new-key-id');
      expect(mockExecutionRepository.invalidateAndDelete).toHaveBeenCalledWith('esql-slo', 1);
    });

    it('rejects an invalid ES|QL indicator before creating anything', async () => {
      const sloParams = createSLOParams({ indicator: createESQLCustomIndicator() });
      mockScopedClusterClient.asCurrentUser.esql.query.mockRejectedValueOnce(
        new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({
            statusCode: 400,
            body: { error: { type: 'verification_exception', reason: 'Unknown column [latency]' } },
          })
        )
      );

      await expect(createSLO.execute(sloParams)).rejects.toThrow(
        'Invalid ES|QL indicator: Unknown column [latency]'
      );
      expect(mockRepository.create).not.toHaveBeenCalled();
      expect(mockSummaryTransformManager.install).not.toHaveBeenCalled();
    });

    it('does not inspect a rollup transform for an ES|QL SLO', async () => {
      const result = await createSLO.inspect(
        createSLOParams({ indicator: createESQLCustomIndicator() })
      );

      expect(mockTransformManager.inspect).not.toHaveBeenCalled();
      expect(result.rollUpTransform).toBeUndefined();
      expect(result.rollUpTransformCompositeQuery).toBe('');
    });

    it('passes the deadline signal to every Elasticsearch operation', async () => {
      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });
      const deadlineSignal = { signal: expect.objectContaining({ aborted: false }) };

      await createSLO.execute(sloParams);

      expect(mockScopedClusterClient.asCurrentUser.security.hasPrivileges).toHaveBeenCalledWith(
        expect.any(Object),
        deadlineSignal
      );
      expect(mockScopedClusterClient.asSecondaryAuthUser.ingest.putPipeline).toHaveBeenCalledWith(
        expect.any(Object),
        deadlineSignal
      );
      expect(mockScopedClusterClient.asCurrentUser.index).toHaveBeenCalledWith(
        expect.any(Object),
        deadlineSignal
      );
      expect(mockTransformManager.install).toHaveBeenCalledWith(expect.any(Object), deadlineSignal);
      expect(mockSummaryTransformManager.install).toHaveBeenCalledWith(
        expect.any(Object),
        deadlineSignal
      );
      expect(mockTransformManager.start).toHaveBeenCalledWith(expect.any(String), deadlineSignal);
      expect(mockSummaryTransformManager.start).toHaveBeenCalledWith(
        expect.any(String),
        deadlineSignal
      );
    });

    it('overrides the default values when provided', async () => {
      const sloParams = createSLOParams({
        indicator: createAPMTransactionErrorRateIndicator(),
        tags: ['one', 'two'],
        settings: {
          syncDelay: fiveMinute(),
        },
      });
      mockTransformManager.install.mockResolvedValue('slo-transform-id');

      await createSLO.execute(sloParams);

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ...sloParams,
          id: expect.any(String),
          settings: {
            syncDelay: fiveMinute(),
            frequency: oneMinute(),
            preventInitialBackfill: false,
          },
          revision: 1,
          tags: ['one', 'two'],
          enabled: true,
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
        })
      );
    });

    it('overrides the settings when provided', async () => {
      const sloParams = createSLOParams({
        indicator: createAPMTransactionErrorRateIndicator(),
        tags: ['one', 'two'],
        settings: {
          syncDelay: fiveMinute(),
          frequency: fiveMinute(),
          preventInitialBackfill: true,
        },
      });
      mockTransformManager.install.mockResolvedValue('slo-transform-id');

      await createSLO.execute(sloParams);

      expect(mockRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ...sloParams,
          id: expect.any(String),
          settings: {
            syncDelay: fiveMinute(),
            frequency: fiveMinute(),
            preventInitialBackfill: true,
          },
          revision: 1,
          tags: ['one', 'two'],
          enabled: true,
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
        })
      );
    });

    it.each([
      ['ALL routing', ALL_PROJECT_ROUTING],
      ['LOCAL routing', LOCAL_PROJECT_ROUTING],
      ['custom subset', '_id:p1 AND _id:p2'],
    ])('preserves projectRoutings (%s) when provided', async (_label, projectRoutings) => {
      const sloParams = createSLOParams({
        indicator: createAPMTransactionErrorRateIndicator(),
        settings: { projectRoutings },
      });
      mockTransformManager.install.mockResolvedValue('slo-transform-id');

      await createSLO.execute(sloParams);

      const createdSlo = mockRepository.create.mock.calls[0][0];
      expect(createdSlo.settings.projectRoutings).toBe(projectRoutings);
    });

    it('does not inject preventCrossProjectSearch or projectRoutings when omitted', async () => {
      const sloParams = createSLOParams({
        indicator: createAPMTransactionErrorRateIndicator(),
      });
      mockTransformManager.install.mockResolvedValue('slo-transform-id');

      await createSLO.execute(sloParams);

      const createdSlo = mockRepository.create.mock.calls[0][0];
      expect(createdSlo.settings.preventCrossProjectSearch).toBeUndefined();
      expect(createdSlo.settings.projectRoutings).toBeUndefined();
    });
  });

  describe('unhappy path', () => {
    afterEach(() => {
      expect(mockTelemetry.report).not.toHaveBeenCalled();
    });

    beforeEach(() => {
      mockScopedClusterClient.asCurrentUser.security.hasPrivileges.mockResolvedValue({
        has_all_requested: true,
      } as SecurityHasPrivilegesResponse);
      mockSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [],
        per_page: 20,
        page: 0,
        total: 0,
      });
    });

    it('throws a SecurityException error when the user does not have the required privileges', async () => {
      mockScopedClusterClient.asCurrentUser.security.hasPrivileges.mockResolvedValue({
        has_all_requested: false,
      } as SecurityHasPrivilegesResponse);

      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });

      await expect(createSLO.execute(sloParams)).rejects.toThrow(
        "Missing ['read', 'view_index_metadata'] privileges on the source index [metrics-apm*]"
      );
    });

    it('rollbacks completed operations when rollup transform install fails', async () => {
      mockTransformManager.install.mockRejectedValue(new Error('Rollup transform install error'));
      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });

      await expect(createSLO.execute(sloParams)).rejects.toThrow('Rollup transform install error');

      expect(mockRepository.deleteById).toHaveBeenCalled();
      expect(
        mockScopedClusterClient.asSecondaryAuthUser.ingest.deletePipeline
      ).toHaveBeenCalledTimes(2);

      expect(mockSummaryTransformManager.uninstall).toHaveBeenCalledTimes(1);
      expect(mockTransformManager.uninstall).toHaveBeenCalledTimes(1);
      expect(mockScopedClusterClient.asCurrentUser.delete).toHaveBeenCalledWith(
        expect.objectContaining({ index: SUMMARY_TEMP_INDEX_NAME }),
        expect.objectContaining({ ignore: [404] })
      );
    });

    it('rollbacks completed operations when summary transform install fails', async () => {
      mockSummaryTransformManager.install.mockRejectedValue(
        new Error('Summary transform install error')
      );
      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });

      await expect(createSLO.execute(sloParams)).rejects.toThrow('Summary transform install error');

      expect(mockRepository.deleteById).toHaveBeenCalled();
      expect(mockTransformManager.uninstall).toHaveBeenCalled();
      expect(
        mockScopedClusterClient.asSecondaryAuthUser.ingest.deletePipeline
      ).toHaveBeenCalledTimes(2);
      expect(mockSummaryTransformManager.uninstall).toHaveBeenCalled();
    });

    it('rollbacks completed operations when create temporary document fails', async () => {
      mockScopedClusterClient.asCurrentUser.index.mockRejectedValue(
        new Error('temporary document index failed')
      );
      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });

      await expect(createSLO.execute(sloParams)).rejects.toThrow('temporary document index failed');

      expect(mockRepository.deleteById).toHaveBeenCalled();
      expect(mockTransformManager.uninstall).toHaveBeenCalled();
      expect(
        mockScopedClusterClient.asSecondaryAuthUser.ingest.deletePipeline
      ).toHaveBeenCalledTimes(2);
      expect(mockSummaryTransformManager.uninstall).toHaveBeenCalled();
    });

    it('waits for in-flight install operations to settle before rolling back', async () => {
      const pendingCreate = Promise.withResolvers<SLODefinition>();
      mockRepository.create.mockReturnValueOnce(pendingCreate.promise);
      mockTransformManager.install.mockRejectedValueOnce(
        new Error('Rollup transform install error')
      );
      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });

      const assertion = expect(createSLO.execute(sloParams)).rejects.toThrow(
        'Rollup transform install error'
      );
      await jest.advanceTimersByTimeAsync(0);

      expect(mockScopedClusterClient.asCurrentUser.delete).not.toHaveBeenCalled();
      expect(mockRepository.deleteById).not.toHaveBeenCalled();

      pendingCreate.resolve(mockRepository.create.mock.calls[0][0]);
      await assertion;

      expect(mockScopedClusterClient.asCurrentUser.delete).toHaveBeenCalledTimes(1);
      expect(mockRepository.deleteById).toHaveBeenCalled();
    });

    it('waits for in-flight start operations to settle before rolling back', async () => {
      const pendingSummaryStart = Promise.withResolvers<void>();
      mockTransformManager.start.mockRejectedValueOnce(new Error('Rollup transform start error'));
      mockSummaryTransformManager.start.mockReturnValueOnce(pendingSummaryStart.promise);
      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });

      const assertion = expect(createSLO.execute(sloParams)).rejects.toThrow(
        'Rollup transform start error'
      );
      await jest.advanceTimersByTimeAsync(0);

      expect(mockSummaryTransformManager.start).toHaveBeenCalledTimes(1);
      expect(mockScopedClusterClient.asCurrentUser.delete).not.toHaveBeenCalled();
      expect(mockRepository.deleteById).not.toHaveBeenCalled();

      pendingSummaryStart.resolve();
      await assertion;

      expect(mockScopedClusterClient.asCurrentUser.delete).toHaveBeenCalledTimes(1);
      expect(mockRepository.deleteById).toHaveBeenCalled();
    });

    it('throws SLOOperationTimeout and rolls back when the deadline is exceeded', async () => {
      mockTransformManager.install.mockImplementationOnce(
        (_slo, { signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () =>
              reject(new errors.RequestAbortedError('Request aborted'))
            );
          })
      );
      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });

      const assertion = expect(createSLO.execute(sloParams)).rejects.toBeInstanceOf(
        SLOOperationTimeout
      );
      await jest.advanceTimersByTimeAsync(REQUEST_DEADLINE_MS);
      await assertion;

      expect(mockTransformManager.start).not.toHaveBeenCalled();
      expect(mockTransformManager.uninstall).toHaveBeenCalledTimes(1);
      expect(mockSummaryTransformManager.uninstall).toHaveBeenCalledTimes(1);
      expect(
        mockScopedClusterClient.asSecondaryAuthUser.ingest.deletePipeline
      ).toHaveBeenCalledTimes(2);
      expect(mockScopedClusterClient.asCurrentUser.delete).toHaveBeenCalledTimes(1);
      expect(mockRepository.deleteById).toHaveBeenCalledTimes(1);
    });

    it('rolls back resources in parallel and deletes the definition last', async () => {
      const pendingUninstall = Promise.withResolvers<void>();
      mockTransformManager.install.mockRejectedValueOnce(
        new Error('Rollup transform install error')
      );
      mockTransformManager.uninstall.mockReturnValueOnce(pendingUninstall.promise);
      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });

      const assertion = expect(createSLO.execute(sloParams)).rejects.toThrow(
        'Rollup transform install error'
      );
      await jest.advanceTimersByTimeAsync(0);

      expect(mockTransformManager.uninstall).toHaveBeenCalledWith(expect.any(String), {
        signal: expect.objectContaining({ aborted: false }),
      });
      expect(mockSummaryTransformManager.uninstall).toHaveBeenCalledTimes(1);
      expect(
        mockScopedClusterClient.asSecondaryAuthUser.ingest.deletePipeline
      ).toHaveBeenCalledTimes(2);
      expect(mockScopedClusterClient.asCurrentUser.delete).toHaveBeenCalledTimes(1);
      expect(mockRepository.deleteById).not.toHaveBeenCalled();

      pendingUninstall.resolve();
      await assertion;

      expect(mockRepository.deleteById).toHaveBeenCalledTimes(1);
    });

    it('keeps rolling back when a rollback operation fails', async () => {
      mockTransformManager.install.mockRejectedValueOnce(
        new Error('Rollup transform install error')
      );
      mockSummaryTransformManager.uninstall.mockRejectedValueOnce(new Error('uninstall failed'));
      const sloParams = createSLOParams({ indicator: createAPMTransactionErrorRateIndicator() });

      await expect(createSLO.execute(sloParams)).rejects.toThrow('Rollup transform install error');

      expect(mockRepository.deleteById).toHaveBeenCalledTimes(1);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Rollback operation failed.',
        expect.objectContaining({
          labels: expect.objectContaining({ error_type: 'rollback_failed' }),
        })
      );
    });
  });
});
