/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_ALL_VALUE, ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import type { ScorecardMeasure, ScorecardReport } from '../../../common/types/scorecard';
import { buildScorecardSummary } from './scorecard_summary';

const measure = (overrides: Partial<ScorecardMeasure>): ScorecardMeasure => ({
  id: 'm',
  label: 'Measure',
  unit: 'count',
  value: 0,
  previous: 0,
  change: null,
  changeUnit: 'relative',
  direction: 'unknown',
  baseline: null,
  baselineChange: null,
  sampleCount: null,
  rating: null,
  ratings: null,
  ...overrides,
});

const report = (overrides: Partial<ScorecardReport> = {}): ScorecardReport => ({
  serviceName: 'shop',
  environments: [],
  period: { start: Date.UTC(2026, 10, 13), end: Date.UTC(2026, 10, 20) },
  previousPeriod: { start: Date.UTC(2026, 10, 6), end: Date.UTC(2026, 10, 13) },
  baselinePeriod: { start: Date.UTC(2026, 9, 16), end: Date.UTC(2026, 10, 13) },
  coreWebVitals: {
    current: { status: 'notAssessed', failing: [] },
    previous: { status: 'notAssessed', failing: [] },
  },
  generatedAt: 0,
  sections: [
    {
      id: 'traffic',
      title: 'Traffic and errors',
      measures: [
        measure({
          label: 'Page loads',
          value: 12345,
          change: 0.2,
          direction: 'neutral',
        }),
        measure({
          label: 'Page load time (p75)',
          unit: 'ms',
          value: 1500,
          change: -0.25,
          direction: 'better',
        }),
        measure({
          label: 'Failed HTTP requests',
          unit: 'ratio',
          value: 0.0123,
          change: 0.005,
          changeUnit: 'percentagePoints',
          direction: 'worse',
        }),
        measure({ label: 'Interaction to Next Paint (p75)', unit: 'ms', value: null }),
      ],
    },
  ],
  ...overrides,
});

describe('buildScorecardSummary', () => {
  it('names the application and both inclusive periods', () => {
    const summary = buildScorecardSummary(report());

    expect(summary).toContain('**Digital Experience scorecard: shop**');
    expect(summary).toContain('2026-11-13 – 2026-11-19, compared with 2026-11-06 – 2026-11-12');
  });

  it('formats a single-day period and respects the time zone', () => {
    const summary = buildScorecardSummary(
      report({
        // 2026-11-19 00:00..2026-11-20 00:00 in America/New_York (UTC-5)
        period: { start: Date.UTC(2026, 10, 19, 5), end: Date.UTC(2026, 10, 20, 5) },
        previousPeriod: { start: Date.UTC(2026, 10, 18, 5), end: Date.UTC(2026, 10, 19, 5) },
      }),
      'America/New_York'
    );

    expect(summary).toContain('2026-11-19, compared with 2026-11-18');
  });

  it('names the environment when there is one and formats APM sentinels', () => {
    expect(buildScorecardSummary(report({ environment: 'production' }))).toContain(
      'Digital Experience scorecard: shop (production)'
    );
    expect(buildScorecardSummary(report({ environment: ENVIRONMENT_NOT_DEFINED_VALUE }))).toContain(
      'Digital Experience scorecard: shop (Not defined)'
    );
    expect(buildScorecardSummary(report({ environment: ENVIRONMENT_ALL_VALUE }))).toContain(
      '**Digital Experience scorecard: shop**'
    );
  });

  it('preserves intraword underscores while escaping Markdown in service and environment names', () => {
    const summary = buildScorecardSummary(
      report({
        serviceName: 'checkout_web_[click](https://evil.test)*bold*',
        environment: '![img](https://evil.test)\n# heading',
      })
    );

    expect(summary).toContain(
      '**Digital Experience scorecard: checkout_web\\_\\[click\\]\\(https://evil.test\\)\\*bold\\* (\\!\\[img\\]\\(https://evil.test\\) # heading)**'
    );
  });

  it('lists each measure with its value and its change', () => {
    const summary = buildScorecardSummary(report());

    expect(summary).toContain('**Traffic and errors**');
    expect(summary).toContain('- Page loads: 12,345 (+20.0%)');
    expect(summary).toContain('- Page load time (p75): 1.50 s (−25.0%, better)');
    expect(summary).toContain('- Failed HTTP requests: 1.23% (+0.5 pp, worse)');
  });

  it('shows a dash for a measure without data', () => {
    expect(buildScorecardSummary(report())).toContain('- Interaction to Next Paint (p75): –');
  });

  it('keeps the direction of a change that has no percentage', () => {
    const summary = buildScorecardSummary(
      report({
        sections: [
          {
            id: 'traffic',
            title: 'Traffic and errors',
            measures: [
              measure({ label: 'JavaScript errors', value: 40, previous: 0, direction: 'worse' }),
            ],
          },
        ],
      })
    );

    expect(summary).toContain('- JavaScript errors: 40 (worse)');
  });
});
