/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression } from '@kbn/es-query';
import { SLO_BURN_RATE_RULE_TYPE_ID } from '@kbn/rule-data-utils';
import {
  DIGITAL_EXPERIENCE_SLO_TAG,
  SLO_TEMPLATE_IDS,
  buildBurnRateRuleBody,
  buildSlo,
  canScopeSloToPage,
  getSloApplicationTag,
  getSloBreachLink,
  getSloBurnRateWindows,
  parseSloApplication,
  parseSloPage,
  parseSloTemplateId,
  type SloTemplateInput,
} from './slo_templates';

const SERVICE = 'checkout-web';

const kindOf = (templateId: SloTemplateInput['templateId']) =>
  buildSlo({ templateId, serviceName: SERVICE });

/** The KQL of an indicator, which the SLO API also takes as an object with filters. */
const kqlOf = (kql: unknown): string => {
  if (typeof kql !== 'string') {
    throw new Error('expected KQL text');
  }
  return kql;
};

const indicatorParams = (input: SloTemplateInput) => {
  const { indicator } = buildSlo(input).slo;
  if (indicator.type !== 'sli.kql.custom') {
    throw new Error(`unexpected indicator ${indicator.type}`);
  }
  const { filter, good, ...rest } = indicator.params;
  return { ...rest, filter: kqlOf(filter), good: kqlOf(good) };
};

