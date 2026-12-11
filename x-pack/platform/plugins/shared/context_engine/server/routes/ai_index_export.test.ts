/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { gunzipSync } from 'zlib';
import type { IRouter, RequestHandler } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { AI_INDEX_EXPORT_PATH } from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import type { AiIndexDataReadServiceApi } from '../ai_indices/data_read_service';
import { AiIndexNotFoundError, AiIndexNotReadableError } from '../ai_indices/errors';
import type { AiIndexExportItem } from '../ai_indices/export';
import { registerAiIndexExportRoute } from './ai_index_export';

describe('AI index export route', () => {
  let readService: jest.Mocked<Pick<AiIndexDataReadServiceApi, 'export'>>;
  let analyticsService: { reportAiIndexExport: jest.Mock };
  let handler: RequestHandler;
  let config: { path: string; access: string; security: unknown };
  let enabled: boolean;

  async function* yielding(items: AiIndexExportItem[]): AsyncGenerator<AiIndexExportItem> {
    yield* items;
  }

  const call = async (query: Record<string, string> = {}) => {
    const response = httpServerMock.createResponseFactory();
    const ctx = {
      core: Promise.resolve({
        uiSettings: { client: { get: async () => enabled } },
        elasticsearch: { client: { asCurrentUser: {} } },
      }),
    };
    await handler(
      ctx as unknown as Parameters<RequestHandler>[0],
      httpServerMock.createKibanaRequest({ params: { aiIndexId: 'flights' }, query }),
      response
    );
    return response;
  };

  beforeEach(() => {
    enabled = true;
    readService = {
      export: jest.fn().mockResolvedValue({
        asOf: '2026-12-08T09:00:00.000Z',
        items: yielding([{ id: 'a', content: 'First' }]),
        managed: false,
      }),
    };
    analyticsService = { reportAiIndexExport: jest.fn() };
    registerAiIndexExportRoute({
      router: {
        versioned: {
          get: (routeConfig: typeof config) => ({
            addVersion: (_: unknown, routeHandler: RequestHandler) => {
              config = routeConfig;
              handler = routeHandler;
            },
          }),
        },
      } as unknown as IRouter,
      logger: loggingSystemMock.createLogger(),
      getAiIndexDataReadService: () => readService as unknown as AiIndexDataReadServiceApi,
      analyticsService,
    });
  });

  it('is an internal route that needs the read privilege', () => {
    expect(AI_INDEX_EXPORT_PATH).toBe('/internal/context_engine/ai_index/{aiIndexId}/_export');
    expect(config).toMatchObject({
      path: AI_INDEX_EXPORT_PATH,
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
  });

  it('answers with the AI index as a gzip file', async () => {
    const response = await call({ user_id: 'u-1' });

    expect(readService.export).toHaveBeenCalledWith('flights', { userId: 'u-1' });
    const [{ body, headers }] = response.ok.mock.calls[0] as [
      { body: NodeJS.ReadableStream; headers: Record<string, string> },
    ];
    expect(headers).toEqual({
      'content-type': 'application/gzip',
      'content-disposition': 'attachment; filename="flights.ndjson.gz"',
    });
    const chunks: Buffer[] = [];
    for await (const chunk of body) {
      chunks.push(chunk as Buffer);
    }
    const lines = gunzipSync(Buffer.concat(chunks)).toString('utf8').trimEnd().split('\n');
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { snapshot: { ai_index: 'flights', as_of: '2026-12-08T09:00:00.000Z' } },
      { id: 'a', content: 'First' },
      { end: { items: 1 } },
    ]);

    // The export is reported once the whole file has been read, not when the route answers.
    await new Promise((resolve) => setImmediate(resolve));
    expect(analyticsService.reportAiIndexExport.mock.calls).toEqual([
      [
        {
          aiIndexId: 'flights',
          managed: false,
          outcome: 'success',
          totalMs: expect.any(Number),
          itemsWritten: 1,
          bytesWritten: Buffer.concat(chunks).length,
        },
      ],
    ]);
  });

  it('reports nothing until the response has been read', async () => {
    await call();

    expect(analyticsService.reportAiIndexExport).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown AI index and 403 for one the caller cannot read', async () => {
    readService.export.mockRejectedValueOnce(new AiIndexNotFoundError('flights'));
    expect((await call()).notFound).toHaveBeenCalled();

    readService.export.mockRejectedValueOnce(new AiIndexNotReadableError('flights'));
    expect((await call()).forbidden).toHaveBeenCalled();

    expect(analyticsService.reportAiIndexExport.mock.calls).toEqual([
      [
        {
          aiIndexId: 'flights',
          outcome: 'failure',
          errorType: 'AiIndexNotFoundError',
          totalMs: expect.any(Number),
        },
      ],
      [
        {
          aiIndexId: 'flights',
          outcome: 'failure',
          errorType: 'AiIndexNotReadableError',
          totalMs: expect.any(Number),
        },
      ],
    ]);
  });

  it('answers 404 while Context Engine is turned off', async () => {
    enabled = false;
    expect((await call()).notFound).toHaveBeenCalled();
    expect(readService.export).not.toHaveBeenCalled();
    expect(analyticsService.reportAiIndexExport).not.toHaveBeenCalled();
  });
});
