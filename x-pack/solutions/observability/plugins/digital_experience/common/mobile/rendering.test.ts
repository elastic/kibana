/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mobileRenderingQuery, toMobileRenderingPoint } from './rendering';

// Without the backticks that quote the dotted field names
const textOf = (query: { toRequest: () => { query: string } }): string =>
  query.toRequest().query.replace(/`/g, '');

describe('mobileRenderingQuery', () => {
  it('reads the rendering events with frame data, filtered and bucketed', () => {
    const query = textOf(
      mobileRenderingQuery(
        {
          serviceName: 'shop-mobile',
          filters: { screen: [{ value: 'Checkout', exclude: false }] },
        },
        { environment: 'production', logs: ['logs-generic.otel-default'] },
        { value: 1, unit: 'd' }
      )
    );

    expect(query).toContain('event_name == "elastic.app.screen.rendering"');
    expect(query).toContain('attributes.app.screen.name IN ("Checkout")');
    expect(query).toContain('deployment.environment');
    expect(query).toContain('WHERE frame_total > 0');
    expect(query).toContain('frozen_visits = COUNT(*) WHERE frame_frozen > 0');
    // Frozen frames are over 16 ms too, though the SDKs count them apart from the slow ones
    expect(query).toContain('slow_frames = SUM(frame_slow + frame_frozen)');
    expect(query).toContain('total_frames = SUM(frame_total)');
    expect(query).toContain('BY bucket = TBUCKET(1 day)');
  });
});

describe('toMobileRenderingPoint', () => {
  const bucket = '2026-12-01T00:00:00.000Z';

  it('computes the rates over the visits and frames with frame data', () => {
    expect(
      toMobileRenderingPoint({
        bucket,
        visits: 10,
        frozen_visits: 2,
        slow_frames: 30,
        total_frames: 1000,
      })
    ).toEqual({
      timestamp: Date.parse(bucket),
      visits: 10,
      frozenVisitRate: 0.2,
      slowFrameRate: 0.03,
    });
  });

  it('has no rates without visits or frames', () => {
    expect(toMobileRenderingPoint({ bucket })).toMatchObject({
      visits: 0,
      frozenVisitRate: null,
      slowFrameRate: null,
    });
  });
});
