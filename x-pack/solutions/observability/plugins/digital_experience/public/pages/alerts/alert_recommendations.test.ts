/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBreachEsqlQuery } from '@kbn/alerting-v2-schemas';
import { buildAlertRuleData } from '../../../common/alert_templates';
import { getRuleCoverage, getRecommendations, previewEpisodes } from './alert_recommendations';

const scope = { serviceName: 'shop', environment: 'production', isMobile: false };
const rule = {
  id: 'rule',
  name: 'INP',
  enabled: true,
  every: '5m',
  lookback: '15m',
  query: getBreachEsqlQuery(
    buildAlertRuleData(
      { ...scope, templateId: 'web_vital', vital: 'inp' },
      { spaceId: 'obs', publicBaseUrl: 'https://example.org' }
    ).query
  ),
};

describe('alert recommendations', () => {
  it('uses template thresholds for sparse signals and holds back traffic', () => {
    const rows = getRecommendations(scope, getRuleCoverage(scope, []).missing, {
      lcp: [5000],
      traffic: Array(672).fill(1),
    });
    expect(rows.map(({ signal, threshold, selected }) => [signal, threshold, selected])).toEqual([
      ['lcp', 4000, true],
      ['inp', 500, true],
      ['js', 0.05, true],
      ['traffic', 5, false],
    ]);
  });

  it('uses the upper tail of eligible vital windows and ignores isolated outliers', () => {
    const lcp = Array(672).fill(4123);
    lcp[20] = 12000;
    const rows = getRecommendations(scope, ['lcp', 'inp'], { lcp, inp: Array(672).fill(290) });
    expect(rows[0].threshold).toBe(4200);
    expect(rows[1].threshold).toBe(500);
  });

  it('does not duplicate a scoped template or exclude another environment', () => {
    expect(getRuleCoverage(scope, [rule]).missing).toEqual(['lcp', 'js', 'traffic']);
    expect(getRuleCoverage({ ...scope, environment: 'test' }, [rule]).missing).toHaveLength(4);
  });

  it('counts each disabled signal once, even with several matching rules', () => {
    const disabled = { ...rule, enabled: false };
    const coverage = getRuleCoverage(scope, [disabled, { ...disabled, id: 'other' }]);
    expect(coverage.disabled).toEqual([disabled]);
    expect(coverage.missing).toEqual(['lcp', 'js', 'traffic']);
  });

  it('treats a signal as covered if any matching rule is enabled', () => {
    const disabled = { ...rule, enabled: false, id: 'disabled' };
    expect(getRuleCoverage(scope, [disabled, rule])).toEqual({
      missing: ['lcp', 'js', 'traffic'],
      disabled: [],
    });
  });

  it('does not infer application-wide coverage from a grouped rule', () => {
    const query = getBreachEsqlQuery(
      buildAlertRuleData({ ...scope, templateId: 'web_vital', vital: 'inp', groupBy: ['page'] })
        .query
    );
    expect(getRuleCoverage(scope, [{ ...rule, query }]).missing).toContain('inp');
  });

  it.each([
    ['application', rule.query.replace('"shop"', '"checkout"')],
    ['environment', rule.query.replaceAll('"production"', '"staging"')],
    ['page', rule.query.replace('| STATS', '| WHERE url.full == "https://shop/cart" | STATS')],
  ])('does not trust a stale view URL after a change to the %s scope', (_, query) => {
    expect(query).not.toBe(rule.query);
    expect(getRuleCoverage(scope, [{ ...rule, query }]).missing).toContain('inp');
  });

  it('recognizes existing rules with custom thresholds, sample floors and schedules', () => {
    const custom = [
      { ...rule, query: rule.query.replaceAll('500', '650') },
      { ...rule, query: rule.query + ' | LIMIT 1' },
      { ...rule, query: rule.query.replace('samples >= 5', 'samples >= 20') },
      { ...rule, every: '1h' },
      { ...rule, lookback: '1h' },
    ];
    for (const existing of custom) {
      expect(getRuleCoverage(scope, [existing]).missing).not.toContain('inp');
    }
  });

  it('distinguishes session coverage from a page-load traffic rule', () => {
    const trafficRule = {
      ...rule,
      lookback: '30m',
      query: getBreachEsqlQuery(
        buildAlertRuleData({ ...scope, templateId: 'traffic_drop', metric: 'sessions' }).query
      ),
    };
    expect(getRuleCoverage(scope, [trafficRule]).missing).not.toContain('traffic');
    const query = getBreachEsqlQuery(
      buildAlertRuleData({ ...scope, templateId: 'traffic_drop', metric: 'page_loads' }).query
    );
    expect(getRuleCoverage(scope, [{ ...trafficRule, query }]).missing).toContain('traffic');
  });

  it('offers ANR only for Android and hang rate for iOS', () => {
    const signals = (platforms: Array<'ios' | 'android'>) =>
      getRuleCoverage({ ...scope, isMobile: true, platforms }, []).missing;
    expect(signals(['ios'])).toEqual(['crash', 'hang']);
    expect(signals(['android', 'ios'])).toEqual(['crash', 'anr']);
  });

  it('counts transitions and distinguishes missing data from a traffic outage', () => {
    expect(previewEpisodes('lcp', [4100, 4500, 4000, 5000], 4000)).toEqual({
      count: 2,
      latestBreach: true,
    });
    expect(previewEpisodes('traffic', [null, 0, 20, null, null, 10, 1], 5).count).toBe(2);
    expect(previewEpisodes('traffic', [20, null, null], 5)).toEqual({
      count: 1,
      latestBreach: false,
    });
    expect(previewEpisodes('crash', [1, 0.99, 0.98, 0.97], 0.99).count).toBe(1);
    expect(previewEpisodes('inp', [null], 500).count).toBeUndefined();
  });
});
