/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { StorageService } from './storage_service';
import { LoggerService } from '../logger_service/logger_service';

describe('StorageService', () => {
  let mockEsClient: jest.Mocked<ElasticsearchClient>;
  let mockLogger: jest.Mocked<Logger>;
  let mockLoggerService: LoggerService;
  let storageService: StorageService;

  beforeEach(() => {
    mockEsClient = elasticsearchServiceMock.createElasticsearchClient();
    mockLogger = loggerMock.create();
    mockLoggerService = new LoggerService(mockLogger);
    storageService = new StorageService(mockEsClient, mockLoggerService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('bulkIndexDocs', () => {
    const index = 'my-index';
    const mockDocs = [
      {
        '@timestamp': '2024-01-01T00:00:00Z',
        rule: { id: 'rule-1', version: 1 },
        group_hash: 'hash-1',
      },
      {
        '@timestamp': '2024-01-01T00:01:00Z',
        rule: { id: 'rule-2', version: 1 },
        group_hash: 'hash-2',
      },
    ];

    it('should return early when docs array is empty', async () => {
      const result = await storageService.bulkIndexDocs({ index, docs: [] });

      expect(mockEsClient.bulk).not.toHaveBeenCalled();
      expect(result).toEqual({ attempted: 0, docs: [], errors: [] });
    });

    it('should successfully bulk index documents', async () => {
      const mockBulkResponse = {
        items: [{ create: { _id: '1', status: 201 } }, { create: { _id: '2', status: 201 } }],
        errors: false,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const result = await storageService.bulkIndexDocs({ index, docs: mockDocs });

      expect(mockEsClient.bulk).toHaveBeenCalledTimes(1);
      expect(mockEsClient.bulk).toHaveBeenCalledWith({
        operations: [
          { create: { _index: index } },
          mockDocs[0],
          { create: { _index: index } },
          mockDocs[1],
        ],
        refresh: false,
        require_data_stream: true,
      });
      expect(result).toEqual({ attempted: 2, docs: mockDocs, errors: [] });
      expect(result.docs[0]).toBe(mockDocs[0]);
      expect(result.docs[1]).toBe(mockDocs[1]);
    });

    it('should pass custom refresh option when provided', async () => {
      const mockBulkResponse = {
        items: [{ create: { _id: '1', status: 201 } }],
        errors: false,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      await storageService.bulkIndexDocs({ index, docs: [mockDocs[0]], refresh: 'wait_for' });

      expect(mockEsClient.bulk).toHaveBeenCalledWith({
        operations: [{ create: { _index: index } }, mockDocs[0]],
        refresh: 'wait_for',
        require_data_stream: true,
      });
    });

    it('should format operations correctly for bulk indexing', async () => {
      const mockBulkResponse = {
        items: [{ create: { _id: '1', status: 201 } }],
        errors: false,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const docs = [mockDocs[0]];
      await storageService.bulkIndexDocs({ index, docs });

      expect(mockEsClient.bulk).toHaveBeenCalledWith({
        operations: [{ create: { _index: index } }, docs[0]],
        refresh: false,
        require_data_stream: true,
      });
    });

    it('should log error and expose per-doc rejections when bulk response contains errors', async () => {
      const mockBulkResponse = {
        items: [
          { create: { _id: '1', status: 201 } },
          {
            create: {
              _id: '2',
              status: 400,
              error: {
                type: 'mapper_parsing_exception',
                reason: 'failed to parse',
                status: 400,
              },
            },
          },
        ],
        errors: true,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const result = await storageService.bulkIndexDocs({ index, docs: mockDocs });

      expect(mockLogger.error).toHaveBeenCalled();
      expect(result).toEqual({
        attempted: 2,
        docs: [mockDocs[0]],
        errors: [
          {
            code: 'mapper_parsing_exception',
            message: 'failed to parse',
            details: { statusCode: 400 },
            index,
            document: mockDocs[1],
          },
        ],
      });
      expect(result.docs[0]).toBe(mockDocs[0]);
      expect(result.errors[0].document).toBe(mockDocs[1]);
    });

    it('should handle bulk response with errors but no error items gracefully', async () => {
      const mockBulkResponse = {
        items: [{ create: { _id: '1', status: 201 } }],
        errors: true,
        took: 5,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const result = await storageService.bulkIndexDocs({ index, docs: [mockDocs[0]] });

      expect(mockLogger.error).not.toHaveBeenCalled();
      expect(result).toEqual({ attempted: 1, docs: [mockDocs[0]], errors: [] });
    });

    it('uses getDocumentId as the create _id and omits it when the resolver returns undefined', async () => {
      const mockBulkResponse = {
        items: [{ create: { _id: 'det-1', status: 201 } }, { create: { _id: '2', status: 201 } }],
        errors: false,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      await storageService.bulkIndexDocs({
        index,
        docs: mockDocs,
        getDocumentId: (doc) => (doc.group_hash === 'hash-1' ? 'det-1' : undefined),
      });

      expect(mockEsClient.bulk).toHaveBeenCalledWith({
        operations: [
          { create: { _index: index, _id: 'det-1' } },
          mockDocs[0],
          { create: { _index: index } },
          mockDocs[1],
        ],
        refresh: false,
        require_data_stream: true,
      });
    });

    it('treats 409 version conflicts as deduplicated: reported as errors but not logged at error level', async () => {
      const mockBulkResponse = {
        items: [
          { create: { _id: 'det-1', status: 201 } },
          {
            create: {
              _id: 'det-2',
              status: 409,
              error: {
                type: 'version_conflict_engine_exception',
                reason: 'document already exists',
                status: 409,
              },
            },
          },
        ],
        errors: true,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const result = await storageService.bulkIndexDocs({
        index,
        docs: mockDocs,
        getDocumentId: (doc) => `det-${doc.group_hash.slice(-1)}`,
      });

      expect(mockLogger.error).not.toHaveBeenCalled();
      expect(mockLogger.debug).toHaveBeenCalledWith(expect.stringContaining('deduplicated: 1'));
      expect(result.docs).toEqual([mockDocs[0]]);
      expect(result.errors).toEqual([
        expect.objectContaining({
          code: 'version_conflict_engine_exception',
          details: { statusCode: 409 },
          document: mockDocs[1],
        }),
      ]);
    });

    it('should throw error and log when bulk operation fails', async () => {
      const error = new Error('Elasticsearch connection failed');
      mockEsClient.bulk.mockRejectedValue(error);

      await expect(storageService.bulkIndexDocs({ index, docs: mockDocs })).rejects.toThrow(
        'Elasticsearch connection failed'
      );

      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('bulkIndexDocsAcrossIndices', () => {
    const mockDocs = [
      {
        '@timestamp': '2024-01-01T00:00:00Z',
        rule: { id: 'rule-1', version: 1 },
        group_hash: 'hash-1',
      },
      {
        '@timestamp': '2024-01-01T00:01:00Z',
        rule: { id: 'rule-2', version: 1 },
        group_hash: 'hash-2',
      },
    ];

    it('writes each doc to its own index in a single bulk request, preserving order', async () => {
      const mockBulkResponse = {
        items: [{ create: { _id: '1', status: 201 } }, { create: { _id: '2', status: 201 } }],
        errors: false,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const result = await storageService.bulkIndexDocsAcrossIndices({
        docs: [
          { index: '.rule-events', doc: mockDocs[0] },
          { index: '.alert-actions', doc: mockDocs[1] },
        ],
        refresh: 'wait_for',
      });

      expect(mockEsClient.bulk).toHaveBeenCalledTimes(1);
      expect(mockEsClient.bulk).toHaveBeenCalledWith({
        operations: [
          { create: { _index: '.rule-events' } },
          mockDocs[0],
          { create: { _index: '.alert-actions' } },
          mockDocs[1],
        ],
        refresh: 'wait_for',
        require_data_stream: true,
      });
      expect(result).toEqual({ attempted: 2, docs: mockDocs, errors: [] });
    });

    it('reports partial failures with per-doc rejection details and preserves the target index', async () => {
      const mockBulkResponse = {
        items: [
          { create: { _id: '1', status: 201 } },
          {
            create: {
              _id: '2',
              status: 400,
              error: { type: 'mapper_parsing_exception', reason: 'boom', status: 400 },
            },
          },
        ],
        errors: true,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      const result = await storageService.bulkIndexDocsAcrossIndices({
        docs: [
          { index: '.rule-events', doc: mockDocs[0] },
          { index: '.alert-actions', doc: mockDocs[1] },
        ],
      });

      expect(result).toEqual({
        attempted: 2,
        docs: [mockDocs[0]],
        errors: [
          {
            code: 'mapper_parsing_exception',
            message: 'boom',
            details: { statusCode: 400 },
            index: '.alert-actions',
            document: mockDocs[1],
          },
        ],
      });
      expect(result.docs[0]).toBe(mockDocs[0]);
      expect(result.errors[0].document).toBe(mockDocs[1]);
    });

    it('defaults refresh to false when omitted', async () => {
      const mockBulkResponse = {
        items: [{ create: { _id: '1', status: 201 } }],
        errors: false,
      };

      // @ts-expect-error - not all fields are used
      mockEsClient.bulk.mockResolvedValue(mockBulkResponse);

      await storageService.bulkIndexDocsAcrossIndices({
        docs: [{ index: '.rule-events', doc: mockDocs[0] }],
      });

      expect(mockEsClient.bulk).toHaveBeenCalledWith({
        operations: [{ create: { _index: '.rule-events' } }, mockDocs[0]],
        refresh: false,
        require_data_stream: true,
      });
    });

    it('returns early when the docs array is empty', async () => {
      const result = await storageService.bulkIndexDocsAcrossIndices({ docs: [] });

      expect(mockEsClient.bulk).not.toHaveBeenCalled();
      expect(result).toEqual({ attempted: 0, docs: [], errors: [] });
    });

    it('throws and logs when the underlying bulk call fails', async () => {
      const error = new Error('Elasticsearch connection failed');
      mockEsClient.bulk.mockRejectedValue(error);

      await expect(
        storageService.bulkIndexDocsAcrossIndices({
          docs: [{ index: '.rule-events', doc: mockDocs[0] }],
        })
      ).rejects.toThrow('Elasticsearch connection failed');

      expect(mockLogger.error).toHaveBeenCalled();
    });
  });
});
