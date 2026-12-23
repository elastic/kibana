/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { CreateExternalSourceData } from '@kbn/alerting-v2-schemas';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { EXTERNAL_SOURCE_SAVED_OBJECT_TYPE } from '../../saved_objects';
import type { ExternalSourceSavedObjectAttributes } from '../../saved_objects';
import { ALERTING_ERROR_CODES, ALERTING_LOG_CODES } from '../errors/error_codes';
import {
  createExternalSourceSavedObjectServiceMock,
  type ExternalSourceSavedObjectServiceMock,
} from '../services/external_source_saved_object_service/external_source_saved_object_service.mock';
import type { ExternalSourceSavedObjectDoc } from '../services/external_source_saved_object_service/types';
import {
  createExternalSourceConnectorServiceMock,
  type ExternalSourceConnectorServiceMock,
} from '../services/external_source_connector_service/external_source_connector_service.mock';
import { createLoggerService } from '../services/logger_service/logger_service.mock';
import { createUserService } from '../services/user_service/user_service.mock';
import { ExternalSourceClient } from './external_source_client';

const NOW = '2025-02-01T00:00:00.000Z';
const CREATED_AT = '2025-01-01T00:00:00.000Z';
const ACTOR = { profile_uid: 'elastic_profile_uid' };
const CREATOR = { profile_uid: 'creator_profile_uid' };
const CONNECTOR_REFERENCE = { name: 'connector', type: 'action', id: 'connector-1' };

const createData = (
  overrides: Partial<CreateExternalSourceData> = {}
): CreateExternalSourceData => ({
  type: 'datadog',
  kind: 'alert',
  metadata: {
    name: 'Datadog production',
    description: 'Alerts from the production Datadog account',
    tags: ['datadog'],
    routing_tags: ['team-a'],
  },
  ...overrides,
});

const storedAttributes = (
  overrides: Partial<ExternalSourceSavedObjectAttributes> = {}
): ExternalSourceSavedObjectAttributes => ({
  type: 'datadog',
  kind: 'alert',
  enabled: true,
  metadata: {
    name: 'Datadog production',
    description: 'Alerts from the production Datadog account',
    tags: ['datadog'],
    routing_tags: ['team-a'],
  },
  connector_id: 'connector-1',
  version: 3,
  createdBy: CREATOR,
  updatedBy: CREATOR,
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  ...overrides,
});

const storedDoc = (
  overrides: Partial<ExternalSourceSavedObjectDoc> = {}
): ExternalSourceSavedObjectDoc => ({
  id: 'external-source-1',
  attributes: storedAttributes(),
  version: 'WzEsMV0=',
  references: [CONNECTOR_REFERENCE],
  ...overrides,
});

const getBoomData = (error: unknown) => (Boom.isBoom(error) ? error.data : undefined);

