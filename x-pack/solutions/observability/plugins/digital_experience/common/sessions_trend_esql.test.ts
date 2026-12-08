/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { sessionsTrendQuery } from './sessions_trend_esql';

describe('sessionsTrendQuery', () => {
  it('counts the distinct sessions of the application per bucket of the range', () => {
    const query = sessionsTrendQuery({ serviceName: 'shop' });

    // Replay records carry no sampling rate, so they would count a sampled session once more.
    expect(query).toContain('FROM logs-*.otel-*,-logs-rum.replay.otel-*, traces-*.otel-*');
    expect(query).toContain('resource.attributes.service.name == "shop"');
    expect(query).toContain(
      'STATS sessions = COUNT_DISTINCT(session_id) BY time = BUCKET(@timestamp, 50, ?_tstart, ?_tend), session_rate'
    );
  });

  it('adds the sessions of each rate up, each standing for 1 / rate times as many', () => {
    const query = sessionsTrendQuery({ serviceName: 'shop' });

    expect(query).toContain('attributes.session.sampling_rate');
    expect(query).toContain('STATS sessions = ROUND(SUM(sessions / session_rate)) BY time');
    // Counted per rate first: a session is in one rate, so the weights can't be applied to events.
    expect(query.indexOf('BY time = BUCKET')).toBeLessThan(
      query.indexOf('SUM(sessions / session_rate)')
    );
  });

  it('reads unmapped attributes as null, so a filter on one no index maps does not fail', () => {
    expect(sessionsTrendQuery({ serviceName: 'shop' })).toMatch(
      /^SET unmapped_fields = "NULLIFY";\nFROM /
    );
  });

  it('keeps one environment', () => {
    expect(sessionsTrendQuery({ serviceName: 'shop', environment: 'production' })).toContain(
      '(service.environment == "production" OR resource.attributes.deployment.environment.name == "production")'
    );
  });

  it('narrows every document with the filters, and the logs only with the page, as the KPIs do', () => {
    const query = sessionsTrendQuery({
      serviceName: 'shop',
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
        environment: 'production',
        filters: {
          device: [{ value: 'Mobile', exclude: false }],
          pageUrl: [{ value: '/', exclude: true }],
        },
      })
    );
    expect(errors).toEqual([]);
  });
});
