/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScorecardMeasure, ScorecardReport } from '../../../common/types/scorecard';
import { buildScorecardChatSummary } from './scorecard_chat_summary';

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
    current: { status: 'failed', failing: ['lcp'] },
    previous: { status: 'passed', failing: [] },
  },
  generatedAt: 0,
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
  sections: [
    {
      id: 'traffic',
      title: 'Traffic',
      measures: [
        measure({
          label: 'Page loads',
          value: 12345,
          change: 0.034,
          direction: 'better',
        }),
        measure({
          label: 'JavaScript errors',
          value: 7,
          change: 0.5,
          direction: 'worse',
        }),
        measure({ label: 'Sessions', value: 900, change: null }),
      ],
    },
    {
      id: 'webVitals',
      title: 'Core Web Vitals',
      measures: [
        measure({
          label: 'Largest Contentful Paint (p75)',
          unit: 'ms',
          value: 4200,
          change: 0.1,
          direction: 'worse',
          rating: 'poor',
        }),
      ],
    },
  ],
  ...overrides,
});

describe('buildScorecardChatSummary', () => {
  it('writes the Slack message in mrkdwn, one line per measure', () => {
    const summary = buildScorecardChatSummary(
      'slack',
      report(),
      'UTC',
      'https://kibana.test/app/x'
    );

    expect(summary.split('\n\n')).toEqual([
      '*Digital Experience scorecard: shop*',
      '2026-11-13 – 2026-11-19, compared with 2026-11-06 – 2026-11-12',
      '❌ *Fails the Core Web Vitals assessment.* Not good at the 75th percentile: LCP. Previous period: passed.',
      [
        '📈 *Traffic*',
        '🟢 Page loads: 12,345 (+3.4%, better)',
        '🔴 JavaScript errors: 7 (+50.0%, worse)',
        '• Sessions: 900',
      ].join('\n'),
      [
        '⚡ *Core Web Vitals*',
        '🔴 Largest Contentful Paint (p75): 4.20 s (Poor, +10.0%, worse)',
      ].join('\n'),
      [
        '🐢 *Pages failing Core Web Vitals*',
        '• `/products/{slug}` · 12,345 page loads · LCP 4.20 s',
      ].join('\n'),
      '<https://kibana.test/app/x|View full scorecard in Kibana>',
    ]);
  });

  it('writes the Teams message in Markdown, with a blank line between lines', () => {
    const summary = buildScorecardChatSummary(
      'teams',
      report(),
      'UTC',
      'https://kibana.test/app/x'
    );

    expect(summary).toContain('**Digital Experience scorecard: shop**');
    expect(summary).toContain(
      '📈 **Traffic**\n\n🟢 Page loads: 12,345 (+3.4%, better)\n\n🔴 JavaScript errors: 7 (+50.0%, worse)'
    );
    expect(summary).toContain('• `/products/{slug}` · 12,345 page loads · LCP 4.20 s');
    expect(summary.endsWith('[View full scorecard in Kibana](https://kibana.test/app/x)')).toBe(
      true
    );
  });

  it('names the environment and the active filters', () => {
    const summary = buildScorecardChatSummary(
      'slack',
      report({ environment: 'production' }),
      'UTC',
      undefined,
      {
        filters: { device: [{ value: 'Mobile', exclude: false }] },
        kuery: 'user_agent.name : "Chrome"',
      }
    );

    expect(summary).toContain('*Digital Experience scorecard: shop (production)*');
    expect(summary).toContain('Filters: Device: Mobile · KQL: user_agent.name : "Chrome"');
  });

  it('leaves the link and the pages out when there are none', () => {
    const summary = buildScorecardChatSummary('slack', report({ worstPages: [] }));

    expect(summary).not.toContain('Pages failing Core Web Vitals');
    expect(summary).not.toContain('View full scorecard');
  });

  it('does not let an application name format the Slack message or open a link', () => {
    const summary = buildScorecardChatSummary(
      'slack',
      report({ serviceName: '<https://evil.test|click> & co\nnew line' })
    );

    expect(summary).toContain(
      '*Digital Experience scorecard: &lt;https://evil.test|click&gt; &amp; co new line*'
    );
  });

  it('escapes the Markdown of an application name in the Teams message', () => {
    const summary = buildScorecardChatSummary(
      'teams',
      report({ serviceName: '[click](https://evil.test)' })
    );

    expect(summary).toContain(
      '**Digital Experience scorecard: \\[click\\]\\(https://evil.test\\)**'
    );
  });

  it('keeps a page route from ending its code span, in both messages', () => {
    const worstPages = [
      {
        page: '/a`b\n/c',
        pageLoads: 1,
        lcpP75Ms: 4200,
        inpP75Ms: null,
        clsP75: null,
        failing: ['lcp' as const],
        jsErrors: null,
      },
    ];

    expect(buildScorecardChatSummary('slack', report({ worstPages }))).toContain("• `/a'b /c` ·");
    expect(buildScorecardChatSummary('teams', report({ worstPages }))).toContain("• `/a'b /c` ·");
  });

  it('keeps the characters that end a Slack link out of its URL', () => {
    const summary = buildScorecardChatSummary(
      'slack',
      report(),
      'UTC',
      'https://kibana.test/a b|c>d'
    );

    expect(summary).toContain('<https://kibana.test/a%20b%7Cc%3Ed|View full scorecard in Kibana>');
  });
});
