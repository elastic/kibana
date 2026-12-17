/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { readFailureStoreErrors } from './read_failure_store_errors';

const window = { start: '2026-12-15T10:00:00.000Z', end: '2026-12-15T10:15:00.000Z' };

const bucket = (type: string, documents: number, message?: string) => ({
  key: type,
  doc_count: documents,
  newest: { hits: { hits: message ? [{ _source: { error: { message } } }] : [] } },
});

const read = (search: jest.Mock, dataStreams: string[]) =>
  readFailureStoreErrors({
    esClient: { search } as unknown as ElasticsearchClient,
    dataStreams,
    window,
    logger: loggingSystemMock.createLogger(),
  });

describe('readFailureStoreErrors', () => {
  it('reads the error types of each failure store in the window, with one shortened message', async () => {
    const search = jest.fn().mockResolvedValue({
      aggregations: {
        types: {
          buckets: [
            bucket(
              'document_parsing_exception',
              40,
              `failed to parse field [a] ${'x'.repeat(400)}`
            ),
            bucket('illegal_argument_exception', 2),
          ],
        },
      },
    });

    const errors = await read(search, ['logs-web.otel-default']);

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'logs-web.otel-default::failures',
        query: { range: { '@timestamp': { gte: window.start, lt: window.end } } },
      })
    );
    const [parsing, argument] = errors['logs-web.otel-default'];
    expect(parsing).toMatchObject({ type: 'document_parsing_exception', documents: 40 });
    expect(parsing.example).toHaveLength(301);
    expect(argument).toEqual({ type: 'illegal_argument_exception', documents: 2 });
  });

  it('leaves out a failure store that cannot be read, and a name that is not one data stream', async () => {
    const search = jest.fn().mockRejectedValue(new Error('security_exception'));

    await expect(read(search, ['logs-web.otel-default', 'logs-*', 'a,b'])).resolves.toEqual({});
    expect(search).toHaveBeenCalledTimes(1);
  });
});