describe('buildSlo', () => {
  it.each(SLO_TEMPLATE_IDS)('writes a 30 day rolling occurrences SLO for %s', (templateId) => {
    const { slo } = kindOf(templateId);
    expect(slo.budgetingMethod).toBe('occurrences');
    expect(slo.timeWindow).toEqual({ duration: '30d', type: 'rolling' });
    expect(slo.objective).toEqual({ target: 0.95 });
    expect(slo.indicator.type).toBe('sli.kql.custom');
  });

  it.each(SLO_TEMPLATE_IDS)(
    'writes KQL that parses for %s, on a page and grouped too',
    (templateId) => {
      for (const scope of ['application', 'page', 'groupByPage'] as const) {
        const params = indicatorParams({
          templateId,
          serviceName: 'My "App"',
          scope,
          pageUrl: '/products/{slug}?a=b',
        });
        expect(() => fromKueryExpression(params.filter)).not.toThrow();
        expect(() => fromKueryExpression(params.good)).not.toThrow();
      }
    }
  );

  it('counts the vital samples of the application at or under the threshold', () => {
    expect(indicatorParams({ templateId: 'lcp', serviceName: SERVICE })).toEqual({
      index: 'logs-*.otel-*',
      timestampField: '@timestamp',
      filter:
        'event_name: "browser.web_vital" and (attributes.browser.web_vital.name: "lcp" or attributes.browser.web_vital.name: "LCP") and resource.attributes.service.name: "checkout-web"',
      good: 'attributes.browser.web_vital.value <= 2500',
      total: '',
    });
  });

  it.each([
    ['lcp', 2500],
    ['inp', 200],
    ['cls', 0.1],
    ['ttfb', 800],
    ['fcp', 1800],
  ] as const)('defaults the %s threshold to its good one', (templateId, threshold) => {
    expect(indicatorParams({ templateId, serviceName: SERVICE }).good).toBe(
      `attributes.browser.web_vital.value <= ${threshold}`
    );
  });

  it('takes a threshold and a 99% target', () => {
    const { slo } = buildSlo({
      templateId: 'inp',
      serviceName: SERVICE,
      threshold: 300,
      target: 0.99,
    });
    expect(slo.objective).toEqual({ target: 0.99 });
    expect(slo.indicator.type === 'sli.kql.custom' && slo.indicator.params.good).toBe(
      'attributes.browser.web_vital.value <= 300'
    );
    expect(slo.description).toContain('99%');
  });

  it('counts the page views among them and the exceptions, good unless it is an exception', () => {
    expect(indicatorParams({ templateId: 'error_free_page_views', serviceName: SERVICE })).toEqual({
      index: 'logs-*.otel-*',
      timestampField: '@timestamp',
      filter:
        '(event_name: "browser.navigation" or event_name: "exception") and resource.attributes.service.name: "checkout-web"',
      good: 'not event_name: "exception"',
      total: '',
    });
  });

  it('narrows a page SLO to the route, or the URL with or without a query string', () => {
    const { filter } = indicatorParams({
      templateId: 'lcp',
      serviceName: SERVICE,
      scope: 'page',
      pageUrl: 'https://shop.example/cart',
    });
    expect(filter).toContain(
      '(attributes.url.template: "https://shop.example/cart" or attributes.url.full: "https://shop.example/cart" or attributes.url.full: https\\://shop.example/cart?* or attributes.url.full: https\\://shop.example/cart#*)'
    );
  });

  it('escapes a page so that it cannot add KQL of its own', () => {
    const { filter } = indicatorParams({
      templateId: 'lcp',
      serviceName: SERVICE,
      scope: 'page',
      pageUrl: '/a" or event_name: *',
    });
    expect(filter).toContain('attributes.url.template: "/a\\" or event_name: *"');
    // A space can't be escaped in an unquoted term, so the page matches whole.
    expect(filter).not.toContain('?*');
    expect(filter).not.toContain('#*');
    expect(fromKueryExpression(filter)).toBeDefined();
  });

  it('escapes what is KQL in a page that has no space', () => {
    const { filter } = indicatorParams({
      templateId: 'lcp',
      serviceName: SERVICE,
      scope: 'page',
      pageUrl: '/a"b*c(d)',
    });
    expect(filter).toContain('attributes.url.full: /a\\"b\\*c\\(d\\)?*');
    expect(filter).toContain('attributes.url.full: /a\\"b\\*c\\(d\\)#*');
    expect(fromKueryExpression(filter)).toBeDefined();
  });

  it('ignores a page without the page scope', () => {
    const params = indicatorParams({
      templateId: 'lcp',
      serviceName: SERVICE,
      scope: 'application',
      pageUrl: '/cart',
    });
    expect(params.filter).not.toContain('/cart');
  });

  it('groups by the page route, one instance per page', () => {
    const { slo } = buildSlo({ templateId: 'lcp', serviceName: SERVICE, scope: 'groupByPage' });
    expect(slo.groupBy).toEqual(['attributes.url.template']);
    expect(buildSlo({ templateId: 'lcp', serviceName: SERVICE }).slo.groupBy).toBeUndefined();
  });

  describe('on the session summaries', () => {
    it('counts the sessions of the application with no JavaScript error', () => {
      expect(indicatorParams({ templateId: 'error_free_sessions', serviceName: SERVICE })).toEqual({
        index: 'digital-experience-sessions-browser-*',
        timestampField: 'start_time',
        filter: 'session.id: * and service.name: "checkout-web"',
        good: 'js_error_count: 0',
        total: '',
      });
    });

    it('counts the sessions with no frustration', () => {
      const params = indicatorParams({
        templateId: 'frustration_free_sessions',
        serviceName: SERVICE,
      });
      expect(params.index).toBe('digital-experience-sessions-browser-*');
      expect(params.good).toBe('not frustration_count > 0');
    });

    it('counts the sessions of a mobile application with no crash', () => {
      const params = indicatorParams({
        templateId: 'crash_free_sessions',
        serviceName: 'shop-ios',
      });
      expect(params.index).toBe('digital-experience-sessions-mobile-1-*');
      expect(params.good).toBe('not native_crash_count > 0');
      expect(params.filter).toBe('session.id: * and service.name: "shop-ios"');
    });

    it('scopes a page to the entry page of the sessions, and groups by it', () => {
      const page = buildSlo({
        templateId: 'error_free_sessions',
        serviceName: SERVICE,
        scope: 'page',
        pageUrl: '/cart',
      });
      expect(page.slo.indicator.type === 'sli.kql.custom' && page.slo.indicator.params.filter).toBe(
        'session.id: * and service.name: "checkout-web" and entry_page: "/cart"'
      );
      const grouped = buildSlo({
        templateId: 'error_free_sessions',
        serviceName: SERVICE,
        scope: 'groupByPage',
      });
      expect(grouped.slo.groupBy).toEqual(['entry_page']);
    });

    it('syncs on the end of a session, which a rewritten summary moves, after a delay', () => {
      for (const templateId of [
        'error_free_sessions',
        'frustration_free_sessions',
        'crash_free_sessions',
      ] as const) {
        expect(kindOf(templateId).slo.settings).toEqual({
          syncField: 'updated_at',
          syncDelay: '5m',
        });
      }
      expect(kindOf('lcp').slo.settings).toBeUndefined();
    });

    it('has no pages on mobile', () => {
      const { slo } = buildSlo({
        templateId: 'crash_free_sessions',
        serviceName: 'shop-ios',
        scope: 'groupByPage',
        pageUrl: '/cart',
      });
      expect(slo.groupBy).toBeUndefined();
      expect(slo.tags?.some((tag) => tag.includes(':page:'))).toBe(false);
    });
  });

  it('names the SLO after the template, the page and the application', () => {
    expect(buildSlo({ templateId: 'lcp', serviceName: SERVICE }).slo.name).toBe(
      'Good LCP (checkout-web)'
    );
    expect(
      buildSlo({ templateId: 'lcp', serviceName: SERVICE, scope: 'page', pageUrl: '/cart' }).slo
        .name
    ).toBe('Good LCP on /cart (checkout-web)');
    expect(
      buildSlo({ templateId: 'lcp', serviceName: SERVICE, scope: 'groupByPage' }).slo.name
    ).toBe('Good LCP by page (checkout-web)');
    expect(buildSlo({ templateId: 'lcp', serviceName: SERVICE, name: '  Mine ' }).slo.name).toBe(
      'Mine'
    );
  });

  it('bounds the name at what the SLO API takes', () => {
    expect(
      buildSlo({ templateId: 'lcp', serviceName: SERVICE, name: 'x'.repeat(400) }).slo.name
    ).toHaveLength(256);
  });
});

