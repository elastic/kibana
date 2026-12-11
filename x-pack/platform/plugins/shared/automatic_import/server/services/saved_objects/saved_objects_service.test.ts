/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { SavedObject, SavedObjectsClient } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { AutomaticImportSavedObjectService } from './saved_objects_service';
import { DATA_STREAM_SAVED_OBJECT_TYPE, INTEGRATION_SAVED_OBJECT_TYPE } from './constants';
import type { DataStreamAttributes, IntegrationAttributes } from './schemas/types';

const integration = (integrationId: string, title: string) =>
  ({
    id: integrationId,
    type: INTEGRATION_SAVED_OBJECT_TYPE,
    references: [],
    attributes: {
      integration_id: integrationId,
      created_by: 'elastic',
      metadata: { title, description: `${title} description` },
    },
  }) as SavedObject<IntegrationAttributes>;

describe('AutomaticImportSavedObjectService', () => {
  let clientMock: ReturnType<typeof savedObjectsClientMock.create>;
  let service: AutomaticImportSavedObjectService;

  /**
   * Replaces the point-in-time finder with one that yields the given pages, so a
   * multi-page sweep can be exercised without producing a full 1000-item page.
   */
  const givenFinderPages = (pages: Array<Array<SavedObject<IntegrationAttributes>>>) => {
    const close = jest.fn().mockResolvedValue(undefined);
    const finder = {
      find: async function* find() {
        for (const savedObjects of pages) {
          yield { saved_objects: savedObjects };
        }
      },
      close,
    };
    clientMock.createPointInTimeFinder.mockReturnValue(
      finder as unknown as ReturnType<SavedObjectsClient['createPointInTimeFinder']>
    );
    return { close };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    clientMock = savedObjectsClientMock.create();
    service = new AutomaticImportSavedObjectService(
      loggerMock.create(),
      clientMock as unknown as SavedObjectsClient
    );
  });

  describe('getAllIntegrationNames', () => {
    it('returns the id and title of every integration across finder pages', async () => {
      givenFinderPages([
        [integration('nginx', 'Nginx'), integration('apache', 'Apache HTTP')],
        [integration('mako', 'Mako')],
      ]);

      await expect(service.getAllIntegrationNames()).resolves.toEqual([
        { integrationId: 'nginx', title: 'Nginx' },
        { integrationId: 'apache', title: 'Apache HTTP' },
        { integrationId: 'mako', title: 'Mako' },
      ]);
    });

    it('projects away everything but the id and title so logos are never fetched', async () => {
      givenFinderPages([]);

      await service.getAllIntegrationNames();

      expect(clientMock.createPointInTimeFinder).toHaveBeenCalledWith(
        expect.objectContaining({
          type: INTEGRATION_SAVED_OBJECT_TYPE,
          fields: ['integration_id', 'metadata.title'],
        })
      );
    });

    it('returns an empty array when no integrations exist', async () => {
      givenFinderPages([]);

      await expect(service.getAllIntegrationNames()).resolves.toEqual([]);
    });

    it('closes the finder once the sweep completes', async () => {
      const { close } = givenFinderPages([[integration('nginx', 'Nginx')]]);

      await service.getAllIntegrationNames();

      expect(close).toHaveBeenCalled();
    });

    it('closes the finder when the sweep throws', async () => {
      const close = jest.fn().mockResolvedValue(undefined);
      clientMock.createPointInTimeFinder.mockReturnValue({
        find: () => ({
          [Symbol.asyncIterator]: () => ({
            next: () => Promise.reject(new Error('search failed')),
          }),
        }),
        close,
      } as unknown as ReturnType<SavedObjectsClient['createPointInTimeFinder']>);

      await expect(service.getAllIntegrationNames()).rejects.toThrow('search failed');
      expect(close).toHaveBeenCalled();
    });

    it('rethrows a Saved Objects 404 from the finder so a missing PIT does not look like an empty catalog', async () => {
      const close = jest.fn().mockResolvedValue(undefined);
      clientMock.createPointInTimeFinder.mockReturnValue({
        find: () => ({
          [Symbol.asyncIterator]: () => ({
            next: () => Promise.reject(SavedObjectsErrorHelpers.createGenericNotFoundError()),
          }),
        }),
        close,
      } as unknown as ReturnType<SavedObjectsClient['createPointInTimeFinder']>);

      await expect(service.getAllIntegrationNames()).rejects.toThrow('Not Found');
      expect(close).toHaveBeenCalled();
    });

    it('rethrows a Saved Objects 404 from close()', async () => {
      const close = jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
      clientMock.createPointInTimeFinder.mockReturnValue({
        find: async function* find() {
          yield { saved_objects: [integration('nginx', 'Nginx')] };
        },
        close,
      } as unknown as ReturnType<SavedObjectsClient['createPointInTimeFinder']>);

      await expect(service.getAllIntegrationNames()).rejects.toThrow('Not Found');
    });
  });
  describe('resetDataStreamForReanalysis', () => {
    it('clears type edits and approved types as soon as reanalysis starts', async () => {
      const attributes: DataStreamAttributes = {
        integration_id: 'nginx',
        data_stream_id: 'access',
        created_by: 'elastic',
        title: 'Access logs',
        description: 'Nginx access logs',
        input_types: ['filestream'],
        job_info: { job_id: 'old', job_type: 'autoImport', status: 'completed' },
        metadata: { sample_count: 1, created_at: '2026-11-30T00:00:00.000Z' },
        field_type_overrides: [{ name: 'nginx.bytes', type: 'long', original_type: 'keyword' }],
        approved_field_types: [{ name: 'nginx.bytes', type: 'long' }],
      };
      clientMock.get.mockResolvedValue({
        id: 'nginx-access',
        type: DATA_STREAM_SAVED_OBJECT_TYPE,
        references: [],
        attributes,
      });

      await service.resetDataStreamForReanalysis({
        integrationId: 'nginx',
        dataStreamId: 'access',
        newTaskId: 'new',
        jobType: 'autoImport',
      });

      expect(clientMock.update).toHaveBeenCalledWith(
        DATA_STREAM_SAVED_OBJECT_TYPE,
        expect.any(String),
        expect.objectContaining({
          field_type_overrides: [],
          approved_field_types: [],
          job_info: { job_id: 'new', job_type: 'autoImport', status: 'pending' },
        })
      );
    });
  });
  describe('updateIntegrationAttributes', () => {
    it('applies the update to a fresh read and retries after a conflict', async () => {
      const stored = (ids: string[], version: string) => ({
        ...integration('nginx', 'Nginx'),
        version,
        attributes: {
          ...integration('nginx', 'Nginx').attributes,
          metadata: { title: 'Nginx', last_approved_data_stream_ids: ids },
        },
      });
      clientMock.get
        .mockResolvedValueOnce(stored(['a', 'b'], 'v1'))
        .mockResolvedValueOnce(stored(['b'], 'v2'));
      clientMock.update
        .mockRejectedValueOnce(SavedObjectsErrorHelpers.createConflictError('integration', 'nginx'))
        .mockResolvedValueOnce({
          id: 'nginx',
          type: INTEGRATION_SAVED_OBJECT_TYPE,
          references: [],
          attributes: {},
        });

      await service.updateIntegrationAttributes('nginx', (current) => ({
        ...current,
        metadata: {
          ...current.metadata,
          last_approved_data_stream_ids: (
            current.metadata.last_approved_data_stream_ids ?? []
          ).filter((id) => id !== 'b'),
        },
      }));

      expect(clientMock.update).toHaveBeenCalledTimes(2);
      expect(clientMock.update).toHaveBeenLastCalledWith(
        INTEGRATION_SAVED_OBJECT_TYPE,
        'nginx',
        expect.objectContaining({
          metadata: expect.objectContaining({ last_approved_data_stream_ids: [] }),
        }),
        { version: 'v2' }
      );
    });
  });
  describe('getAllDataStreams', () => {
    it('reads every page', async () => {
      const dataStream = (id: string) => ({
        id,
        type: 'data_stream-config',
        references: [],
        score: 1,
        attributes: { data_stream_id: id },
      });
      clientMock.find
        .mockResolvedValueOnce({
          saved_objects: Array.from({ length: 100 }, (_, i) => dataStream(`ds-${i}`)),
          total: 101,
          page: 1,
          per_page: 100,
        })
        .mockResolvedValueOnce({
          saved_objects: [dataStream('ds-100')],
          total: 101,
          page: 2,
          per_page: 100,
        });

      const dataStreams = await service.getAllDataStreams('nginx');

      expect(dataStreams).toHaveLength(101);
      expect(clientMock.find).toHaveBeenCalledTimes(2);
    });
  });
});
