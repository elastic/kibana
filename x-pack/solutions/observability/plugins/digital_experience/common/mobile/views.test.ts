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

const RANGE = {
  start: Date.parse('2026-12-15T00:00:00.000Z'),
  end: Date.parse('2026-12-16T00:00:00.000Z'),
};

// Without the backticks that quote the dotted field names
const textOf = (query: { toRequest: () => { query: string } }): string =>
  query.toRequest().query.replace(/`/g, '');

describe('mobile views queries', () => {
  it.each([
    ['usage', mobileViewsByUsageQuery],
    ['errors', mobileViewsByErrorsQuery],
    ['slowest', mobileSlowestViewsQuery],
    [
      'crashes',
      (f: MobilePanelFilters, o: MobileViewsOptions) => mobileCrashesByViewQuery(f, o, RANGE),
    ],
  ] as const)('filters the %s by the page filters and the environment', (_, build) => {
    const query = textOf(build(filters, options));

    expect(query).toContain('resource.attributes.os.name');
    expect(query).toContain('service.version IN ("2.0.0")');
    expect(query).toContain('attributes.app.screen.name IN ("Checkout")');
    expect(query).toContain('deployment.environment');
    expect(query).toMatch(new RegExp(`LIMIT ${TOP_ROWS}$`));
  });

  it('counts the loads of a screen once per span, and its users by installation, in one pass', () => {
    const query = textOf(mobileViewsByUsageQuery(filters, options));

    // At the highest precision, and not one group per load
    expect(query).toContain(
      'STATS loads = COUNT_DISTINCT(span_id, 40000), users = COUNT_DISTINCT(resource.attributes.app.installation.id) BY screen = attributes.app.screen.name'
    );
    expect(query).not.toContain('BY span_id');
    expect(query).toContain('SORT loads DESC, screen');
  });

  it('counts the errors with the loads of their screen, as the usage table counts them', () => {
    const query = textOf(mobileViewsByErrorsQuery(filters, options));

    // Only the errors and the loads are read, not every event on a screen
    expect(query).toMatch(
      /WHERE event_name == "exception" OR \S+ == "elastic\.app\.screen\.load" \| STATS/
    );
    expect(query).toMatch(
      /STATS errors = COUNT\(\*\) WHERE event_name == "exception", loads = COUNT_DISTINCT\(span_id, 40000\) WHERE \S+ == "elastic\.app\.screen\.load" BY screen = attributes\.app\.screen\.name/
    );
    expect(query).not.toContain('BY span_id');
    expect(query).toContain('WHERE errors > 0');
    expect(query).toContain('SORT errors DESC, screen');
  });

  it('ranks the slowest screens by the average load time, from the minimum of loads', () => {
    const query = textOf(mobileSlowestViewsQuery(filters, options));

    expect(query).toContain(
      'STATS loads = COUNT_DISTINCT(span_id, 40000), average_load_ms = AVG(duration) / 1000000.0 BY screen = attributes.app.screen.name'
    );
    expect(query).toContain(`WHERE loads >= ${MOBILE_VIEWS_MIN_LOADS}`);
    expect(query).toContain('SORT average_load_ms DESC, screen');
  });

  it('counts the crashes of both SDKs on the crash-time screen', () => {
    const query = textOf(mobileCrashesByViewQuery(filters, options, RANGE));

    expect(query).toContain('"app.crash"');
    expect(query).toContain('crashes = COUNT(*)');
    expect(query).toContain('BY screen = attributes.app.screen.name');
    // An EDOT iOS report is sent by the next launch, so the release is the one that crashed
    expect(query).toMatch(/WHERE crash_release IN \("2\.0\.0"\)/);
    // An EDOT iOS crash sent too late is left out, as from every other crash count
    expect(query).toContain('AND NOT COALESCE(');
  });

  it('dates the crashes by when they happened, in the range, as the Crashes tab does', () => {
    const request = mobileCrashesByViewQuery(filters, options, RANGE).toRequest();

    // An EDOT iOS crash's observed time, not when the next launch sent it
    expect(request.query.replace(/`/g, '')).toMatch(
      /WHERE LEAST\(@timestamp, .+\) >= TO_DATETIME\(\?crashTimeStart\) AND LEAST\(@timestamp, .+\) < TO_DATETIME\(\?crashTimeEnd\)/
    );
    expect(request.params).toEqual(
      expect.arrayContaining([
        { crashTimeStart: '2026-12-15T00:00:00.000Z' },
        { crashTimeEnd: '2026-12-16T00:00:00.000Z' },
      ])
    );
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