describe('tags', () => {
  it('tags the template, the application and the page', () => {
    const { tags } = buildSlo({
      templateId: 'inp',
      serviceName: SERVICE,
      scope: 'page',
      pageUrl: '/cart',
    });
    expect(tags).toEqual([
      DIGITAL_EXPERIENCE_SLO_TAG,
      'digital-experience-slo:template:inp',
      'digital-experience-slo:application:checkout-web',
      'digital-experience-slo:page:/cart',
    ]);
    expect(parseSloTemplateId(tags)).toBe('inp');
    expect(parseSloApplication(tags)).toBe(SERVICE);
    expect(parseSloPage(tags)).toBe('/cart');
    expect(tags).toContain(getSloApplicationTag(SERVICE));
  });

  it('does not tag a page that is too long, and says so', () => {
    const pageUrl = `/${'a'.repeat(300)}`;
    expect(canScopeSloToPage(pageUrl)).toBe(false);
    expect(canScopeSloToPage('/cart')).toBe(true);
    expect(canScopeSloToPage('')).toBe(false);
    expect(
      buildSlo({ templateId: 'lcp', serviceName: SERVICE, scope: 'page', pageUrl }).tags.some(
        (tag) => tag.includes(':page:')
      )
    ).toBe(false);
  });

  it('reads nothing from the tags of another SLO', () => {
    expect(parseSloTemplateId(['other', 'digital-experience-slo:template:unknown'])).toBeNull();
    expect(parseSloApplication(['other'])).toBeNull();
    expect(parseSloPage(['other'])).toBeNull();
  });
});

