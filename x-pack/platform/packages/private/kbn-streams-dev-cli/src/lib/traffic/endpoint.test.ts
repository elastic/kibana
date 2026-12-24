/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSignalUrl, getSourceEndpoint, listSignalUrls, parseSourceEndpoint } from './endpoint';

const INGEST = 'http://localhost:14318';

describe('getSourceEndpoint', () => {
  it.each([
    ['otlp', `${INGEST}/sources/otlp/shop`],
    ['async_bulk', `${INGEST}/sources/elasticsearch/shop`],
    ['prometheus_remote_write', `${INGEST}/sources/prometheus-remote-write/shop`],
  ] as const)('puts a %s source where the ingest collector serves it', (type, baseUrl) => {
    expect(getSourceEndpoint(INGEST, { id: 'shop', type })).toEqual({
      sourceId: 'shop',
      type,
      baseUrl,
    });
  });
});

describe('getSignalUrl', () => {
  it('lists the URLs the map shows for an OTLP source', () => {
    const endpoint = getSourceEndpoint(INGEST, { id: 'shop', type: 'otlp' });

    expect(listSignalUrls(endpoint, ['logs', 'metrics', 'traces'])).toEqual([
      `${INGEST}/sources/otlp/shop/v1/logs`,
      `${INGEST}/sources/otlp/shop/v1/metrics`,
      `${INGEST}/sources/otlp/shop/v1/traces`,
    ]);
  });

  it('gives bulk and remote write sources their one URL', () => {
    expect(
      getSignalUrl(getSourceEndpoint(INGEST, { id: 'events', type: 'async_bulk' }), 'docs')
    ).toBe(`${INGEST}/sources/elasticsearch/events/_bulk`);
    expect(
      getSignalUrl(
        getSourceEndpoint(INGEST, { id: 'prom', type: 'prometheus_remote_write' }),
        'metrics'
      )
    ).toBe(`${INGEST}/sources/prometheus-remote-write/prom/api/v1/write`);
  });

  it('refuses a signal the source type does not carry', () => {
    const endpoint = getSourceEndpoint(INGEST, { id: 'prom', type: 'prometheus_remote_write' });

    expect(() => getSignalUrl(endpoint, 'logs')).toThrow('does not receive logs');
  });
});

describe('parseSourceEndpoint', () => {
  it.each([`${INGEST}/sources/otlp/shop`, `${INGEST}/sources/otlp/shop/`])(
    'reads %s as the base of an OTLP source',
    (value) => {
      expect(parseSourceEndpoint(value)).toEqual({
        endpoint: { sourceId: 'shop', type: 'otlp', baseUrl: `${INGEST}/sources/otlp/shop` },
      });
    }
  );

  it.each([
    [`${INGEST}/sources/otlp/shop/v1/traces`, 'otlp', 'traces'],
    [`${INGEST}/sources/elasticsearch/shop/_bulk`, 'async_bulk', 'docs'],
    [
      `${INGEST}/sources/prometheus-remote-write/shop/api/v1/write`,
      'prometheus_remote_write',
      'metrics',
    ],
  ] as const)('reads the type and signal out of %s', (value, type, signal) => {
    expect(parseSourceEndpoint(value)).toMatchObject({
      endpoint: { sourceId: 'shop', type },
      signal,
    });
  });

  it('rejects a URL that is not a source endpoint', () => {
    expect(() => parseSourceEndpoint(INGEST)).toThrow("--endpoint must be a source's endpoint");
  });

  it('rejects something that is not a URL', () => {
    expect(() => parseSourceEndpoint('shop')).toThrow('is not a URL');
  });
});
