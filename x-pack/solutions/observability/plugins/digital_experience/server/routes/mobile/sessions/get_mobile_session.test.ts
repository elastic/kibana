/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { LOCAL_INDICES } from '../../../../common/indices';
import { MOBILE_FIELDS, RESULT_COLUMNS } from '../../../../common/mobile/fields';
import * as esqlLib from '../../../lib/esql';
import * as backendSpansLib from '../../../lib/otel/backend_spans';
import { getMobileSession } from './get_mobile_session';

const logger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
} as unknown as Logger;

describe('getMobileSession', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns null when the session summary does not exist', async () => {
    const client = {
      search: jest.fn().mockResolvedValue({ hits: { hits: [] } }),
    } as unknown as ElasticsearchClient;
    const esClient = {} as unknown as TracedElasticsearchClient;

    const result = await getMobileSession({
      client,
      esClient,
      serviceName: 'shop-ios',
      sessionId: 'missing-id',
      indices: LOCAL_INDICES,
      getBackendIndices: async () => 'traces-*',
      logger,
      isPartial: false,
    });

    expect(result).toBeNull();
  });

  it('returns chronological timeline events, delayed crash counts, and backend trace metadata', async () => {
    const client = {
      search: jest.fn().mockResolvedValue({
        hits: {
          hits: [
            {
              _index: 'digital-experience-sessions-mobile-1-2026-w46',
              _source: {
                session: { id: 'sess-1' },
                service: { name: 'shop-ios' },
                start_time: '2026-11-10T10:00:00.000Z',
                end_time: '2026-11-10T10:02:00.000Z',
                duration_ms: 120_000,
                crash_count: 1,
                http_request_count: 1,
                http_failed_request_count: 1,
              },
            },
          ],
        },
      }),
    } as unknown as ElasticsearchClient;
    const esClient = {} as unknown as TracedElasticsearchClient;

    jest.spyOn(esqlLib, 'runEsql').mockResolvedValue([
      {
        event_time: '2026-11-10T10:00:10.000Z',
        [RESULT_COLUMNS.eventKind]: 'screen',
        [RESULT_COLUMNS.name]: 'Checkout',
        [RESULT_COLUMNS.page]: 'Checkout',
        [RESULT_COLUMNS.durationMs]: 220,
        failed: false,
      },
      {
        event_time: '2026-11-10T10:00:30.000Z',
        [RESULT_COLUMNS.eventKind]: 'request',
        [RESULT_COLUMNS.name]: 'POST',
        [RESULT_COLUMNS.page]: 'Checkout',
        [RESULT_COLUMNS.detail]: 'https://api.example.com/pay',
        [MOBILE_FIELDS.traceId]: 'trace-abc',
        [MOBILE_FIELDS.spanId]: 'span-1',
        [RESULT_COLUMNS.statusCode]: 503,
        [RESULT_COLUMNS.durationMs]: 1450,
        failed: true,
      },
      {
        event_time: '2026-11-10T10:01:00.000Z',
        [RESULT_COLUMNS.reportedAt]: '2026-11-10T14:00:00.000Z',
        [RESULT_COLUMNS.eventKind]: 'crash',
        [RESULT_COLUMNS.name]: 'NSInvalidArgumentException',
        [RESULT_COLUMNS.page]: 'Checkout',
        [RESULT_COLUMNS.detail]: 'Unexpected nil',
        [RESULT_COLUMNS.stacktrace]: 'frame 0\nframe 1',
        failed: true,
      },
    ]);

    jest
      .spyOn(backendSpansLib, 'getBackendTracesOfRequests')
      .mockResolvedValue(
        new Map([
          ['trace-abc', { spanCount: 4, openableInApm: true, traceIndices: 'traces-apm-*' }],
        ])
      );

    const result = await getMobileSession({
      client,
      esClient,
      serviceName: 'shop-ios',
      sessionId: 'SESS-1',
      indices: LOCAL_INDICES,
      getBackendIndices: async () => 'traces-*',
      logger,
      isPartial: false,
    });

    expect(result).not.toBeNull();
    expect(result?.eventsTruncated).toBe(false);
    expect(result?.delayedCrashCount).toBe(1);
    expect(result?.counts).toEqual({
      crash: 1,
      freeze: 0,
      error: 0,
      request: 1,
      screen: 1,
      tap: 0,
      log: 0,
    });
    expect(result?.events[1]).toEqual(
      expect.objectContaining({
        kind: 'request',
        offsetMs: 30_000,
        statusCode: 503,
        failed: true,
        backendSpanCount: 4,
        openableInApm: true,
        traceIndices: 'traces-apm-*',
      })
    );
    expect(result?.events[2]).toEqual(
      expect.objectContaining({
        kind: 'crash',
        offsetMs: 60_000,
        reportedAt: '2026-11-10T14:00:00.000Z',
        stacktrace: 'frame 0\nframe 1',
      })
    );
  });
});