describe('getSloBreachLink', () => {
  it('opens the samples over the threshold on the Overview', () => {
    const link = getSloBreachLink({ templateId: 'lcp', threshold: 4000 });
    expect(link.tab).toBe('overview');
    expect(link.params.kuery).toBe(
      'event_name: "browser.web_vital" and (attributes.browser.web_vital.name: "lcp" or attributes.browser.web_vital.name: "LCP") and attributes.browser.web_vital.value > 4000'
    );
    expect(() => fromKueryExpression(link.params.kuery ?? '')).not.toThrow();
  });

  it('uses the good threshold of the vital by default, and keeps to the page', () => {
    const { params } = getSloBreachLink({ templateId: 'inp', pageUrl: '/cart' });
    expect(params.kuery).toContain('attributes.browser.web_vital.value > 200');
    expect(params.kuery).toContain('attributes.url.template: "/cart"');
  });

  it('opens the sessions with an error or frustration, on the entry page', () => {
    expect(getSloBreachLink({ templateId: 'error_free_sessions', pageUrl: '/cart' })).toEqual({
      tab: 'sessions',
      params: { withJsErrors: true, entryPage: '/cart' },
    });
    expect(getSloBreachLink({ templateId: 'frustration_free_sessions' })).toEqual({
      tab: 'sessions',
      params: { withFrustration: true },
    });
  });

  it('reads the entry page of a session SLO as a path, as the summaries hold it', () => {
    expect(
      getSloBreachLink({ templateId: 'error_free_sessions', pageUrl: 'https://shop/cart?x=1' })
        .params.entryPage
    ).toBe('/cart');
    expect(
      indicatorParams({
        templateId: 'error_free_sessions',
        serviceName: SERVICE,
        scope: 'page',
        pageUrl: 'https://shop/cart',
      }).filter
    ).toBe('session.id: * and service.name: "checkout-web" and entry_page: "/cart"');
  });

  it('keeps the errors of a page view SLO to its page', () => {
    const { params } = getSloBreachLink({ templateId: 'error_free_page_views', pageUrl: '/cart' });
    expect(params.kuery).toContain('attributes.url.template: "/cart"');
    expect(() => fromKueryExpression(params.kuery ?? '')).not.toThrow();
  });

  it('opens the errors of a page view SLO, and the crashes of a mobile one', () => {
    expect(getSloBreachLink({ templateId: 'error_free_page_views' }).tab).toBe('errors');
    expect(getSloBreachLink({ templateId: 'crash_free_sessions' }).tab).toBe('crashes');
  });
});

describe('burn-rate rule', () => {
  it('uses the SLO plugin windows of a 30 day SLO', () => {
    expect(
      getSloBurnRateWindows().map(({ burnRateThreshold, longWindow, shortWindow }) => [
        burnRateThreshold,
        `${longWindow.value}${longWindow.unit}`,
        `${shortWindow.value}${shortWindow.unit}`,
      ])
    ).toEqual([
      [14.4, '1h', '5m'],
      [6, '6h', '30m'],
      [3, '24h', '120m'],
      [1, '72h', '360m'],
    ]);
  });

  it('caps each window at the times the budget burns in its long window', () => {
    expect(getSloBurnRateWindows().map(({ maxBurnRateThreshold }) => maxBurnRateThreshold)).toEqual(
      [720, 120, 30, 10]
    );
  });

  it('is a burn-rate rule of the SLO, tagged as it', () => {
    const { slo, tags } = buildSlo({ templateId: 'lcp', serviceName: SERVICE });
    const body = buildBurnRateRuleBody({ sloId: 'slo-1', name: slo.name, tags });
    expect(body).toMatchObject({
      rule_type_id: SLO_BURN_RATE_RULE_TYPE_ID,
      consumer: 'slo',
      schedule: { interval: '1m' },
      params: { sloId: 'slo-1' },
      tags,
      actions: [],
      enabled: true,
    });
    expect(body.name).toBe('Good LCP (checkout-web) burn rate');
    expect(body.params.windows).toHaveLength(4);
  });
});
