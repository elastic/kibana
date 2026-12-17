/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SLOWithSummaryResponse } from '@kbn/slo-schema';
import { buildSlo, type SloTemplateInput } from '../../../common/slo_templates';
import {
  applicationSlos,
  pageSlos,
  sortByStatus,
  toDigitalExperienceSlo,
  type DigitalExperienceSlo,
} from './slo_items';

type Source = Parameters<typeof toDigitalExperienceSlo>[0];

const sourceOf = (
  input: SloTemplateInput,
  overrides: {
    status?: string;
    sliValue?: number;
    groupings?: Record<string, string>;
    groupBy?: string | string[];
    remote?: { kibanaUrl: string; remoteName: string };
  } = {}
): Source => {
  const { slo, tags } = buildSlo(input);
  return {
    id: 'slo-1',
    instanceId: '*',
    name: slo.name,
    tags,
    // The indicator of a template is a custom KQL one, as the SLO API returns it.
    indicator: slo.indicator as SLOWithSummaryResponse['indicator'],
    objective: { target: slo.objective.target },
    summary: {
      status: (overrides.status ?? 'HEALTHY') as SLOWithSummaryResponse['summary']['status'],
      sliValue: overrides.sliValue ?? 0.98,
      errorBudget: { initial: 0.05, consumed: 0.4, remaining: 0.6, isEstimated: false },
      fiveMinuteBurnRate: 0,
      oneHourBurnRate: 0,
      oneDayBurnRate: 0,
    },
    groupings: overrides.groupings ?? {},
    groupBy: overrides.groupBy ?? '*',
    ...(overrides.remote ? { remote: overrides.remote } : {}),
  } as Source;
};

describe('toDigitalExperienceSlo', () => {
  it('reads the template, application and status of an SLO of a template', () => {
    expect(
      toDigitalExperienceSlo(sourceOf({ templateId: 'lcp', serviceName: 'shop', target: 0.99 }))
    ).toEqual({
      id: 'slo-1',
      instanceId: '*',
      name: 'Good LCP (shop)',
      templateId: 'lcp',
      serviceName: 'shop',
      pageUrl: null,
      status: 'HEALTHY',
      sliValue: 0.98,
      target: 0.99,
      errorBudgetRemaining: 0.6,
      threshold: 2500,
    });
  });

  it('reads the threshold back from the indicator', () => {
    expect(
      toDigitalExperienceSlo(sourceOf({ templateId: 'inp', serviceName: 'shop', threshold: 350 }))
        ?.threshold
    ).toBe(350);
    expect(
      toDigitalExperienceSlo(sourceOf({ templateId: 'error_free_sessions', serviceName: 'shop' }))
        ?.threshold
    ).toBeNull();
  });

  it('reads the page of a page SLO from its tag', () => {
    expect(
      toDigitalExperienceSlo(
        sourceOf({ templateId: 'lcp', serviceName: 'shop', scope: 'page', pageUrl: '/cart' })
      )?.pageUrl
    ).toBe('/cart');
  });

  it('reads the page of an instance of an SLO grouped by page, or by entry page', () => {
    expect(
      toDigitalExperienceSlo(
        sourceOf(
          { templateId: 'lcp', serviceName: 'shop', scope: 'groupByPage' },
          { groupings: { 'attributes.url.template': '/products/{slug}' } }
        )
      )?.pageUrl
    ).toBe('/products/{slug}');
    expect(
      toDigitalExperienceSlo(
        sourceOf(
          { templateId: 'error_free_sessions', serviceName: 'shop', scope: 'groupByPage' },
          { groupings: { entry_page: '/cart' } }
        )
      )?.pageUrl
    ).toBe('/cart');
  });

  it('has no page for the instance of the pages without a route', () => {
    expect(
      toDigitalExperienceSlo(
        sourceOf(
          { templateId: 'lcp', serviceName: 'shop', scope: 'groupByPage' },
          { groupings: { 'attributes.url.template': '*' } }
        )
      )?.pageUrl
    ).toBeNull();
  });

  it('reads a status it does not know as no data', () => {
    expect(
      toDigitalExperienceSlo(sourceOf({ templateId: 'lcp', serviceName: 'shop' }, { status: 'X' }))
        ?.status
    ).toBe('NO_DATA');
  });

  it('skips an SLO that lost its tags', () => {
    expect(
      toDigitalExperienceSlo({
        ...sourceOf({ templateId: 'lcp', serviceName: 'shop' }),
        tags: ['digital-experience-slo'],
      })
    ).toBeNull();
  });
});

describe('the lists of SLOs', () => {
  const slo = (overrides: Partial<DigitalExperienceSlo>): DigitalExperienceSlo => ({
    id: 'a',
    instanceId: '*',
    name: 'A',
    templateId: 'lcp',
    serviceName: 'shop',
    pageUrl: null,
    status: 'HEALTHY',
    sliValue: 0.99,
    target: 0.95,
    errorBudgetRemaining: 0.8,
    threshold: 2500,
    ...overrides,
  });

  it('puts the worst status first, then by name', () => {
    const sorted = sortByStatus([
      slo({ id: 'b', name: 'B' }),
      slo({ id: 'n', name: 'N', status: 'NO_DATA' }),
      slo({ id: 'v', name: 'V', status: 'VIOLATED' }),
      slo({ id: 'a', name: 'A' }),
      slo({ id: 'd', name: 'D', status: 'DEGRADING' }),
    ]);
    expect(sorted.map(({ id }) => id)).toEqual(['v', 'd', 'a', 'b', 'n']);
  });

  it('tells the SLOs of the application from those of a page', () => {
    const wide = slo({ id: 'wide' });
    const cart = slo({ id: 'cart', pageUrl: '/cart' });
    expect(applicationSlos([wide, cart])).toEqual([wide]);
    expect(pageSlos([wide, cart], '/cart')).toEqual([cart]);
    expect(pageSlos([wide, cart], '/other')).toEqual([]);
  });
});

describe('toDigitalExperienceSlo of an SLO grouped by page', () => {
  const grouped = { templateId: 'lcp', serviceName: 'shop', scope: 'groupByPage' } as const;

  it('is the instance of the page it is for', () => {
    const item = toDigitalExperienceSlo(
      sourceOf(grouped, {
        groupBy: ['attributes.url.template'],
        groupings: { 'attributes.url.template': '/cart' },
      })
    );
    expect(item?.pageUrl).toBe('/cart');
  });

  it('is none before it has an instance, rather than an SLO of the whole application', () => {
    expect(
      toDigitalExperienceSlo(sourceOf(grouped, { groupBy: ['attributes.url.template'] }))
    ).toBeNull();
  });
});

describe('toDigitalExperienceSlo of an SLO of another cluster', () => {
  it('is none, as the links of a chip only reach this cluster', () => {
    expect(
      toDigitalExperienceSlo(
        sourceOf(
          { templateId: 'lcp', serviceName: 'shop' },
          { remote: { kibanaUrl: 'https://remote.example', remoteName: 'remote' } }
        )
      )
    ).toBeNull();
  });
});
