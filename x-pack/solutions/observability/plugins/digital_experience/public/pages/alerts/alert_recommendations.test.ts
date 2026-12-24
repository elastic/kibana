/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBreachEsqlQuery } from '@kbn/alerting-v2-schemas';
import { readDigitalExperienceViewArtifact } from '../../../common/alert_artifact';
import { buildAlertRuleData } from '../../../common/alert_templates';
import { getRuleCoverage, getRecommendations, previewEpisodes } from './alert_recommendations';

const scope = { serviceName: 'shop', environment: 'production', isMobile: false };
const builtRule = buildAlertRuleData(
  { ...scope, templateId: 'web_vital', vital: 'inp' },
  { spaceId: 'obs', publicBaseUrl: 'https://example.org' }
);
const rule = {
  id: 'rule',
  name: 'INP',
  enabled: true,
  every: '5m',
  lookback: '15m',
  query: getBreachEsqlQuery(builtRule.query),
  viewPath: readDigitalExperienceViewArtifact(builtRule.artifacts)?.view_path,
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

  it('includes quiet nights in the traffic floor without counting them as observed history', () => {
    const traffic = Array.from({ length: 672 }, (_, i) => (i % 96 < 82 ? 100 : null));
    const [row] = getRecommendations(scope, ['traffic'], { traffic });
    expect(row).toMatchObject({ selected: false, threshold: 5 });
    expect(previewEpisodes('traffic', traffic, row.threshold).count).toBe(7);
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

  it.each(['inp', 'js_error_rate'] as const)(
    'keeps release regressions for %s separate from fixed-threshold coverage',
    (metric) => {
      const query = getBreachEsqlQuery(
        buildAlertRuleData({ ...scope, templateId: 'release_regression', metric }).query
      );
      expect(getRuleCoverage(scope, [{ ...rule, query }])).toEqual(getRuleCoverage(scope, []));
    }
  );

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
    ['inline page', rule.query.replace(' | STATS', ' AND url.full == "https://shop/cart" | STATS')],
  ])('does not trust a stale view URL after a change to the %s scope', (_, query) => {
    expect(query).not.toBe(rule.query);
    expect(getRuleCoverage(scope, [{ ...rule, query }]).missing).toContain('inp');
  });

  it('keeps coverage across changes to measurement predicates and computed fields', () => {
    const query = rule.query.replace('IS NOT NULL', '> 0');
    expect(query).not.toBe(rule.query);
    expect(getRuleCoverage(scope, [{ ...rule, query }]).missing).not.toContain('inp');
    const mobile = { ...scope, isMobile: true };
    const crash = getBreachEsqlQuery(
      buildAlertRuleData({ ...mobile, templateId: 'mobile_crash_free_sessions' }).query
    );
    const older = crash.replace('"javascript"', '"js"');
    expect(older).not.toBe(crash);
    expect(getRuleCoverage(mobile, [{ ...rule, query: older }]).missing).not.toContain('crash');
  });

  it('keeps all-environment aggregates separate from production rules', () => {
    const all = { ...scope, environment: undefined };
    const query = getBreachEsqlQuery(
      buildAlertRuleData({ ...all, templateId: 'web_vital', vital: 'inp' }).query
    );
    expect(getRuleCoverage(scope, [{ ...rule, query }]).missing).toContain('inp');
    expect(getRuleCoverage(all, [rule]).missing).toContain('inp');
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
