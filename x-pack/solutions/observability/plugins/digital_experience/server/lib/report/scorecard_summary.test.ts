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
  worstPages: [],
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

    expect(summary).toContain('## Digital Experience scorecard: shop');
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
      '## Digital Experience scorecard: shop (production)'
    );
    expect(buildScorecardSummary(report({ environment: ENVIRONMENT_NOT_DEFINED_VALUE }))).toContain(
      '## Digital Experience scorecard: shop (Not defined)'
    );
    expect(buildScorecardSummary(report({ environment: ENVIRONMENT_ALL_VALUE }))).toContain(
      '## Digital Experience scorecard: shop'
    );
  });

  it('preserves intraword underscores while escaping Markdown in service and environment names', () => {
    const summary = buildScorecardSummary(
      report({
        serviceName: 'checkout_web_[click](https://evil.test)*bold*|pipe',
        environment: '![img](https://evil.test)\n# heading',
      })
    );

    expect(summary).toContain(
      '## Digital Experience scorecard: checkout_web\\_\\[click\\]\\(https://evil.test\\)\\*bold\\*\\|pipe (\\!\\[img\\]\\(https://evil.test\\) # heading)'
    );
  });

  it('leads with the Core Web Vitals assessment verdict', () => {
    expect(
      buildScorecardSummary(
        report({
          coreWebVitals: {
            current: { status: 'passed', failing: [] },
            previous: { status: 'failed', failing: ['lcp'] },
          },
        })
      )
    ).toContain('> ✅ **Passes the Core Web Vitals assessment.** Previous period: failed.');

    expect(
      buildScorecardSummary(
        report({
          coreWebVitals: {
            current: { status: 'failed', failing: ['lcp', 'cls'] },
            previous: { status: 'passed', failing: [] },
          },
        })
      )
    ).toContain(
      '> ❌ **Fails the Core Web Vitals assessment.** Not good at the 75th percentile: LCP, CLS. Previous period: passed.'
    );

    expect(buildScorecardSummary(report())).toContain(
      '**Not enough samples to assess the Core Web Vitals.** Previous period: not assessed.'
    );
  });

  it('summarizes regressions and improvements at the top when present', () => {
    const summary = buildScorecardSummary(report());

    expect(summary).toContain('🔴 **Needs attention:** Failed HTTP requests: 1.23% (+0.5 pp)');
    expect(summary).toContain('🟢 **Improved:** Page load time (p75): 1.50 s (−25.0%)');
  });

  it('omits highlights when no measure is better or worse', () => {
    const summary = buildScorecardSummary(
      report({
        sections: [
          {
            id: 'traffic',
            title: 'Traffic and errors',
            measures: [
              measure({ label: 'Sessions', value: 100, previous: 90, direction: 'neutral' }),
            ],
          },
        ],
      })
    );

    expect(summary).not.toContain('Needs attention');
    expect(summary).not.toContain('Improved');
  });

  it('renders traffic measures as a Markdown table with previous values and changes', () => {
    const summary = buildScorecardSummary(report());

    expect(summary).toContain('### 📈 Traffic and errors');
    expect(summary).toContain(
      '| Measure | This period | Previous | Change |\n| --- | --- | --- | --- |'
    );
    expect(summary).toContain('| Page loads | 12,345 | 0 | +20.0% |');
    expect(summary).toContain('| Page load time (p75) | 1.50 s | 0 ms | 🟢 −25.0% (better) |');
    expect(summary).toContain('| Failed HTTP requests | 1.23% | 0.00% | 🔴 **+0.5 pp (worse)** |');
  });

  it('renders Core Web Vitals with rating and good-samples share columns', () => {
    const summary = buildScorecardSummary(
      report({
        sections: [
          {
            id: 'webVitals',
            title: 'Core Web Vitals',
            measures: [
              measure({
                id: 'lcp',
                label: 'Largest Contentful Paint (p75)',
                unit: 'ms',
                value: 2180,
                previous: 2300,
                change: -0.052,
                direction: 'better',
                rating: 'good',
                ratings: { good: 0.82, needsImprovement: 0.12, poor: 0.06 },
              }),
              measure({
                id: 'inp',
                label: 'Interaction to Next Paint (p75)',
                unit: 'ms',
                value: 320,
                previous: 180,
                change: 0.778,
                direction: 'worse',
                rating: 'needsImprovement',
                ratings: { good: 0.644, needsImprovement: 0.256, poor: 0.1 },
              }),
              measure({
                id: 'cls',
                label: 'Cumulative Layout Shift (p75)',
                unit: 'score',
                value: null,
                previous: null,
              }),
            ],
          },
        ],
      })
    );

    expect(summary).toContain(
      '| Measure | This period | Rating | Good samples | Previous | Change |'
    );
    expect(summary).toContain(
      '| Largest Contentful Paint (p75) | 2.18 s | 🟢 Good | 82% | 2.30 s | 🟢 −5.2% (better) |'
    );
    expect(summary).toContain(
      '| Interaction to Next Paint (p75) | 320 ms | 🟡 Needs improvement | 64.4% | 180 ms | 🔴 **+77.8% (worse)** |'
    );
    expect(summary).toContain('| Cumulative Layout Shift (p75) | – | – | – | – | – |');
  });

  it('shows dashes for a measure without data', () => {
    expect(buildScorecardSummary(report())).toContain(
      '| Interaction to Next Paint (p75) | – | 0 ms | – |'
    );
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

    expect(summary).toContain('**Needs attention:** JavaScript errors: 40');
    expect(summary).toContain('| JavaScript errors | 40 | 0 | 🔴 **worse** |');
  });

  it('appends a Kibana link when provided and encodes parentheses in the URL', () => {
    const summary = buildScorecardSummary(
      report(),
      'UTC',
      'https://kibana.example.com/app/digital_experience/shop(eu)/reports/scorecard?rangeFrom=2026-11-13T00%3A00%3A00.000Z'
    );

    expect(summary).toContain(
      '[View full scorecard in Kibana](https://kibana.example.com/app/digital_experience/shop%28eu%29/reports/scorecard?rangeFrom=2026-11-13T00%3A00%3A00.000Z)'
    );
    expect(buildScorecardSummary(report())).not.toContain('View full scorecard in Kibana');
  });

  it('escapes backslashes before pipes in table measure labels', () => {
    const summary = buildScorecardSummary(
      report({
        sections: [
          {
            id: 'traffic',
            title: 'Traffic',
            measures: [measure({ label: 'Path \\| segment' })],
          },
        ],
      })
    );

    expect(summary).toContain('| Path \\\\\\| segment |');
  });

  it('renders active attribute filters and KQL in the summary when scoped', () => {
    const summary = buildScorecardSummary(report(), 'UTC', undefined, {
      filters: {
        device: [{ value: 'Mobile', exclude: false }],
        browser: [{ value: 'Safari', exclude: true }],
      },
      kuery: 'user_agent.name : "Chrome"',
    });

    expect(summary).toContain(
      'Filters: NOT Browser: Safari · Device: Mobile · KQL: user_agent.name : "Chrome"'
    );
  });

  it('lists the pages that fail the Core Web Vitals, with the vitals that are not good in bold', () => {
    const summary = buildScorecardSummary(
      report({
        worstPages: [
          {
            page: '/products/{slug}',
            pageLoads: 12345,
            lcpP75Ms: 4200,
            inpP75Ms: 120,
            clsP75: 0.02,
            failing: ['lcp'],
            jsErrors: 3,
          },
        ],
      })
    );

    expect(summary).toContain('### 🐢 Pages failing Core Web Vitals');
    expect(summary).toContain(
      '| Page | Page loads | LCP | INP | CLS |\n| --- | --- | --- | --- | --- |'
    );
    expect(summary).toContain('| `/products/{slug}` | 12,345 | **4.20 s** | 120 ms | 0.020 |');
  });

  it('leaves the pages out without any that fail', () => {
    expect(buildScorecardSummary(report())).not.toContain('Pages failing Core Web Vitals');
  });

  it('links a worst page to the scorecard of that page when it has a link', () => {
    const page = {
      pageLoads: 10,
      lcpP75Ms: 4200,
      inpP75Ms: 120,
      clsP75: 0.02,
      failing: ['lcp' as const],
      jsErrors: null,
    };
    const summary = buildScorecardSummary(
      report({
        worstPages: [
          { ...page, page: '/products/{slug}' },
          { ...page, page: '/cart' },
        ],
      }),
      'UTC',
      undefined,
      undefined,
      new Map([['/products/{slug}', 'http://kibana/app/x?filters=a (b)']])
    );

    expect(summary).toContain('| [`/products/{slug}`](http://kibana/app/x?filters=a%20%28b%29) |');
    expect(summary).toContain('| `/cart` |');
  });
});
