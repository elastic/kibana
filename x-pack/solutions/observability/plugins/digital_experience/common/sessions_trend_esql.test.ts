/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { sessionsTrendQuery } from './sessions_trend_esql';
import { LOCAL_INDICES, resolveIndices } from './indices';

describe('sessionsTrendQuery', () => {
  it('counts the distinct sessions of the application per bucket of the range', () => {
    const query = sessionsTrendQuery({ serviceName: 'shop', indices: LOCAL_INDICES });

    // Replay records carry no sampling rate, so they would count a sampled session once more.
    expect(query).toContain('FROM logs-*.otel-*,-logs-rum.replay.otel-*, traces-*.otel-*');
    expect(query).toContain('resource.attributes.service.name == "shop"');
    expect(query).toContain(
      'STATS sessions = COUNT_DISTINCT(session_id) BY time = BUCKET(@timestamp, 50, ?_tstart, ?_tend), session_rate'
    );
  });

  it('adds the sessions of each rate up, each standing for 1 / rate times as many', () => {
    const query = sessionsTrendQuery({ serviceName: 'shop', indices: LOCAL_INDICES });

    expect(query).toContain('attributes.session.sampling_rate');
    expect(query).toContain('STATS sessions = ROUND(SUM(sessions / session_rate)) BY time');
    // Counted per rate first: a session is in one rate, so the weights can't be applied to events.
    expect(query.indexOf('BY time = BUCKET')).toBeLessThan(
      query.indexOf('SUM(sessions / session_rate)')
    );
  });

  it('reads unmapped attributes as null, so a filter on one no index maps does not fail', () => {
    expect(sessionsTrendQuery({ serviceName: 'shop', indices: LOCAL_INDICES })).toMatch(
      /^SET unmapped_fields = "NULLIFY";\nFROM /
    );
  });

  it('keeps one environment', () => {
    expect(
      sessionsTrendQuery({ serviceName: 'shop', indices: LOCAL_INDICES, environment: 'production' })
    ).toContain(
      '(service.environment == "production" OR resource.attributes.deployment.environment.name == "production")'
    );
  });

  it('narrows every document with the filters, and the logs only with the page, as the KPIs do', () => {
    const query = sessionsTrendQuery({
      serviceName: 'shop',
      indices: LOCAL_INDICES,
      filters: {
        browser: [{ value: 'Chrome', exclude: false }],
        pageUrl: [{ value: '/products/{slug}', exclude: false }],
      },
    });

    expect(query).toContain('| WHERE filter_browser IN ("Chrome")');
    // Spans have no event name, and carry the URL they request, not the page's route.
    expect(query).toMatch(
      /\| WHERE event_name IS NULL OR \(filter_page_url IN \("\/products\/\{slug\}"\)\)/
    );
  });

  it('is valid ES|QL', () => {
    const { errors } = Parser.parse(
      sessionsTrendQuery({
        serviceName: 'shop',
        indices: LOCAL_INDICES,
        environment: 'production',
        filters: {
          device: [{ value: 'Mobile', exclude: false }],
          pageUrl: [{ value: '/', exclude: true }],
        },
      })
    );
    expect(errors).toEqual([]);
  });

  it('reads the telemetry logs and traces of the remote clusters too, replay records apart', () => {
    const query = sessionsTrendQuery({
      serviceName: 'shop',
      indices: resolveIndices(['eu-west']),
    });

    expect(query).toContain(
      'FROM logs-*.otel-*,eu-west:logs-*.otel-*,-logs-rum.replay.otel-*,-eu-west:logs-rum.replay.otel-*, traces-*.otel-*,eu-west:traces-*.otel-*'
    );
  });
});
