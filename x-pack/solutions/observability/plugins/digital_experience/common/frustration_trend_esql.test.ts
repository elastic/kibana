/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { frustrationTrendQuery } from './frustration_trend_esql';

describe('frustrationTrendQuery', () => {
  it('counts each frustration event of the application per bucket of the range', () => {
    const query = frustrationTrendQuery({ serviceName: 'shop' });

    expect(query).toContain('FROM logs-*.otel-*,-logs-rum.replay.otel-*');
    expect(query).toContain('resource.attributes.service.name == "shop"');
    expect(query).toContain(
      'rage_clicks = COUNT(*) WHERE event_name == "elastic.frustration.rage_click"'
    );
    expect(query).toContain(
      'error_clicks = COUNT(*) WHERE event_name == "elastic.frustration.error_click"'
    );
    expect(query).toContain(
      'dead_clicks = COUNT(*) WHERE event_name == "elastic.frustration.dead_click"'
    );
    expect(query).toContain('BY time = BUCKET(@timestamp, 50, ?_tstart, ?_tend)');
  });

  it('keeps one environment', () => {
    expect(frustrationTrendQuery({ serviceName: 'shop', environment: 'production' })).toContain(
      'resource.attributes.deployment.environment.name == "production"'
    );
  });

  it('reads unmapped attributes as null', () => {
    expect(frustrationTrendQuery({ serviceName: 'shop' })).toMatch(
      /^SET unmapped_fields = "NULLIFY";\nFROM /
    );
  });

  it('is valid ES|QL', () => {
    const { errors } = Parser.parse(frustrationTrendQuery({ serviceName: 'shop' }));

    expect(errors).toEqual([]);
  });
});
