/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import { Subject } from 'rxjs';
import { SavedObjectsErrorHelpers, type IRouter } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { registerDataStreamRoutes } from './data_stream_routes';
import type { AutomaticImportPluginRequestHandlerContext } from '../types';
import {
  APPLY_DATA_STREAM_EDITS_MAX_REQUEST_BYTES,
  UPLOAD_SAMPLES_MAX_REQUEST_BYTES,
} from '../../common';
import { InvalidFieldTypeChangeError } from '../errors';

describe('Data stream routes - upload samples', () => {
  const uploadPath =
    '/api/automatic_import/integrations/{integration_id}/data_streams/{data_stream_id}/upload';
  let routeHandler: (
    context: AutomaticImportPluginRequestHandlerContext,
    request: unknown,
    response: unknown
  ) => Promise<unknown>;
  let mockAddSamplesToDataStream: jest.Mock;
  let mockEsSearch: jest.Mock;
  let mockGetCurrentUser: jest.Mock;
  let mockResponse: { ok: jest.Mock; badRequest: jest.Mock };
  let capturedUploadRouteConfig: { path: string; options?: { body?: { maxBytes?: number } } };
  let capturedEditsRouteConfig: { path: string; options?: { body?: { maxBytes?: number } } };

  const createMockContext = (): AutomaticImportPluginRequestHandlerContext =>
    ({
      automaticImport: Promise.resolve({
        automaticImportService: {
          addSamplesToDataStream: mockAddSamplesToDataStream,
        },
        getCurrentUser: mockGetCurrentUser,
        esClient: { search: mockEsSearch },
        isAvailable: () => true,
      }),
    }) as unknown as AutomaticImportPluginRequestHandlerContext;

  beforeEach(() => {
    mockAddSamplesToDataStream = jest.fn().mockResolvedValue({ items: [], errors: false });
    mockEsSearch = jest.fn();
    mockGetCurrentUser = jest.fn().mockResolvedValue({ username: 'test-user' });
    mockResponse = {
      ok: jest.fn().mockReturnValue({}),
      badRequest: jest.fn().mockReturnValue({}),
    };

    const routeHandlers: Record<string, { handler: typeof routeHandler }> = {};

    const mockRouter = {
      versioned: {
        post: jest
          .fn()
          .mockImplementation(
            (config: { path: string; options?: { body?: { maxBytes?: number } } }) => {
              if (config.path === uploadPath) {
                capturedUploadRouteConfig = config;
              }
              return {
                addVersion: jest
                  .fn()
                  .mockImplementation((_versionConfig: unknown, handler: typeof routeHandler) => {
                    routeHandlers[`POST:${config.path}`] = { handler };
                    return { addVersion: jest.fn() };
                  }),
              };
            }
          ),
        delete: jest.fn().mockReturnValue({ addVersion: jest.fn() }),
        patch: jest.fn().mockReturnValue({ addVersion: jest.fn() }),
        get: jest.fn().mockReturnValue({ addVersion: jest.fn() }),
        put: jest
          .fn()
          .mockImplementation(
            (config: { path: string; options?: { body?: { maxBytes?: number } } }) => {
              if (config.path.endsWith('/edits')) {
                capturedEditsRouteConfig = config;
              }
              return { addVersion: jest.fn() };
            }
          ),
      },
    };

    registerDataStreamRoutes(
      mockRouter as unknown as IRouter<AutomaticImportPluginRequestHandlerContext>,
      loggingSystemMock.create().get()
    );
    routeHandler = routeHandlers[`POST:${uploadPath}`]?.handler;
    expect(routeHandler).toBeDefined();
  });

  it('raises the upload route body limit above the default 1MB Kibana maxPayload', () => {
    expect(capturedUploadRouteConfig.options?.body?.maxBytes).toBe(
      UPLOAD_SAMPLES_MAX_REQUEST_BYTES
    );
  });

  it('raises the edits route body limit so the largest accepted request reaches validation', () => {
    expect(capturedEditsRouteConfig.options?.body?.maxBytes).toBe(
      APPLY_DATA_STREAM_EDITS_MAX_REQUEST_BYTES
    );
  });

  describe('when body has samples (file upload)', () => {
    it('calls addSamplesToDataStream with provided samples and originalSource', async () => {
      const request = {
        params: { integration_id: 'int_1', data_stream_id: 'ds_1' },
        body: {
          samples: ['line1', 'line2'],
          originalSource: { sourceType: 'file' as const, sourceValue: 'app.log' },
        },
      };

      await routeHandler!(createMockContext(), request, mockResponse);

      expect(mockEsSearch).not.toHaveBeenCalled();
      expect(mockAddSamplesToDataStream).toHaveBeenCalledTimes(1);
      expect(mockAddSamplesToDataStream).toHaveBeenCalledWith(
        expect.objectContaining({
          integrationId: 'int_1',
          dataStreamId: 'ds_1',
          rawSamples: ['line1', 'line2'],
          originalSource: { sourceType: 'file', sourceValue: 'app.log' },
          createdBy: 'test-user',
        })
      );
      expect(mockResponse.ok).toHaveBeenCalled();
      expect(mockResponse.badRequest).not.toHaveBeenCalled();
    });

    it.each([
      [
        'binary content',
        ['\u0000\u0000JFIF\u0000\u0000\u0000\u0001'],
        'Samples appear to contain binary data, not text logs.',
      ],
      [
        'a script starting with a shebang',
        ['#!/usr/bin/env python', 'import os'],
        'Samples appear to be a script or source code, not logs.',
      ],
      ['only blank samples', ['', '   '], 'Samples do not contain any log lines.'],
    ])('returns badRequest for %s', async (_name, samples, message) => {
      const request = {
        params: { integration_id: 'int_1', data_stream_id: 'ds_1' },
        body: {
          samples,
          originalSource: { sourceType: 'file' as const, sourceValue: 'app.log' },
        },
      };

      await routeHandler!(createMockContext(), request, mockResponse);

      expect(mockAddSamplesToDataStream).not.toHaveBeenCalled();
      expect(mockResponse.badRequest).toHaveBeenCalledWith({ body: message });
      expect(mockResponse.ok).not.toHaveBeenCalled();
    });
  });

  describe('when body has sourceIndex (index-based sampling)', () => {
    it('searches the index for event.original and calls addSamplesToDataStream with extracted samples', async () => {
      mockEsSearch.mockResolvedValue({
        hits: {
          hits: [
            { _source: { event: { original: 'log line one' } } },
            { _source: { event: { original: 'log line two' } } },
          ],
        },
      });

      const request = {
        params: { integration_id: 'int_1', data_stream_id: 'ds_1' },
        body: {
          sourceIndex: 'logs-*',
          originalSource: { sourceType: 'index' as const, sourceValue: 'logs-*' },
        },
      };

      await routeHandler!(createMockContext(), request, mockResponse);

      expect(mockEsSearch).toHaveBeenCalledTimes(1);
      expect(mockEsSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          index: 'logs-*',
          size: 100,
          _source: ['event.original'],
          query: {
            function_score: {
              query: { exists: { field: 'event.original' } },
              functions: [{ random_score: {} }],
            },
          },
        })
      );
      expect(mockAddSamplesToDataStream).toHaveBeenCalledTimes(1);
      expect(mockAddSamplesToDataStream).toHaveBeenCalledWith(
        expect.objectContaining({
          integrationId: 'int_1',
          dataStreamId: 'ds_1',
          rawSamples: ['log line one', 'log line two'],
          originalSource: { sourceType: 'index', sourceValue: 'logs-*' },
          createdBy: 'test-user',
        })
      );
      expect(mockResponse.ok).toHaveBeenCalled();
      expect(mockResponse.badRequest).not.toHaveBeenCalled();
    });

    it('rejects sourceIndex starting with a dot (system indices)', async () => {
      const request = {
        params: { integration_id: 'int_1', data_stream_id: 'ds_1' },
        body: {
          sourceIndex: '.kibana_task_manager',
          originalSource: { sourceType: 'index' as const, sourceValue: '.kibana_task_manager' },
        },
      };

      await routeHandler!(createMockContext(), request, mockResponse);

      expect(mockEsSearch).not.toHaveBeenCalled();
      expect(mockAddSamplesToDataStream).not.toHaveBeenCalled();
      expect(mockResponse.badRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          body: 'Reading from system indices is not allowed.',
        })
      );
      expect(mockResponse.ok).not.toHaveBeenCalled();
    });

    it('returns badRequest when index has no documents with event.original', async () => {
      mockEsSearch.mockResolvedValue({ hits: { hits: [] } });

      const request = {
        params: { integration_id: 'int_1', data_stream_id: 'ds_1' },
        body: {
          sourceIndex: 'empty-index',
          originalSource: { sourceType: 'index' as const, sourceValue: 'empty-index' },
        },
      };

      await routeHandler!(createMockContext(), request, mockResponse);

      expect(mockEsSearch).toHaveBeenCalledTimes(1);
      expect(mockAddSamplesToDataStream).not.toHaveBeenCalled();
      expect(mockResponse.badRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          body: 'No documents with event.original found in the specified index.',
        })
      );
      expect(mockResponse.ok).not.toHaveBeenCalled();
    });

    it('filters out hits without event.original or with empty string', async () => {
      mockEsSearch.mockResolvedValue({
        hits: {
          hits: [
            { _source: { event: { original: 'valid' } } },
            { _source: {} },
            { _source: { event: {} } },
            { _source: { event: { original: '' } } },
          ],
        },
      });

      const request = {
        params: { integration_id: 'int_1', data_stream_id: 'ds_1' },
        body: {
          sourceIndex: 'logs-*',
          originalSource: { sourceType: 'index' as const, sourceValue: 'logs-*' },
        },
      };

      await routeHandler!(createMockContext(), request, mockResponse);

      expect(mockAddSamplesToDataStream).toHaveBeenCalledWith(
        expect.objectContaining({
          rawSamples: ['valid'],
          createdBy: 'test-user',
        })
      );
      expect(mockResponse.ok).toHaveBeenCalled();
    });
  });
});