describe('ExternalSourceClient', () => {
  let savedObjectService: ExternalSourceSavedObjectServiceMock;
  let connectorService: ExternalSourceConnectorServiceMock;
  let mockLogger: ReturnType<typeof createLoggerService>['mockLogger'];
  let client: ExternalSourceClient;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW));
    savedObjectService = createExternalSourceSavedObjectServiceMock();
    connectorService = createExternalSourceConnectorServiceMock();
    const logger = createLoggerService();
    mockLogger = logger.mockLogger;
    client = new ExternalSourceClient(
      savedObjectService,
      createUserService().userService,
      connectorService,
      logger.loggerService
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('createExternalSource', () => {
    beforeEach(() => {
      savedObjectService.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
          'external-source-1'
        )
      );
    });

    it('creates a connector from the type, stores it with the attributes and a connector reference, and returns the external source', async () => {
      savedObjectService.create.mockResolvedValue({ id: 'external-source-1', version: 'WzEsMV0=' });

      const result = await client.createExternalSource({
        data: createData({ id: 'external-source-1' }),
      });

      expect(connectorService.create).toHaveBeenCalledWith({
        type: 'datadog',
        name: 'Datadog production',
      });

      expect(savedObjectService.create).toHaveBeenCalledWith({
        id: 'external-source-1',
        attrs: {
          type: 'datadog',
          kind: 'alert',
          enabled: true,
          metadata: {
            name: 'Datadog production',
            description: 'Alerts from the production Datadog account',
            tags: ['datadog'],
            routing_tags: ['team-a'],
          },
          connector_id: 'connector-1',
          version: 1,
          createdBy: ACTOR,
          updatedBy: ACTOR,
          createdAt: NOW,
          updatedAt: NOW,
        },
        references: [CONNECTOR_REFERENCE],
      });
      expect(result).toEqual({
        id: 'external-source-1',
        type: 'datadog',
        kind: 'alert',
        enabled: true,
        metadata: {
          name: 'Datadog production',
          description: 'Alerts from the production Datadog account',
          tags: ['datadog'],
          routing_tags: ['team-a'],
        },
        connector_id: 'connector-1',
        version: 1,
        created_by: ACTOR,
        created_at: NOW,
        updated_by: ACTOR,
        updated_at: NOW,
      });
    });

    it('leaves optional metadata unset when it is omitted', async () => {
      savedObjectService.create.mockResolvedValue({ id: 'generated-id' });

      const result = await client.createExternalSource({
        data: createData({ kind: 'signal', metadata: { name: 'Signals only' } }),
      });

      expect(savedObjectService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: undefined,
          attrs: expect.objectContaining({ metadata: { name: 'Signals only' } }),
        })
      );
      expect(result.id).toBe('generated-id');
      expect(result.metadata).toEqual({ name: 'Signals only' });
    });

    it('creates the external source enabled when enabled is omitted', async () => {
      savedObjectService.create.mockResolvedValue({ id: 'generated-id' });

      const result = await client.createExternalSource({ data: createData() });

      expect(savedObjectService.create).toHaveBeenCalledWith(
        expect.objectContaining({ attrs: expect.objectContaining({ enabled: true }) })
      );
      expect(result.enabled).toBe(true);
    });

    it('creates the external source disabled, with its connector, when enabled is false', async () => {
      savedObjectService.create.mockResolvedValue({ id: 'generated-id' });

      const result = await client.createExternalSource({ data: createData({ enabled: false }) });

      expect(connectorService.create).toHaveBeenCalledTimes(1);
      expect(savedObjectService.create).toHaveBeenCalledWith(
        expect.objectContaining({ attrs: expect.objectContaining({ enabled: false }) })
      );
      expect(result.enabled).toBe(false);
    });

    it('does not look up the id when it is omitted', async () => {
      await client.createExternalSource({ data: createData() });

      expect(savedObjectService.get).not.toHaveBeenCalled();
    });

    it('throws EXTERNAL_SOURCE_ALREADY_EXISTS without creating a connector when the id is taken', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());

      const error = await client
        .createExternalSource({ data: createData({ id: 'external-source-1' }) })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(409);
      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_ALREADY_EXISTS,
        details: { external_source_id: 'external-source-1' },
      });
      expect(connectorService.create).not.toHaveBeenCalled();
      expect(savedObjectService.create).not.toHaveBeenCalled();
    });

    it('does not create a connector when the id lookup fails', async () => {
      const failure = new Error('cluster unavailable');
      savedObjectService.get.mockRejectedValue(failure);

      await expect(
        client.createExternalSource({ data: createData({ id: 'external-source-1' }) })
      ).rejects.toBe(failure);
      expect(connectorService.create).not.toHaveBeenCalled();
    });

    it('throws EXTERNAL_SOURCE_ALREADY_EXISTS and deletes the new connector when another request takes the id first', async () => {
      savedObjectService.create.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError(
          EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
          'external-source-1'
        )
      );

      const error = await client
        .createExternalSource({ data: createData({ id: 'external-source-1' }) })
        .catch((e) => e);

      expect(connectorService.delete).toHaveBeenCalledWith('connector-1');

      expect(error.output.statusCode).toBe(409);
      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_ALREADY_EXISTS,
        details: { external_source_id: 'external-source-1' },
      });
    });

    it('throws INVALID_EXTERNAL_SOURCE_DATA when the data fails validation', async () => {
      const error = await client
        .createExternalSource({ data: Object.assign(createData(), { type: 'pagerduty' }) })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(400);
      expect(getBoomData(error)).toEqual(
        expect.objectContaining({
          code: ALERTING_ERROR_CODES.INVALID_EXTERNAL_SOURCE_DATA,
          details: expect.objectContaining({ context: 'create' }),
        })
      );
      expect(connectorService.create).not.toHaveBeenCalled();
      expect(savedObjectService.create).not.toHaveBeenCalled();
    });

    it('does not create the external source when the connector cannot be created', async () => {
      const failure = new Error('Unauthorized to create connectors');
      connectorService.create.mockRejectedValue(failure);

      await expect(client.createExternalSource({ data: createData() })).rejects.toBe(failure);
      expect(savedObjectService.create).not.toHaveBeenCalled();
    });

    it('logs an error and keeps the saved object error when the new connector cannot be deleted', async () => {
      const failure = new Error('cluster unavailable');
      savedObjectService.create.mockRejectedValue(failure);
      connectorService.delete.mockRejectedValue(new Error('connector delete failed'));

      await expect(client.createExternalSource({ data: createData() })).rejects.toBe(failure);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          labels: expect.objectContaining({
            code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_CONNECTOR_DELETE_FAILED,
            connector_id: 'connector-1',
          }),
        })
      );
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('leaves the external source id out of the rollback log when none was supplied', async () => {
      savedObjectService.create.mockRejectedValue(new Error('cluster unavailable'));
      connectorService.delete.mockRejectedValue(new Error('connector delete failed'));

      await client.createExternalSource({ data: createData() }).catch((e) => e);

      const labels = mockLogger.error.mock.calls[0]?.[1]?.labels;
      expect(labels).toEqual(expect.objectContaining({ connector_id: 'connector-1' }));
      expect(labels).not.toHaveProperty('external_source_id');
    });

    it('labels the rollback log with the supplied external source id', async () => {
      savedObjectService.create.mockRejectedValue(new Error('cluster unavailable'));
      connectorService.delete.mockRejectedValue(new Error('connector delete failed'));

      await client
        .createExternalSource({ data: createData({ id: 'external-source-1' }) })
        .catch((e) => e);

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          labels: expect.objectContaining({ external_source_id: 'external-source-1' }),
        })
      );
    });

    it('rejects routing tags on a signal external source', async () => {
      const error = await client
        .createExternalSource({
          data: createData({ kind: 'signal' }),
        })
        .catch((e) => e);

      expect(getBoomData(error)).toEqual(
        expect.objectContaining({ code: ALERTING_ERROR_CODES.INVALID_EXTERNAL_SOURCE_DATA })
      );
      expect(savedObjectService.create).not.toHaveBeenCalled();
    });
  });

  describe('getExternalSource', () => {
    it('returns the external source with the connector id from its reference', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({
          attributes: storedAttributes({ connector_id: 'connector-before-copy' }),
          references: [{ ...CONNECTOR_REFERENCE, id: 'connector-after-copy' }],
        })
      );

      const result = await client.getExternalSource({ id: 'external-source-1' });

      expect(result).toEqual({
        id: 'external-source-1',
        type: 'datadog',
        kind: 'alert',
        enabled: true,
        metadata: {
          name: 'Datadog production',
          description: 'Alerts from the production Datadog account',
          tags: ['datadog'],
          routing_tags: ['team-a'],
        },
        connector_id: 'connector-after-copy',
        version: 3,
        created_by: CREATOR,
        created_at: CREATED_AT,
        updated_by: CREATOR,
        updated_at: CREATED_AT,
      });
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('falls back to the stored connector id and logs when the reference is missing', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc({ references: [] }));

      const result = await client.getExternalSource({ id: 'external-source-1' });

      expect(result.connector_id).toBe('connector-1');
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          labels: expect.objectContaining({
            code: ALERTING_LOG_CODES.EXTERNAL_SOURCE_CONNECTOR_REFERENCE_NOT_FOUND,
            external_source_id: 'external-source-1',
            connector_id: 'connector-1',
          }),
        })
      );
    });

    it('throws EXTERNAL_SOURCE_NOT_FOUND when the external source does not exist', async () => {
      savedObjectService.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
          'missing'
        )
      );

      const error = await client.getExternalSource({ id: 'missing' }).catch((e) => e);

      expect(error.output.statusCode).toBe(404);
      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_NOT_FOUND,
        details: { external_source_id: 'missing' },
      });
    });

    it('throws EXTERNAL_SOURCE_NOT_FOUND for a type this Kibana does not support', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({ attributes: storedAttributes({ type: 'unsupported' }) })
      );

      const error = await client.getExternalSource({ id: 'external-source-1' }).catch((e) => e);

      expect(error.output.statusCode).toBe(404);
      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_NOT_FOUND,
        details: { external_source_id: 'external-source-1' },
      });
    });

    it('lets other saved object errors through', async () => {
      const failure = new Error('cluster unavailable');
      savedObjectService.get.mockRejectedValue(failure);

      await expect(client.getExternalSource({ id: 'external-source-1' })).rejects.toBe(failure);
    });
  });

  describe('updateExternalSource', () => {
    it('merges the patch, increments the version and keeps the creation fields', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());

      const result = await client.updateExternalSource({
        id: 'external-source-1',
        data: { metadata: { name: 'Datadog prod', description: null } },
      });

      expect(savedObjectService.update).toHaveBeenCalledWith({
        id: 'external-source-1',
        version: 'WzEsMV0=',
        attrs: {
          type: 'datadog',
          kind: 'alert',
          enabled: true,
          metadata: { name: 'Datadog prod', tags: ['datadog'], routing_tags: ['team-a'] },
          connector_id: 'connector-1',
          version: 4,
          createdBy: CREATOR,
          updatedBy: ACTOR,
          createdAt: CREATED_AT,
          updatedAt: NOW,
        },
        references: [CONNECTOR_REFERENCE],
      });
      expect(result).toEqual(
        expect.objectContaining({ version: 4, updated_by: ACTOR, updated_at: NOW })
      );
    });

    it('writes the connector id from the reference to both copies', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({
          attributes: storedAttributes({ connector_id: 'connector-before-copy' }),
          references: [{ ...CONNECTOR_REFERENCE, id: 'connector-after-copy' }],
        })
      );

      await client.updateExternalSource({
        id: 'external-source-1',
        data: { metadata: { name: 'Renamed' } },
      });

      expect(savedObjectService.update).toHaveBeenCalledWith(
        expect.objectContaining({
          attrs: expect.objectContaining({ connector_id: 'connector-after-copy' }),
          references: [{ ...CONNECTOR_REFERENCE, id: 'connector-after-copy' }],
        })
      );
    });

    it('disables an enabled external source', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());

      const result = await client.updateExternalSource({
        id: 'external-source-1',
        data: { enabled: false },
      });

      expect(savedObjectService.update).toHaveBeenCalledWith(
        expect.objectContaining({ attrs: expect.objectContaining({ enabled: false, version: 4 }) })
      );
      expect(result.enabled).toBe(false);
    });

    it('enables a disabled external source', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({ attributes: storedAttributes({ enabled: false }) })
      );

      const result = await client.updateExternalSource({
        id: 'external-source-1',
        data: { enabled: true },
      });

      expect(savedObjectService.update).toHaveBeenCalledWith(
        expect.objectContaining({ attrs: expect.objectContaining({ enabled: true }) })
      );
      expect(result.enabled).toBe(true);
    });

    it('keeps a disabled external source disabled when the patch does not set enabled', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({ attributes: storedAttributes({ enabled: false }) })
      );

      const result = await client.updateExternalSource({
        id: 'external-source-1',
        data: { metadata: { name: 'Renamed' } },
      });

      expect(savedObjectService.update).toHaveBeenCalledWith(
        expect.objectContaining({ attrs: expect.objectContaining({ enabled: false }) })
      );
      expect(result.enabled).toBe(false);
    });

    it('does not accept clearing enabled with null', async () => {
      const error = await client
        .updateExternalSource({ id: 'external-source-1', data: { enabled: null } as never })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(400);
      expect(savedObjectService.update).not.toHaveBeenCalled();
    });

    it('does not accept a new kind', async () => {
      const error = await client
        .updateExternalSource({ id: 'external-source-1', data: { kind: 'signal' } as never })
        .catch((e) => e);

      expect(getBoomData(error)).toEqual(
        expect.objectContaining({ code: ALERTING_ERROR_CODES.INVALID_EXTERNAL_SOURCE_DATA })
      );
      expect(savedObjectService.get).not.toHaveBeenCalled();
    });

    it('does not accept a new connector id', async () => {
      const error = await client
        .updateExternalSource({
          id: 'external-source-1',
          data: { connector_id: 'connector-2' } as never,
        })
        .catch((e) => e);

      expect(getBoomData(error)).toEqual(
        expect.objectContaining({ code: ALERTING_ERROR_CODES.INVALID_EXTERNAL_SOURCE_DATA })
      );
      expect(savedObjectService.get).not.toHaveBeenCalled();
    });

    it('does not accept a new type', async () => {
      const error = await client
        .updateExternalSource({ id: 'external-source-1', data: { type: 'datadog' } as never })
        .catch((e) => e);

      expect(getBoomData(error)).toEqual(
        expect.objectContaining({ code: ALERTING_ERROR_CODES.INVALID_EXTERNAL_SOURCE_DATA })
      );
      expect(savedObjectService.get).not.toHaveBeenCalled();
    });

    it('throws EXTERNAL_SOURCE_NOT_FOUND when the external source does not exist', async () => {
      savedObjectService.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
          'missing'
        )
      );

      const error = await client
        .updateExternalSource({ id: 'missing', data: { metadata: { name: 'Renamed' } } })
        .catch((e) => e);

      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_NOT_FOUND,
        details: { external_source_id: 'missing' },
      });
    });

    it('throws EXTERNAL_SOURCE_NOT_FOUND when the external source is deleted before the write', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());
      savedObjectService.update.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
          'external-source-1'
        )
      );

      const error = await client
        .updateExternalSource({ id: 'external-source-1', data: { metadata: { name: 'Renamed' } } })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(404);
      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_NOT_FOUND,
        details: { external_source_id: 'external-source-1' },
      });
    });

    it('does not update a source of a type this Kibana does not support', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({ attributes: storedAttributes({ type: 'unsupported' }) })
      );

      const error = await client
        .updateExternalSource({ id: 'external-source-1', data: { metadata: { name: 'Renamed' } } })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(404);
      expect(savedObjectService.update).not.toHaveBeenCalled();
    });

    it('throws EXTERNAL_SOURCE_VERSION_CONFLICT when another writer updated the external source', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());
      savedObjectService.update.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError(
          EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
          'external-source-1'
        )
      );

      const error = await client
        .updateExternalSource({ id: 'external-source-1', data: { metadata: { name: 'Renamed' } } })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(409);
      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_VERSION_CONFLICT,
        details: { external_source_id: 'external-source-1' },
      });
    });

    it('throws EXTERNAL_SOURCE_VERSION_CONFLICT without writing when the read has no version', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc({ version: undefined }));

      const error = await client
        .updateExternalSource({ id: 'external-source-1', data: { metadata: { name: 'Renamed' } } })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(409);
      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_VERSION_CONFLICT,
        details: { external_source_id: 'external-source-1' },
      });
      expect(savedObjectService.update).not.toHaveBeenCalled();
    });
  });

  describe('upsertExternalSource', () => {
    const notFound = () =>
      SavedObjectsErrorHelpers.createGenericNotFoundError(
        EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
        'external-source-1'
      );

    it('creates the external source at the given id when it does not exist', async () => {
      savedObjectService.get.mockRejectedValue(notFound());
      savedObjectService.create.mockResolvedValue({ id: 'external-source-1', version: 'WzEsMV0=' });

      const { externalSource, created } = await client.upsertExternalSource({
        id: 'external-source-1',
        data: createData(),
      });

      expect(created).toBe(true);
      expect(savedObjectService.get).toHaveBeenCalledTimes(1);
      expect(connectorService.create).toHaveBeenCalledWith({
        type: 'datadog',
        name: 'Datadog production',
      });
      expect(savedObjectService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'external-source-1',
          attrs: expect.objectContaining({ type: 'datadog' }),
          references: [CONNECTOR_REFERENCE],
        })
      );
      expect(externalSource).toEqual(
        expect.objectContaining({ id: 'external-source-1', version: 1 })
      );
    });

    it('replaces an existing external source, increments the version and keeps the creation fields', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());

      const { externalSource, created } = await client.upsertExternalSource({
        id: 'external-source-1',
        data: createData({ metadata: { name: 'Replaced' } }),
      });

      expect(created).toBe(false);
      expect(connectorService.create).not.toHaveBeenCalled();
      expect(savedObjectService.create).not.toHaveBeenCalled();
      expect(savedObjectService.update).toHaveBeenCalledWith({
        id: 'external-source-1',
        version: 'WzEsMV0=',
        attrs: {
          type: 'datadog',
          kind: 'alert',
          enabled: true,
          metadata: { name: 'Replaced' },
          connector_id: 'connector-1',
          version: 4,
          createdBy: CREATOR,
          updatedBy: ACTOR,
          createdAt: CREATED_AT,
          updatedAt: NOW,
        },
        references: [CONNECTOR_REFERENCE],
      });
      expect(externalSource).toEqual(
        expect.objectContaining({ id: 'external-source-1', kind: 'alert', version: 4 })
      );
    });

    it('creates a disabled external source when it does not exist and enabled is false', async () => {
      savedObjectService.get.mockRejectedValue(notFound());
      savedObjectService.create.mockResolvedValue({ id: 'external-source-1', version: 'WzEsMV0=' });

      const { externalSource } = await client.upsertExternalSource({
        id: 'external-source-1',
        data: createData({ enabled: false }),
      });

      expect(savedObjectService.create).toHaveBeenCalledWith(
        expect.objectContaining({ attrs: expect.objectContaining({ enabled: false }) })
      );
      expect(externalSource.enabled).toBe(false);
    });

    it('keeps the stored enabled state when it replaces an external source without enabled', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({ attributes: storedAttributes({ enabled: false }) })
      );

      const { externalSource } = await client.upsertExternalSource({
        id: 'external-source-1',
        data: createData(),
      });

      expect(savedObjectService.update).toHaveBeenCalledWith(
        expect.objectContaining({ attrs: expect.objectContaining({ enabled: false }) })
      );
      expect(externalSource.enabled).toBe(false);
    });

    it('sets the enabled state when it replaces an external source with enabled', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({ attributes: storedAttributes({ enabled: false }) })
      );

      const { externalSource } = await client.upsertExternalSource({
        id: 'external-source-1',
        data: createData({ enabled: true }),
      });

      expect(savedObjectService.update).toHaveBeenCalledWith(
        expect.objectContaining({ attrs: expect.objectContaining({ enabled: true }) })
      );
      expect(externalSource.enabled).toBe(true);
    });

    it('rejects a kind that differs from the stored one', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());

      const error = await client
        .upsertExternalSource({
          id: 'external-source-1',
          data: createData({ kind: 'signal', metadata: { name: 'Signals only' } }),
        })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(409);
      expect(getBoomData(error)).toEqual(
        expect.objectContaining({
          code: ALERTING_ERROR_CODES.IMMUTABLE_FIELDS_CHANGED,
          details: { fields: ['kind'] },
        })
      );
      expect(savedObjectService.update).not.toHaveBeenCalled();
    });

    it('rejects a type that differs from the stored one without echoing the stored type', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({ attributes: storedAttributes({ type: 'another-source' as never }) })
      );

      const error = await client
        .upsertExternalSource({ id: 'external-source-1', data: createData() })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(409);
      expect(getBoomData(error)).toEqual(
        expect.objectContaining({
          code: ALERTING_ERROR_CODES.IMMUTABLE_FIELDS_CHANGED,
          details: { fields: ['type'] },
        })
      );
      expect(error.message).not.toContain('another-source');
      expect(savedObjectService.update).not.toHaveBeenCalled();
    });

    it('reports every immutable field that differs from the stored one', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({ attributes: storedAttributes({ type: 'another-source' as never }) })
      );

      const error = await client
        .upsertExternalSource({
          id: 'external-source-1',
          data: createData({ kind: 'signal', metadata: { name: 'Signals only' } }),
        })
        .catch((e) => e);

      expect(getBoomData(error)).toEqual(
        expect.objectContaining({
          code: ALERTING_ERROR_CODES.IMMUTABLE_FIELDS_CHANGED,
          details: { fields: ['kind', 'type'] },
        })
      );
    });

    it('throws INVALID_EXTERNAL_SOURCE_DATA before reading when the data fails validation', async () => {
      const error = await client
        .upsertExternalSource({ id: 'external-source-1', data: createData({ kind: 'signal' }) })
        .catch((e) => e);

      expect(getBoomData(error)).toEqual(
        expect.objectContaining({
          code: ALERTING_ERROR_CODES.INVALID_EXTERNAL_SOURCE_DATA,
          details: expect.objectContaining({ context: 'upsert' }),
        })
      );
      expect(savedObjectService.get).not.toHaveBeenCalled();
    });

    it('throws EXTERNAL_SOURCE_VERSION_CONFLICT when another writer updated the external source', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());
      savedObjectService.update.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError(
          EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
          'external-source-1'
        )
      );

      const error = await client
        .upsertExternalSource({ id: 'external-source-1', data: createData() })
        .catch((e) => e);

      expect(error.output.statusCode).toBe(409);
      expect(getBoomData(error)?.code).toBe(ALERTING_ERROR_CODES.EXTERNAL_SOURCE_VERSION_CONFLICT);
    });
  });

  describe('deleteExternalSource', () => {
    it('reads and then deletes the external source', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());

      await client.deleteExternalSource({ id: 'external-source-1' });

      expect(savedObjectService.get).toHaveBeenCalledWith('external-source-1');
      expect(savedObjectService.delete).toHaveBeenCalledWith({ id: 'external-source-1' });
    });

    it('throws EXTERNAL_SOURCE_NOT_FOUND without deleting when the external source does not exist', async () => {
      savedObjectService.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
          'missing'
        )
      );

      const error = await client.deleteExternalSource({ id: 'missing' }).catch((e) => e);

      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_NOT_FOUND,
        details: { external_source_id: 'missing' },
      });
      expect(savedObjectService.delete).not.toHaveBeenCalled();
    });

    it('throws EXTERNAL_SOURCE_NOT_FOUND without deleting a source of an unsupported type', async () => {
      savedObjectService.get.mockResolvedValue(
        storedDoc({ attributes: storedAttributes({ type: 'unsupported' }) })
      );

      const error = await client.deleteExternalSource({ id: 'external-source-1' }).catch((e) => e);

      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_NOT_FOUND,
        details: { external_source_id: 'external-source-1' },
      });
      expect(savedObjectService.delete).not.toHaveBeenCalled();
    });

    it('throws EXTERNAL_SOURCE_NOT_FOUND when the source is deleted between the read and the delete', async () => {
      savedObjectService.get.mockResolvedValue(storedDoc());
      savedObjectService.delete.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
          'missing'
        )
      );

      const error = await client.deleteExternalSource({ id: 'missing' }).catch((e) => e);

      expect(getBoomData(error)).toEqual({
        code: ALERTING_ERROR_CODES.EXTERNAL_SOURCE_NOT_FOUND,
        details: { external_source_id: 'missing' },
      });
    });
  });

  describe('findExternalSources', () => {
    it('uses the default page and sort, and resolves each connector from its reference', async () => {
      savedObjectService.find.mockResolvedValue({
        saved_objects: [
          storedDoc({ references: [{ ...CONNECTOR_REFERENCE, id: 'connector-after-copy' }] }),
        ],
        total: 1,
      });

      const result = await client.findExternalSources();

      expect(savedObjectService.find).toHaveBeenCalledWith({
        page: 1,
        perPage: 20,
        search: undefined,
        sortField: undefined,
        sortOrder: undefined,
        connectorId: undefined,
        types: ['datadog'],
      });
      expect(result).toEqual({
        items: [
          expect.objectContaining({
            id: 'external-source-1',
            connector_id: 'connector-after-copy',
          }),
        ],
        total: 1,
        page: 1,
        per_page: 20,
      });
    });

    it('maps the sort field and passes the search, connector and type filters', async () => {
      await client.findExternalSources({
        page: 2,
        perPage: 50,
        search: 'datadog',
        sortField: 'name',
        sortOrder: 'desc',
        connectorId: 'connector-1',
        type: 'datadog',
      });

      expect(savedObjectService.find).toHaveBeenCalledWith({
        page: 2,
        perPage: 50,
        search: expect.any(String),
        sortField: 'metadata.name.keyword',
        sortOrder: 'desc',
        connectorId: 'connector-1',
        types: ['datadog'],
      });
    });

    it('leaves out sources of a type this Kibana does not support', async () => {
      savedObjectService.find.mockResolvedValue({
        saved_objects: [
          storedDoc(),
          storedDoc({
            id: 'external-source-2',
            attributes: storedAttributes({ type: 'unsupported' }),
          }),
        ],
        total: 2,
      });

      const result = await client.findExternalSources();

      expect(savedObjectService.find).toHaveBeenCalledWith(
        expect.objectContaining({ types: ['datadog'] })
      );
      expect(result.items.map(({ id }) => id)).toEqual(['external-source-1']);
    });

    it('sorts by the type attribute', async () => {
      savedObjectService.find.mockResolvedValue({ saved_objects: [], total: 0 });
      await client.findExternalSources({ sortField: 'type' });

      expect(savedObjectService.find).toHaveBeenCalledWith(
        expect.objectContaining({ sortField: 'type' })
      );
    });
  });
});
