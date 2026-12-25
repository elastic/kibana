/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { getSampleDocumentsEsql } from '@kbn/ai-tools';
import type { AnalysisTarget } from '../../../shared/analysis_target';
import { errorLogsGenerator } from './error_logs';

jest.mock('@kbn/ai-tools', () => ({
  ...jest.requireActual('@kbn/ai-tools'),
  getSampleDocumentsEsql: jest.fn(),
}));

const getSampleDocumentsEsqlMock = jest.mocked(getSampleDocumentsEsql);

const target: AnalysisTarget = {
  id: 'logs.test-default',
  name: 'logs.test-default',
  sources: ['logs.test-default', 'logs.test-default.*'],
  samplingSource: 'logs.test-default',
};
const query = jest.fn();
const esClient = { esql: { query } } as unknown as ElasticsearchClient;
const logger = {
  isLevelEnabled: () => false,
  debug: jest.fn(),
  trace: jest.fn(),
  warn: jest.fn(),
} as unknown as Logger;
const signal = new AbortController().signal;
const options = { target, start: 100, end: 200, esClient, logger, signal };
const levels =
  'ERROR OR ERROR2 OR ERROR3 OR ERROR4 OR Error OR Error2 OR Error3 OR Error4 OR error OR error2 OR error3 OR error4 OR ' +
  'FATAL OR FATAL2 OR FATAL3 OR FATAL4 OR Fatal OR Fatal2 OR Fatal3 OR Fatal4 OR fatal OR fatal2 OR fatal3 OR fatal4';
const levelKql = `log.level:(${levels}) OR severity_text:(${levels}) OR severity_number >= 17`;
const kql = `${levelKql} OR message:error OR message:exception OR body.text:error OR body.text:exception`;

const response = (names: string[], values: unknown[][]) => ({
  body: { columns: names.map((name) => ({ name, type: 'keyword' })), values },
});
const schema = (...fields: string[]) => ({
  columns: fields.map((name) => ({ name, type: 'text' })),
  values: [],
});
const count = (total: number) => response(['total'], [[total]]);
const patterns = (rows: unknown[][]) =>
  response(['count', 'sample', 'pattern', 'sample_time'], rows);

