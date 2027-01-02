/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  buildDiscoveredSources,
  dataStreamOf,
  discoverStreamsQuery,
  discoverWindowSources,
  replayPresenceQuery,
} from './source_streams';
import { BROWSER_REPLAY_CONDITION, browserSessionEvents } from './summary_queries';

const WINDOW = {
  rebuildFrom: '2026-12-30T00:00:00.000Z',
  changedTo: '2026-12-31T00:00:00.000Z',
};

describe('dataStreamOf', () => {
  it('extracts the data stream name from .ds- and .fs- backing indices', () => {
    expect(dataStreamOf('.ds-logs-browser.otel-default-2026.12.31-000001')).toBe(
      'logs-browser.otel-default'
    );
    expect(dataStreamOf('.fs-traces-android.otel-prod-2026.12.31-000012')).toBe(
      'traces-android.otel-prod'
    );
    expect(dataStreamOf('logs-custom-index')).toBe('logs-custom-index');
  });
});

describe('buildDiscoveredSources', () => {
  it('deduplicates backing indices into sorted concrete data stream expressions', () => {
    expect(
      buildDiscoveredSources(
        [
          '.ds-traces-browser.otel-default-2026.12.30-000001',
          '.ds-logs-browser.otel-default-2026.12.30-000001',
          '.ds-logs-browser.otel-default-2026.12.31-000002',
        ],
        true
      )
    ).toEqual({
      all: 'logs-browser.otel-default, traces-browser.otel-default',
      logs: 'logs-browser.otel-default',
      traces: 'traces-browser.otel-default',
      hasReplay: true,
    });
  });

  it('omits stream overrides when no concrete indices matched', () => {
    expect(buildDiscoveredSources([], false)).toEqual({ hasReplay: false });
  });
});

describe('discoverStreamsQuery & replayPresenceQuery', () => {
  it('produces valid ES|QL with METADATA _index and STATS BY _index', () => {
    const { query, params } = discoverStreamsQuery(WINDOW, browserSessionEvents);

    expect(Parser.parse(query).errors).toEqual([]);
    expect(query).toContain('METADATA _index');
    expect(query).toContain('| STATS BY _index');
    expect(query).toContain('-logs-rum.replay.otel-*');
    expect(query).toContain('-logs-android.otel-*');
    expect(params).toEqual([
      { rebuild_from: WINDOW.rebuildFrom },
      { changed_to: WINDOW.changedTo },
    ]);
  });

  it('produces a LIMIT 1 replay presence probe on logs-rum.replay.otel-*', () => {
    const { query } = replayPresenceQuery(WINDOW, BROWSER_REPLAY_CONDITION);

    expect(Parser.parse(query).errors).toEqual([]);
    expect(query).toContain('FROM logs-rum.replay.otel-*');
    expect(query).toContain('event_name == "elastic.replay.start"');
    expect(query).toContain('| LIMIT 1');
  });
});

describe('discoverWindowSources', () => {
  const logger = loggingSystemMock.createLogger();
  const signal = new AbortController().signal;

  it('returns narrowed streams and replay presence from both probes', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.esql.query.mockImplementation((async ({ query }) =>
      query.includes('METADATA _index')
        ? {
            columns: [{ name: '_index', type: 'keyword' }],
            values: [
              ['.ds-logs-browser.otel-default-2026.12.31-000001'],
              ['.ds-traces-browser.otel-default-2026.12.31-000001'],
            ],
          }
        : {
            columns: [{ name: '@timestamp', type: 'date' }],
            values: [['2026-12-31T00:00:00.000Z']],
          }) as typeof esClient.esql.query);

    const discovered = await discoverWindowSources({
      esClient,
      window: WINDOW,
      events: browserSessionEvents,
      replayCondition: BROWSER_REPLAY_CONDITION,
      signal,
      logger,
    });

    expect(discovered).toEqual({
      all: 'logs-browser.otel-default, traces-browser.otel-default',
      logs: 'logs-browser.otel-default',
      traces: 'traces-browser.otel-default',
      hasReplay: true,
    });
  });

  it('falls back to static patterns and assumes replay may exist when probes fail', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.esql.query.mockRejectedValue(new Error('transient'));

    const discovered = await discoverWindowSources({
      esClient,
      window: WINDOW,
      events: browserSessionEvents,
      replayCondition: BROWSER_REPLAY_CONDITION,
      signal,
      logger,
    });

    expect(discovered).toEqual({ hasReplay: true });
  });
});