describe('Data stream routes - apply edits', () => {
  const editsPath =
    '/api/automatic_import/integrations/{integration_id}/data_streams/{data_stream_id}/edits';
  let routeHandler: (
    context: AutomaticImportPluginRequestHandlerContext,
    request: unknown,
    response: unknown
  ) => Promise<unknown>;
  interface RouteConfig {
    path: string;
    security?: { authz?: { requiredPrivileges?: string[] } };
  }
  let routeConfig: RouteConfig;
  let mockApplyDataStreamEdits: jest.Mock;
  let mockResponse: { ok: jest.Mock; custom: jest.Mock };

  const aborted$ = new Subject<void>();
  let editsLogger: ReturnType<ReturnType<typeof loggingSystemMock.create>['get']>;
  const request = {
    headers: { 'x-session-id': 'session-1' },
    events: { aborted$ },
    params: { integration_id: 'int_1', data_stream_id: 'ds_1' },
    body: {
      ingest_pipeline: { processors: [] },
      changes: [{ name: 'port', type: 'long' }],
      version: 'WzEsMV0=',
    },
  };

  const createMockContext = (): AutomaticImportPluginRequestHandlerContext =>
    ({
      automaticImport: Promise.resolve({
        automaticImportService: { applyDataStreamEdits: mockApplyDataStreamEdits },
        esClient: {},
        fieldsMetadataClient: {},
        isAvailable: () => true,
      }),
    }) as unknown as AutomaticImportPluginRequestHandlerContext;

  beforeEach(() => {
    mockApplyDataStreamEdits = jest.fn();
    mockResponse = {
      ok: jest.fn().mockReturnValue({}),
      custom: jest.fn().mockReturnValue({}),
    };

    const noopRoute = jest.fn().mockReturnValue({ addVersion: jest.fn() });
    const mockRouter = {
      versioned: {
        post: noopRoute,
        delete: noopRoute,
        patch: noopRoute,
        get: noopRoute,
        put: jest.fn().mockImplementation((config: RouteConfig) => ({
          addVersion: jest
            .fn()
            .mockImplementation((_versionConfig: unknown, handler: typeof routeHandler) => {
              if (config.path === editsPath) {
                routeConfig = config;
                routeHandler = handler;
              }
            }),
        })),
      },
    };

    editsLogger = loggingSystemMock.create().get();
    registerDataStreamRoutes(
      mockRouter as unknown as IRouter<AutomaticImportPluginRequestHandlerContext>,
      editsLogger
    );
    expect(routeHandler).toBeDefined();
  });

  it('logs a cancelled preview at debug level, not as an error', async () => {
    mockApplyDataStreamEdits.mockImplementation(async () => {
      aborted$.next();
      throw new Error('Request aborted');
    });

    await routeHandler(
      createMockContext(),
      { ...request, body: { ...request.body, dry_run: true } },
      mockResponse
    );

    expect(editsLogger.error).not.toHaveBeenCalled();
    expect(editsLogger.debug).toHaveBeenCalled();
    expect(mockResponse.custom).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 499 }));
  });

  it('requires the manage privilege', () => {
    expect(routeConfig.security?.authz?.requiredPrivileges).toEqual(['manage_automatic_import']);
  });

  it('returns the service result, including field failures, with 200', async () => {
    const failure = {
      status: 'failure',
      field_errors: [
        { name: 'port', issue: 'out_of_range', failing_documents: 1, total_documents: 2 },
      ],
    };
    mockApplyDataStreamEdits.mockResolvedValue(failure);

    await routeHandler(createMockContext(), request, mockResponse);

    expect(mockApplyDataStreamEdits).toHaveBeenCalledWith(
      expect.objectContaining({
        integrationId: 'int_1',
        dataStreamId: 'ds_1',
        ingestPipeline: { processors: [] },
        changes: [{ name: 'port', type: 'long' }],
        version: 'WzEsMV0=',
        dryRun: false,
        acknowledgeBreakingChanges: false,
        sessionId: 'session-1',
      })
    );
    expect(mockResponse.ok).toHaveBeenCalledWith({ body: failure });
  });

  it('caps the session ID header and ignores a missing one', async () => {
    mockApplyDataStreamEdits.mockResolvedValue({ status: 'saved' });

    await routeHandler(
      createMockContext(),
      { ...request, headers: { 'x-session-id': 'x'.repeat(100) } },
      mockResponse
    );
    await routeHandler(createMockContext(), { ...request, headers: {} }, mockResponse);

    expect(mockApplyDataStreamEdits.mock.calls.map(([params]) => params.sessionId)).toEqual([
      'x'.repeat(64),
      undefined,
    ]);
  });

  it('passes acknowledge_breaking_changes through', async () => {
    mockApplyDataStreamEdits.mockResolvedValue({ status: 'saved' });

    await routeHandler(
      createMockContext(),
      { ...request, body: { ...request.body, acknowledge_breaking_changes: true } },
      mockResponse
    );

    expect(mockApplyDataStreamEdits).toHaveBeenCalledWith(
      expect.objectContaining({ acknowledgeBreakingChanges: true })
    );
  });

  it('aborts the preview work when the browser cancels a dry run', async () => {
    mockApplyDataStreamEdits.mockResolvedValue({ status: 'preview' });

    await routeHandler(
      createMockContext(),
      { ...request, body: { ...request.body, dry_run: true } },
      mockResponse
    );
    const [[{ abortSignal }]] = mockApplyDataStreamEdits.mock.calls;
    expect(abortSignal.aborted).toBe(false);

    aborted$.next();

    expect(abortSignal.aborted).toBe(true);
  });

  it('defaults changes to none and passes dry_run through', async () => {
    mockApplyDataStreamEdits.mockResolvedValue({ status: 'preview' });

    await routeHandler(
      createMockContext(),
      {
        ...request,
        body: { ingest_pipeline: '{"processors":[]}', version: 'WzEsMV0=', dry_run: true },
      },
      mockResponse
    );

    expect(mockApplyDataStreamEdits).toHaveBeenCalledWith(
      expect.objectContaining({ changes: [], dryRun: true })
    );
  });

  it('returns 409 when the saved object version is stale', async () => {
    mockApplyDataStreamEdits.mockRejectedValue(
      SavedObjectsErrorHelpers.createConflictError('automatic-import-data-stream', 'ds_1')
    );

    await routeHandler(createMockContext(), request, mockResponse);

    expect(mockResponse.custom).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409 }));
  });

  it('returns 400 for invalid changes', async () => {
    mockApplyDataStreamEdits.mockRejectedValue(new InvalidFieldTypeChangeError('ecs'));

    await routeHandler(createMockContext(), request, mockResponse);

    expect(mockResponse.custom).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });

  it('returns 400 with the reason for invalid pipelines', async () => {
    mockApplyDataStreamEdits.mockRejectedValue(
      new Error('Invalid ingest pipeline: unknown processor type [nope]')
    );

    await routeHandler(createMockContext(), request, mockResponse);

    const [[{ statusCode, body }]] = mockResponse.custom.mock.calls;
    expect(statusCode).toBe(400);
    expect(JSON.parse(body.toString()).message).toBe(
      'Invalid ingest pipeline: unknown processor type [nope]'
    );
  });

  it('returns 403 when Elasticsearch denies pipeline or mapping simulation', async () => {
    mockApplyDataStreamEdits.mockRejectedValue(
      new Error('security_exception: action is unauthorized for user')
    );

    await routeHandler(createMockContext(), request, mockResponse);

    expect(mockResponse.custom).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });
});