describe('errorLogsGenerator', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    query.mockReset().mockResolvedValue(schema());
  });

  it('samples errors without a text field', async () => {
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({
      hits: [
        {
          _index: '',
          _id: 'doc-1',
          _source: {
            log: { level: 'error' },
            message: 'exception thrown',
          },
        },
      ],
      total: 1,
    });

    const result = await errorLogsGenerator.generate({
      target,
      start: 100,
      end: 200,
      esClient,
      logger,
      signal,
    });

    expect(getSampleDocumentsEsqlMock).toHaveBeenCalledWith(
      expect.objectContaining({
        esClient,
        index: target.samplingSource,
        start: 100,
        end: 200,
        sampleSize: 25,
        kql,
        abortSignal: signal,
      })
    );
    expect(result).toEqual({
      samples: [{ 'log.level': 'error', message: 'exception thrown' }],
    });
  });

  it('matches each representative when view rows share a timestamp and message', async () => {
    const ts = '1970-01-01T00:00:00.150Z';
    const later = '1970-01-01T00:00:00.190Z';
    query
      .mockResolvedValueOnce(schema('message', 'exception.message'))
      .mockResolvedValueOnce(count(170))
      .mockResolvedValueOnce(
        patterns([
          [100, 'error 1', 'error', ts],
          [25, 'error 2', 'error', later],
          [20, 'error 1', 'other', later],
          [10, 'z', 'z', later],
          [10, 'a', 'a', ts],
          [1, 'extra', 'extra', ts],
        ])
      )
      .mockResolvedValueOnce(count(30))
      .mockResolvedValueOnce(
        patterns([
          [15, 'timeout', 'timeout', ts],
          [12, 'denied', 'denied', ts],
          [3, 'crash', 'crash', ts],
        ])
      )
      .mockResolvedValueOnce(
        response(
          ['@timestamp', 'message', 'exception.message'],
          [
            [ts, 'error 1', 'timeout'],
            [ts, 'error 1', 'timeout'],
            [ts, 'error 1', 'denied'],
            [ts, 'a', null],
            [later, 'z', null],
            [ts, 'error 1', 'crash'],
            [ts, 'extra', null],
          ]
        )
      );

    const result = await errorLogsGenerator.generate({
      ...options,
      target: { ...target, samplingSource: '$.logs' },
    });
    expect(getSampleDocumentsEsqlMock).not.toHaveBeenCalled();
    for (const [params, request] of query.mock.calls.slice(1)) {
      expect(params.query).toContain(`WHERE KQL("${kql}")`);
      expect(params.query).not.toContain('METADATA');
      expect(request.signal).toBe(signal);
    }
    expect(query.mock.calls[1][0].query).toContain(
      'WHERE message IS NOT NULL | STATS total = COUNT(*)'
    );
    expect(query.mock.calls[3][0].query).toContain(
      'WHERE exception.message IS NOT NULL | STATS total = COUNT(*)'
    );
    const fetch = query.mock.calls[5][0].query;
    expect(fetch).toContain(`@timestamp IN ("${ts}", "${later}")`);
    expect(fetch).toContain('MV_EXPAND _ns_rank');
    expect(fetch).toContain(
      `_ns_rank == 1, @timestamp == "${ts}" AND MV_CONTAINS(exception.message::KEYWORD, "timeout")`
    );
    expect(fetch).toContain(
      `_ns_rank == 4, @timestamp == "${later}" AND MV_CONTAINS(message::KEYWORD, "z")`
    );
    expect(fetch).not.toContain('"error 2"');
    expect(fetch).toContain('LIMIT 1 BY _ns_rank | SORT _ns_rank ASC');
    expect(result).toEqual({
      samples: [
        { '@timestamp': ts, message: 'error 1', 'exception.message': 'timeout' },
        { '@timestamp': ts, message: 'error 1', 'exception.message': 'denied' },
        { '@timestamp': ts, message: 'a' },
        { '@timestamp': later, message: 'z' },
        { '@timestamp': ts, message: 'error 1', 'exception.message': 'crash' },
      ],
    });
  });

  it('skips a body field that only repeats its alias', async () => {
    query
      .mockResolvedValueOnce(schema('message', 'body.text'))
      .mockResolvedValueOnce(count(1))
      .mockResolvedValueOnce(count(0))
      .mockResolvedValueOnce(patterns([[1, 'disk full', 'disk full', '1970-01-01T00:00:00.150Z']]))
      .mockResolvedValueOnce(response(['_id', '_source'], [['id', { message: 'disk full' }]]));
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({ hits: [], total: 0 });

    expect(await errorLogsGenerator.generate(options)).toEqual({
      samples: [{ message: 'disk full' }],
    });
    const queries = query.mock.calls.map(([params]) => params.query);
    expect(queries[2]).toContain(
      `WHERE KQL("(${kql}) AND NOT message:*") | WHERE body.text IS NOT NULL`
    );
    expect(queries).not.toContainEqual(expect.stringContaining('CATEGORIZE(body.text'));
  });

  it.each([
    { name: 'skips details at 80% with five samples', top: 80, last: 'crash', details: false },
    { name: 'checks details above 80%', top: 81, last: 'crash', details: true },
    {
      name: 'checks details after deduplication leaves four samples',
      top: 80,
      last: 'timeout',
      details: true,
    },
  ])('$name', async ({ top, last, details }) => {
    const ts = '1970-01-01T00:00:00.150Z';
    query
      .mockResolvedValueOnce(schema('message', 'exception.message'))
      .mockResolvedValueOnce(count(100))
      .mockResolvedValueOnce(
        patterns([
          [top, 'failed', 'failed', ts],
          [5, 'denied', 'denied', ts],
          [5, 'timeout', 'timeout', ts],
          [5, 'disconnected', 'disconnected', ts],
          [100 - top - 15, last, 'crash', ts],
        ])
      );
    if (details) {
      query.mockResolvedValueOnce(count(0));
    }
    query.mockResolvedValueOnce(response(['_id', '_source'], []));
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({ hits: [], total: 0 });

    await errorLogsGenerator.generate(options);
    expect(
      query.mock.calls.some(([{ query: esql }]) =>
        esql.includes('WHERE exception.message IS NOT NULL')
      )
    ).toBe(details);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('matches an oversized message by its prefix', async () => {
    const prefix = 'stack frame '.repeat(100);
    query
      .mockResolvedValueOnce(schema('message'))
      .mockResolvedValueOnce(count(1))
      .mockResolvedValueOnce(patterns([[1, prefix, 'stack frame', '1970-01-01T00:00:00.150Z']]))
      .mockResolvedValueOnce(response(['_id', '_source'], [['id', { message: `${prefix}tail` }]]));
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({ hits: [], total: 0 });

    expect(await errorLogsGenerator.generate(options)).toEqual({
      samples: [{ message: `${prefix}tail` }],
    });
    const fetch = query.mock.calls[3][0].query;
    expect(fetch).toContain(`STARTS_WITH(message::KEYWORD, "${prefix}")`);
    expect(fetch).not.toContain('MV_CONTAINS');
  });

  it('samples exceptions without a log body', async () => {
    const ts = '1970-01-01T00:00:00.150Z';
    const doc = { 'attributes.exception.message': 'disk full' };
    query
      .mockResolvedValueOnce(schema('attributes.exception.message'))
      .mockResolvedValueOnce(count(1))
      .mockResolvedValueOnce(patterns([[1, 'disk full', 'disk full', ts]]))
      .mockResolvedValueOnce(response(['_id', '_source'], [['id', doc]]));
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({ hits: [], total: 0 });

    expect(await errorLogsGenerator.generate(options)).toEqual({ samples: [doc] });
  });

  it('keeps distinct exceptions behind a shared log and error message', async () => {
    const ts = '1970-01-01T00:00:00.150Z';
    const fields = [
      ['message', 'text', 3, 'failed'],
      ['error.message', 'text', 2, 'request failed'],
      ['exception.message', 'text', 1, 'disk full'],
      ['attributes.error.message', 'keyword', 1, 'quota exceeded'],
      ['attributes.exception.message', 'keyword', 1, 'connection refused'],
    ] as const;
    query.mockResolvedValueOnce({
      columns: fields.map(([name, type]) => ({ name, type })),
      values: [],
    });
    for (const stage of [fields.slice(0, 1), fields.slice(1)]) {
      for (const [, , total] of stage) {
        query.mockResolvedValueOnce(count(total));
      }
      for (const [, , total, sample] of stage) {
        query.mockResolvedValueOnce(patterns([[total, sample, sample, ts]]));
      }
    }
    const documents = [
      { message: 'failed', 'error.message': 'request failed', 'exception.message': 'disk full' },
      {
        message: 'failed',
        'error.message': 'request failed',
        'attributes.exception.message': 'connection refused',
      },
      { message: 'failed', 'attributes.error.message': 'quota exceeded' },
    ];
    query.mockResolvedValueOnce(
      response(
        ['_id', '_source'],
        documents.map((doc, i) => [String(i), doc])
      )
    );
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({ hits: [], total: 0 });

    expect(await errorLogsGenerator.generate(options)).toEqual({ samples: documents });
    const queries = query.mock.calls.map(([params]) => params.query);
    for (const [field, , , sample] of fields) {
      expect(queries).toContainEqual(expect.stringContaining(`CATEGORIZE(${field},`));
      expect(queries.at(-1)).toContain(`MV_CONTAINS(${field}::KEYWORD, "${sample}")`);
    }
  });

  it('fills spare slots with distinct level-only errors', async () => {
    query
      .mockResolvedValueOnce(schema('body.text'))
      .mockResolvedValueOnce(count(22))
      .mockResolvedValueOnce(
        patterns([[22, 'unavailable', 'unavailable', '1970-01-01T00:00:00.150Z']])
      )
      .mockResolvedValueOnce(
        response(['_id', '_source'], [['id', { body: { text: 'unavailable' } }]])
      );
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({
      hits: ['disk', 'disk', 'timeout'].map((type, i) => ({
        _index: '',
        _id: String(i),
        _source: { '@timestamp': i, log: { level: 'error' }, error: { type } },
      })),
      total: 3,
    });
    expect(await errorLogsGenerator.generate(options)).toEqual({
      samples: [
        { 'body.text': 'unavailable' },
        { '@timestamp': 0, 'log.level': 'error', 'error.type': 'disk' },
        { '@timestamp': 2, 'log.level': 'error', 'error.type': 'timeout' },
      ],
    });
    expect(query.mock.calls[3][0].query).toContain('METADATA _id, _source');
    expect(getSampleDocumentsEsqlMock.mock.calls[0][0].kql).toBe(
      `(${levelKql}) AND NOT body.text:*`
    );
  });

  it('categorizes a keyword body and backfills errors in uncategorized fields', async () => {
    query
      .mockResolvedValueOnce({
        columns: [
          { name: 'message', type: 'keyword' },
          { name: 'body.text', type: 'unsupported' },
        ],
        values: [],
      })
      .mockResolvedValueOnce(count(1))
      .mockResolvedValueOnce(patterns([[1, 'disk full', 'disk full', '1970-01-01T00:00:00.150Z']]))
      .mockResolvedValueOnce(response(['_id', '_source'], [['id', { message: 'disk full' }]]));
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({ hits: [], total: 0 });

    expect(await errorLogsGenerator.generate(options)).toEqual({
      samples: [{ message: 'disk full' }],
    });
    expect(query.mock.calls[2][0].query).toContain('CATEGORIZE(message,');
    expect(getSampleDocumentsEsqlMock.mock.calls[0][0].kql).toBe(`(${levelKql}) AND NOT message:*`);
  });

  it('preserves union-typed columns on views even if backfill fails', async () => {
    const ts = '1970-01-01T00:00:00.150Z';
    query
      .mockResolvedValueOnce({
        columns: [
          { name: 'message', type: 'text' },
          { name: 'log.level', type: 'unsupported', suggested_cast: 'keyword' },
          { name: 'exception.message', type: 'unsupported', suggested_cast: 'keyword' },
          { name: 'resource.attributes.service.name', type: 'keyword' },
        ],
        values: [],
      })
      .mockResolvedValueOnce(count(1))
      .mockResolvedValueOnce(patterns([[1, 'failure', 'failure', ts]]))
      .mockResolvedValueOnce(
        response(
          [
            '@timestamp',
            'message',
            'log.level',
            'exception.message',
            'resource.attributes.service.name',
          ],
          [[ts, 'failure', 'error', 'db timeout', 'checkout']]
        )
      );
    getSampleDocumentsEsqlMock.mockRejectedValueOnce(new Error('unavailable'));
    const result = await errorLogsGenerator.generate({
      ...options,
      target: { ...target, samplingSource: '$.logs' },
    });
    expect(query.mock.calls[3][0].query).toContain(
      'SORT _ns_rank ASC | EVAL log.level = log.level::KEYWORD, exception.message = exception.message::KEYWORD | KEEP @timestamp, message, log.level, exception.message, resource.attributes.service.name | LIMIT 1'
    );
    expect(result).toEqual({
      samples: [
        {
          '@timestamp': ts,
          message: 'failure',
          'log.level': 'error',
          'exception.message': 'db timeout',
          'resource.attributes.service.name': 'checkout',
        },
      ],
    });
  });

  it('skips categorization when no messages are populated', async () => {
    query.mockResolvedValueOnce(schema('message')).mockResolvedValueOnce(count(0));
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({ hits: [], total: 0 });
    expect(await errorLogsGenerator.generate(options)).toEqual({ samples: [] });
    expect(query).toHaveBeenCalledTimes(2);
    expect(getSampleDocumentsEsqlMock).toHaveBeenCalledTimes(1);
  });

  it('falls back on failure but not cancellation', async () => {
    query
      .mockResolvedValueOnce(schema('message'))
      .mockResolvedValueOnce(count(1))
      .mockRejectedValueOnce(new Error('unavailable'));
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({ hits: [], total: 0 });
    expect(await errorLogsGenerator.generate(options)).toEqual({ samples: [] });
    expect(logger.warn).toHaveBeenCalled();
    const controller = new AbortController();
    query.mockImplementationOnce(async () => {
      controller.abort(new Error('cancelled'));
      throw new Error('request aborted');
    });
    await expect(
      errorLogsGenerator.generate({ ...options, signal: controller.signal })
    ).rejects.toThrow('cancelled');
    expect(getSampleDocumentsEsqlMock).toHaveBeenCalledTimes(1);
  });

  it('keeps only message + minimal context fields, dropping raw-document metadata', async () => {
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({
      hits: [
        {
          _index: '',
          _id: 'doc-1',
          _source: {
            '@timestamp': '2026-07-29T10:00:00.000Z',
            log: { level: 'error' },
            message: 'connection refused',
            error: { type: 'ConnectionError', message: 'refused' },
            event: { outcome: 'failure' },
            service: { name: 'checkout-api' },
            kubernetes: { pod: { name: 'checkout-api-abc123' }, namespace: 'prod' },
            cloud: { instance: { id: 'i-0abc' }, region: 'us-east-1' },
            host: { mac: ['06-7B-87-2D-16-C3'] },
          },
        },
      ],
      total: 1,
    });

    const result = await errorLogsGenerator.generate({
      target,
      start: 100,
      end: 200,
      esClient,
      logger,
      signal,
    });

    expect(result).toEqual({
      samples: [
        {
          '@timestamp': '2026-07-29T10:00:00.000Z',
          'log.level': 'error',
          message: 'connection refused',
          'error.type': 'ConnectionError',
          'error.message': 'refused',
          'event.outcome': 'failure',
          'service.name': 'checkout-api',
        },
      ],
    });
  });

  it('keeps OTel-shaped signal fields (body.text, severity_text, resource.attributes.service.name)', async () => {
    getSampleDocumentsEsqlMock.mockResolvedValueOnce({
      hits: [
        {
          _index: '',
          _id: 'doc-1',
          _source: {
            '@timestamp': '2026-07-29T10:00:00.000Z',
            body: { text: 'connection refused' },
            severity_text: 'ERROR',
            severity_number: 17,
            attributes: {
              exception: { type: 'ConnectionError', message: 'refused' },
              event: { outcome: 'failure' },
              kubernetes: { pod: { name: 'checkout-api-abc123' } },
            },
            resource: {
              attributes: {
                'service.name': 'checkout-api',
                cloud: { region: 'us-east-1', 'service.name': 'EC2' },
                host: { name: 'ip-10-0-0-1' },
              },
            },
          },
        },
      ],
      total: 1,
    });

    const result = await errorLogsGenerator.generate({
      target,
      start: 100,
      end: 200,
      esClient,
      logger,
      signal,
    });

    expect(result).toEqual({
      samples: [
        {
          '@timestamp': '2026-07-29T10:00:00.000Z',
          'body.text': 'connection refused',
          severity_text: 'ERROR',
          severity_number: 17,
          'attributes.exception.type': 'ConnectionError',
          'attributes.exception.message': 'refused',
          'attributes.event.outcome': 'failure',
          'resource.attributes.service.name': 'checkout-api',
        },
      ],
    });
  });
});
