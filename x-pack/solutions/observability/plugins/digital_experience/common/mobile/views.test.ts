/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TOP_ROWS } from '../top_rows';
import type { MobilePanelFilters } from './filters';
import {
  MOBILE_VIEWS_MIN_LOADS,
  mobileCrashesByViewQuery,
  mobileSlowestViewsQuery,
  mobileViewsByErrorsQuery,
  mobileViewsByUsageQuery,
  toMobileViewErrors,
  type MobileViewsOptions,
} from './views';

const filters: MobilePanelFilters = {
  serviceName: 'shop-mobile',
  filters: {
    os: [{ value: 'iOS', exclude: false }],
    release: [{ value: '2.0.0', exclude: false }],
    screen: [{ value: 'Checkout', exclude: false }],
  },
};

const options: MobileViewsOptions = {
  environment: 'production',
  logs: ['logs-generic.otel-default'],
  traces: ['traces-generic.otel-default'],
};

// Without the backticks that quote the dotted field names
const textOf = (query: { toRequest: () => { query: string } }): string =>
  query.toRequest().query.replace(/`/g, '');

describe('mobile views queries', () => {
  it.each([
    ['usage', mobileViewsByUsageQuery],
    ['errors', mobileViewsByErrorsQuery],
    ['slowest', mobileSlowestViewsQuery],
    ['crashes', mobileCrashesByViewQuery],
  ] as const)('filters the %s by the page filters and the environment', (_, build) => {
    const query = textOf(build(filters, options));

    expect(query).toContain('resource.attributes.os.name');
    expect(query).toContain('service.version IN ("2.0.0")');
    expect(query).toContain('attributes.app.screen.name IN ("Checkout")');
    expect(query).toContain('deployment.environment');
    expect(query).toMatch(new RegExp(`LIMIT ${TOP_ROWS}$`));
  });

  it('counts the loads of a screen exactly once per span, and its users by installation', () => {
    const query = textOf(mobileViewsByUsageQuery(filters, options));

    // Exact, as the slowest table counts them, not a COUNT_DISTINCT estimate
    expect(query).toContain(
      'STATS BY span_id, screen = attributes.app.screen.name, installation = resource.attributes.app.installation.id | STATS loads = COUNT(*), users = COUNT_DISTINCT(installation) BY screen'
    );
    expect(query).toContain('SORT loads DESC, screen');
  });

  it('counts the errors with the loads of their screen', () => {
    const query = textOf(mobileViewsByErrorsQuery(filters, options));

    // Only the errors and the loads are read, not every event on a screen
    expect(query).toMatch(
      /WHERE event_name == "exception" OR \S+ == "elastic\.app\.screen\.load" \| EVAL/
    );
    expect(query).toContain(
      'STATS errors = COUNT(*) WHERE event_name == "exception" BY screen = attributes.app.screen.name, load_span | STATS errors = SUM(errors), loads = COUNT(load_span) BY screen'
    );
    expect(query).not.toContain('COUNT_DISTINCT');
    expect(query).toContain('WHERE errors > 0');
    expect(query).toContain('SORT errors DESC, screen');
  });

  it('ranks the slowest screens by the average load time, from the minimum of loads', () => {
    const query = textOf(mobileSlowestViewsQuery(filters, options));

    // Each load's duration once, then averaged per screen
    expect(query).toContain(
      'STATS load_duration = MAX(duration) BY span_id, screen = attributes.app.screen.name | STATS loads = COUNT(*), average_load_ms = AVG(load_duration) / 1000000.0 BY screen'
    );
    expect(query).toContain(`WHERE loads >= ${MOBILE_VIEWS_MIN_LOADS}`);
    expect(query).toContain('SORT average_load_ms DESC, screen');
  });

  it('counts the crashes of both SDKs on the crash-time screen', () => {
    const query = textOf(mobileCrashesByViewQuery(filters, options));

    expect(query).toContain('"app.crash"');
    expect(query).toContain('crashes = COUNT(*)');
    expect(query).toContain('BY screen = attributes.app.screen.name');
    // An EDOT iOS report is sent by the next launch, so the release is the one that crashed
    expect(query).toMatch(/WHERE crash_release IN \("2\.0\.0"\)/);
  });
});

describe('toMobileViewErrors', () => {
  it('divides the errors by the loads, which they can exceed', () => {
    expect(toMobileViewErrors({ screen: 'Checkout', errors: 6, loads: 4 })).toEqual({
      screen: 'Checkout',
      errors: 6,
      loads: 4,
      errorRate: 1.5,
    });
  });

  it('shows no rate for a screen without loads', () => {
    expect(toMobileViewErrors({ screen: 'Orphan', errors: 2 })).toMatchObject({
      loads: 0,
      errorRate: null,
    });
  });
});
