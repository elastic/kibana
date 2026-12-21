/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_TAG_LENGTH } from '@kbn/alerting-v2-constants';
import {
  createRuleDataSchema,
  getBreachEsqlQuery,
  getRecoverEsqlQuery,
  validateEsqlQuery,
} from '@kbn/alerting-v2-schemas';
import { escapeStringValue } from '@kbn/esql-utils';
import qs from 'query-string';
import { MAX_RELEASE_LENGTH } from './filter_lengths';
import { parseAlertRuleQuery } from './alert_rule_query';
import { CRASH_FRAME_RULES } from './mobile/crash_fingerprint';
import { mobileFiltersParam, type MobileFilters } from './mobile/mobile_filters';
import {
  buildAlertGroupViewUrl,
  buildAlertRuleData,
  buildAlertSessionUrl,
  buildAlertViewUrl,
  getAlertTemplateDefaults,
} from './alert_templates';
import {
  ALERT_GROUP_BY_FIELDS,
  ALERT_TEMPLATE_IDS,
  ALERT_WEB_VITALS,
  DEFAULT_ALERT_EVERY,
  DEFAULT_ALERT_LOOKBACK,
  DEFAULT_ALERT_MAX_GROUPS,
  DIGITAL_EXPERIENCE_ALERT_TAG,
  MAX_ALERT_GROUPS,
  TRAFFIC_DROP_DEFAULT_LOOKBACK,
  type AlertGroupByField,
  type CreateAlertRuleInput,
} from './types/alerts';

const include = (value: string): MobileFilters['release'] => [{ value, exclude: false }];
const searchParamsOf = (url: string) => new URLSearchParams(url.split('?')[1]);
const releaseInViewUrl = (release: string) =>
  `${qs.stringify({ mobileFilters: mobileFiltersParam.encode({ release: include(release) }) })}&`;

const GROUPING_COMBINATIONS: ReadonlyArray<readonly [readonly AlertGroupByField[]]> = [
  [[]],
  [['page']],
  [['version']],
  [['environment']],
  [['page', 'version']],
  [['page', 'environment']],
  [['version', 'environment']],
  [['page', 'version', 'environment']],
];

const groupableTemplates = ALERT_TEMPLATE_IDS.filter((id) => id !== 'release_regression');

const sampleInputFor = (
  templateId: (typeof groupableTemplates)[number],
  groupBy: readonly AlertGroupByField[] = []
): CreateAlertRuleInput => {
  const mutableGroupBy = [...groupBy];
  switch (templateId) {
    case 'web_vital':
      return { templateId, serviceName: 'otel-shop', vital: 'lcp', groupBy: mutableGroupBy };
    case 'js_error_rate':
      return { templateId, serviceName: 'otel-shop', groupBy: mutableGroupBy };
    case 'error_group_spike':
      return {
        templateId,
        serviceName: 'otel-shop',
        errorType: 'TypeError',
        groupBy: mutableGroupBy,
      };
    case 'traffic_drop':
      return { templateId, serviceName: 'otel-shop', metric: 'sessions', groupBy: mutableGroupBy };
    case 'mobile_crash_free_sessions':
      return { templateId, serviceName: 'shop-mobile', groupBy: mutableGroupBy };
    case 'mobile_freeze_rate':
      return { templateId, serviceName: 'shop-mobile', freezeKind: 'anr', groupBy: mutableGroupBy };
  }
};

describe('getAlertTemplateDefaults', () => {
  it('uses Core Web Vitals needs-improvement boundaries for LCP, INP, and CLS', () => {
    expect(getAlertTemplateDefaults('web_vital', { vital: 'lcp' })).toMatchObject({
      threshold: 4000,
      every: DEFAULT_ALERT_EVERY,
      lookback: DEFAULT_ALERT_LOOKBACK,
    });
    expect(getAlertTemplateDefaults('web_vital', { vital: 'inp' })).toMatchObject({
      threshold: 500,
      every: DEFAULT_ALERT_EVERY,
      lookback: DEFAULT_ALERT_LOOKBACK,
    });
    expect(getAlertTemplateDefaults('web_vital', { vital: 'cls' })).toMatchObject({
      threshold: 0.25,
      every: DEFAULT_ALERT_EVERY,
      lookback: DEFAULT_ALERT_LOOKBACK,
    });
  });

  it('defaults traffic_drop to a 30m lookback and other groupable rules to 15m', () => {
    expect(getAlertTemplateDefaults('traffic_drop')).toMatchObject({
      every: DEFAULT_ALERT_EVERY,
      lookback: TRAFFIC_DROP_DEFAULT_LOOKBACK,
    });
    for (const id of groupableTemplates.filter((templateId) => templateId !== 'traffic_drop')) {
      expect(getAlertTemplateDefaults(id)).toMatchObject({
        every: DEFAULT_ALERT_EVERY,
        lookback: DEFAULT_ALERT_LOOKBACK,
      });
    }
  });

  it('uses Google Play 0.47% ANR threshold for mobile ANR freeze rate', () => {
    expect(getAlertTemplateDefaults('mobile_freeze_rate', { freezeKind: 'anr' }).threshold).toBe(
      0.0047
    );
    expect(getAlertTemplateDefaults('mobile_freeze_rate', { freezeKind: 'hang' }).threshold).toBe(
      0.01
    );
  });
});

describe('buildAlertRuleData schema and ES|QL validation', () => {
  it.each(['lcp', 'inp', 'cls', 'js_error_rate'] as const)(
    'compares consecutive releases for %s independently per environment',
    (metric) => {
      const input = { templateId: 'release_regression', serviceName: 'shop', metric } as const;
      const rule = buildAlertRuleData(input);
      expect(rule.schedule).toEqual({ every: '15m', lookback: '31d' });
      expect(rule.grouping?.fields).toEqual([
        'application',
        'environment',
        'current_version',
        'previous_version',
      ]);
      const parsed = createRuleDataSchema.safeParse(rule);
      expect(parsed.success ? true : parsed.error.issues).toBe(true);
      const query = getBreachEsqlQuery(rule.query);
      expect(validateEsqlQuery(query)).toBeUndefined();
      expect(parseAlertRuleQuery(query)).toMatchObject({ ...input, threshold: 0.2 });
      expect(query).toContain('MIN(@timestamp)');
      expect(query).toContain('TO_DATETIME(?_tend) - 24 hours');
      expect(query).toContain('samples >= 50');
      expect(query).toContain('previous_value > 0');
      expect(query).toContain('value >= threshold');
      expect(rule.no_data?.strategy).toBe('keep_last');
      for (const field of ['current_version', 'previous_version']) {
        expect(rule.reason?.template).toContain(`{{data.${field}}}`);
      }
      for (const field of ['previous_value', 'current_value']) {
        expect(rule.reason?.template).toContain(`{{data.${field} | round:`);
      }
    }
  );

  it.each(['lcp', 'inp', 'cls'] as const)(
    'floors %s releases on the recorded sessions that reported it, not on the sessions sampling stands for',
    (metric) => {
      const query = getBreachEsqlQuery(
        buildAlertRuleData({ templateId: 'release_regression', serviceName: 'shop', metric }).query
      );
      expect(query).toContain('sessions = COUNT_DISTINCT(session_id)');
      expect(query).not.toContain('session_rate');
    }
  );

  it('floors JS error releases on recorded sessions while the counts stay extrapolated', () => {
    const query = getBreachEsqlQuery(
      buildAlertRuleData({
        templateId: 'release_regression',
        serviceName: 'shop',
        metric: 'js_error_rate',
      }).query
    );
    expect(query).toContain('sessions = SUM(recorded)');
    expect(query).not.toContain('SUM(recorded / session_rate)');
    // Sessions that only sent spans, resource timings or web vitals measure neither count.
    expect(query).toContain(
      'AND (event_name == "exception" OR event_name == "browser.navigation_timing")'
    );
    expect(query).toContain('js_errors = ROUND(SUM(errors / session_rate))');
    expect(query).toContain('page_loads = ROUND(SUM(loads / session_rate))');
  });

  it.each([
    ['lcp', /event_name == "browser\.web_vital" AND .*?== "lcp"/],
    ['inp', /event_name == "browser\.web_vital" AND .*?== "inp"/],
    ['cls', /event_name == "browser\.web_vital" AND .*?== "cls"/],
    ['js_error_rate', /event_name == "exception" OR event_name == "browser\.navigation_timing"/],
  ] as const)(
    'dates %s releases from the events it measures and ignores versions below the floor',
    (metric, measured) => {
      const query = getBreachEsqlQuery(
        buildAlertRuleData({ templateId: 'release_regression', serviceName: 'shop', metric }).query
      );
      // The 31 day branch aggregates the measured events only, not every log and span.
      const firstSighting = new RegExp(
        `\\(WHERE ${measured.source}\\s*\\| STATS first_seen = MIN\\(@timestamp\\), seen = COUNT\\(\\*\\) BY application, environment, app_version\\)`
      );
      expect(query).toMatch(firstSighting);
      // A version with fewer events than the floor is not a release, whether newest or predecessor.
      expect(query).toContain('sightings = MAX(seen)');
      expect(query).toMatch(/\| WHERE sightings >= 50 \| EVAL version_key/);
    }
  );

  describe.each(groupableTemplates)('template %s', (templateId) => {
    it.each(GROUPING_COMBINATIONS)(
      'produces a valid CreateRuleData and ES|QL for grouping %j',
      (groupBy) => {
        const rule = buildAlertRuleData(sampleInputFor(templateId, groupBy));
        const parsed = createRuleDataSchema.safeParse(rule);
        expect(parsed.success ? true : parsed.error.issues).toBe(true);

        const breachQuery = getBreachEsqlQuery(rule.query);
        expect(validateEsqlQuery(breachQuery)).toBeUndefined();

        expect(rule.metadata.tags).toEqual([DIGITAL_EXPERIENCE_ALERT_TAG]);
        expect(rule.metadata).not.toHaveProperty('builder');

        const reparsed = parseAlertRuleQuery(breachQuery);
        expect(reparsed && getBreachEsqlQuery(buildAlertRuleData(reparsed).query)).toBe(
          breachQuery
        );

        const expectedGrouping =
          templateId === 'error_group_spike'
            ? ['application', ...groupBy, 'error_group']
            : ['application', ...groupBy];
        expect(rule.grouping).toEqual({ fields: expectedGrouping });

        // Alert context columns: application, group values, current value, threshold, sample count, view link
        expect(rule.query.base).toContain('application = ');
        expect(rule.query.base).toContain('value = ');
        expect(rule.query.base).toContain('samples = ');
        expect(rule.query.base).toContain('threshold = ');
        expect(rule.query.base).toContain('view_url = ');
        for (const field of groupBy) {
          expect(rule.query.base).toContain(`${field} = `);
          expect(rule.query.base).toContain(`${field} IS NOT NULL`);
          expect(rule.reason?.template).toContain(`{{data.${field}}}`);
        }
        expect(rule.reason?.template).toContain('{{data.application}}');
        expect(rule.reason?.template).toContain('{{data.value}}');
        expect(rule.reason?.template).toContain('{{data.threshold}}');
        expect(rule.reason?.template).toContain('{{data.samples}}');
        expect(rule.reason?.template).toContain('{{data.view_url}}');

        expect(rule.query.breach?.segment).toContain(`LIMIT ${DEFAULT_ALERT_MAX_GROUPS}`);
      }
    );
  });
});

describe('buildAlertRuleData recovery', () => {
  it('recovers once a group stops breaching without a recovery threshold', () => {
    expect(buildAlertRuleData(sampleInputFor('web_vital')).recovery).toEqual({
      strategy: 'no_breach',
    });
  });

  it.each([
    ['web_vital' as const, 3000, 'WHERE value <= 3000'],
    ['traffic_drop' as const, 150, 'WHERE value >= 150'],
  ])('recovers a %s rule at its recovery threshold', (templateId, recoveryThreshold, where) => {
    const rule = buildAlertRuleData({ ...sampleInputFor(templateId), recoveryThreshold });
    expect(createRuleDataSchema.safeParse(rule).success).toBe(true);
    expect(rule.recovery).toEqual({
      strategy: 'condition',
      segment: where,
    });
    const recoveryQuery = getRecoverEsqlQuery(rule.query, rule.recovery) ?? '';
    expect(recoveryQuery).not.toBe('');
    expect(validateEsqlQuery(recoveryQuery)).toBeUndefined();
  });
});

describe('template-specific ES|QL queries', () => {
  it.each(ALERT_WEB_VITALS)('builds web_vital query for %s with current plugin fields', (vital) => {
    const rule = buildAlertRuleData({
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      environment: 'production',
      vital,
      minSamples: 12,
      groupBy: ['page'],
    });
    expect(rule.query.base).toContain('FROM logs-*.otel-*,-logs-rum.replay.otel-*');
    expect(rule.query.base).toContain('telemetry.sdk.language == "webjs"');
    expect(rule.query.base).toContain('resource.attributes.service.name == "otel-shop"');
    expect(rule.query.base).toContain('event_name == "browser.web_vital"');
    expect(rule.query.base).toContain(
      `TO_LOWER(TO_STRING(attributes.browser.web_vital.name)) == "${vital}"`
    );
    expect(rule.query.base).toContain(
      'PERCENTILE(TO_DOUBLE(attributes.browser.web_vital.value), 75)'
    );
    expect(rule.query.breach?.segment).toContain('samples >= 12');
    expect(rule.query.breach?.segment).toContain(
      `value > ${getAlertTemplateDefaults('web_vital', { vital }).threshold}`
    );
    expect(rule.query.breach?.segment).toContain('SORT value DESC');
  });

  it('builds js_error_rate query counting exceptions per page view', () => {
    const rule = buildAlertRuleData({
      templateId: 'js_error_rate',
      serviceName: 'otel-shop',
      threshold: 0.08,
      minSamples: 25,
    });
    expect(rule.query.base).toContain('event_name == "exception"');
    expect(rule.query.base).toContain('event_name == "browser.navigation"');
    expect(rule.query.base).toContain('event_name == "browser.navigation_timing"');
    expect(rule.query.base).toContain('TO_DOUBLE(errors) / samples');
    expect(rule.query.breach?.segment).toContain('samples >= 25 AND value > 0.08');
  });

  it('builds error_group_spike on the fingerprint of the Errors tab, with optional scoping', () => {
    const unscoped = buildAlertRuleData({
      templateId: 'error_group_spike',
      serviceName: 'otel-shop',
      threshold: 15,
    });
    expect(unscoped.query.base).toContain(
      'exception_type = COALESCE(TO_STRING(attributes.exception.type), "")'
    );
    expect(unscoped.query.base).toContain('| EVAL error_group = SHA256(CONCAT(COALESCE(');
    expect(unscoped.query.base).toContain('TO_STRING(`attributes.exception.stacktrace`)');
    expect(unscoped.query.base).toContain('TO_STRING(`attributes.exception.message`)');
    expect(unscoped.grouping?.fields).toEqual(['application', 'error_group']);
    expect(unscoped.query.breach?.segment).toContain('WHERE value > 15');

    const scoped = buildAlertRuleData({
      templateId: 'error_group_spike',
      serviceName: 'otel-shop',
      errorType: 'TypeError',
      errorGroupId: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
    });
    expect(scoped.query.base).toContain('exception_type == "TypeError"');
    expect(scoped.query.base).toContain(
      '| WHERE error_group == "f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa"'
    );
    expect(createRuleDataSchema.safeParse(scoped).success).toBe(true);
  });

  it('prefers nonempty v1 fingerprints before scoping a spike alert to a group', () => {
    const { base } = buildAlertRuleData({
      templateId: 'error_group_spike',
      serviceName: 'otel-shop',
      errorGroupId: 'a'.repeat(64),
    }).query;

    expect(base).toMatch(/^SET unmapped_fields = "NULLIFY";/);
    expect(base).toContain(
      'stored_fingerprint = CASE(TO_STRING(`attributes.browser.error.fingerprint_version`) == "1" AND TO_STRING(`attributes.browser.error.fingerprint`) != "", TO_STRING(`attributes.browser.error.fingerprint`), NULL)'
    );
    expect(base).toContain(
      'REPLACE(CASE(stored_fingerprint IS NULL, TO_STRING(`attributes.exception.stacktrace`), NULL),'
    );
    expect(base).toContain(
      'REPLACE(CASE(stored_fingerprint IS NULL AND COALESCE(stack_body, "") == "", TO_STRING(`attributes.exception.message`), NULL),'
    );
    expect(base).toContain('exception_type, stored_fingerprint, stack_body, no_frames_message');
    expect(base).toContain('exception_type, stored_fingerprint, stack_outline, no_frames_message');
    expect(base).toContain(
      '| EVAL error_group = COALESCE(stored_fingerprint, error_group)\n| WHERE error_group =='
    );
  });

  it('keeps scoped error alerts with long page filters valid and editable', () => {
    const pageUrl = Array.from({ length: 10 }, (_, index) => {
      const path = `/products/${index}/`.padEnd(320, 'x');
      return { value: `${path}?ref=shop`, exclude: index === 9 };
    });
    const input = {
      templateId: 'error_group_spike' as const,
      serviceName: 'otel-shop',
      errorType: 'TypeError',
      errorGroupId: 'a'.repeat(64),
      filters: { pageUrl },
    };
    const rule = buildAlertRuleData(input);
    const parsed = createRuleDataSchema.safeParse(rule);
    expect(parsed.success ? true : parsed.error.issues).toBe(true);
    expect(rule.query.base).toContain(
      'SHA256(filter_page_url) IN ("19cbb59f1d71b11b4f0ea3f60260490de51d983cf526ed6e33257f6ebd4e2a72"'
    );
    expect(rule.query.base).toContain(
      'filter_page_url IS NULL OR NOT SHA256(filter_page_url) IN ("ffade3e5985413464c21c6a55f1cfe468c9d102989cd9a1b04f313d0e5192aef")'
    );
    expect(parseAlertRuleQuery(getBreachEsqlQuery(rule.query))).toMatchObject(input);
  });

  it('applies the frame rules of the Errors tab to the stack trace in the query', () => {
    const { base } = buildAlertRuleData({
      templateId: 'error_group_spike',
      serviceName: 'otel-shop',
      threshold: 15,
    }).query;
    CRASH_FRAME_RULES.browserStack.forEach(({ pattern }) => {
      expect(base).toContain(pattern.replace(/\\/g, '\\\\'));
    });
  });

  it('builds traffic_drop for sessions and page_loads with 30m lookback and keep_last no_data', () => {
    const sessionsRule = buildAlertRuleData({
      templateId: 'traffic_drop',
      serviceName: 'otel-shop',
      metric: 'sessions',
      threshold: 10,
      minSamples: 5,
    });
    expect(sessionsRule.schedule).toEqual({ every: '5m', lookback: '30m' });
    expect(sessionsRule.no_data).toEqual({ strategy: 'keep_last' });
    expect(sessionsRule.query.base).toContain(
      'FROM logs-*.otel-*,-logs-rum.replay.otel-*, traces-*.otel-*'
    );
    expect(sessionsRule.query.base).toContain('COUNT_DISTINCT(session_id) WHERE is_current_half');
    expect(sessionsRule.query.base).toContain(
      'COUNT_DISTINCT(session_id) WHERE NOT is_current_half'
    );
    expect(sessionsRule.query.base).toContain('WHERE samples >= 5 OR value >= 10');
    expect(sessionsRule.query.breach?.segment).toContain('WHERE value < 10');
    expect(sessionsRule.query.breach?.segment).toContain('SORT value ASC');
    expect(createRuleDataSchema.safeParse(sessionsRule).success).toBe(true);

    const pageGroupedSessions = buildAlertRuleData({
      templateId: 'traffic_drop',
      serviceName: 'otel-shop',
      metric: 'sessions',
      groupBy: ['page'],
    });
    expect(pageGroupedSessions.query.base).not.toContain('traces-*.otel-*');
    expect(pageGroupedSessions.query.base).toContain('browser.resource_timing');
    expect(createRuleDataSchema.safeParse(pageGroupedSessions).success).toBe(true);

    const pageLoadsRule = buildAlertRuleData({
      templateId: 'traffic_drop',
      serviceName: 'otel-shop',
      metric: 'page_loads',
      threshold: 20,
      minSamples: 3,
    });
    expect(pageLoadsRule.query.base).toContain('FROM logs-*.otel-*,-logs-rum.replay.otel-*');
    expect(pageLoadsRule.query.base).toContain('event_name == "browser.navigation_timing"');
    expect(pageLoadsRule.query.base).toContain('WHERE samples >= 3 OR value >= 20');
    expect(pageLoadsRule.query.breach?.segment).toContain('WHERE value < 20');
    expect(createRuleDataSchema.safeParse(pageLoadsRule).success).toBe(true);

    const pageContains = { pageContains: [{ value: 'checkout', exclude: false }] };
    expect(
      buildAlertRuleData({
        templateId: 'traffic_drop',
        serviceName: 'otel-shop',
        metric: 'page_loads',
        filters: pageContains,
      }).query.base
    ).toContain('TO_LOWER(attributes.url.full) LIKE "*checkout*"');
    expect(
      buildAlertRuleData({
        templateId: 'traffic_drop',
        serviceName: 'otel-shop',
        metric: 'sessions',
        filters: pageContains,
      }).query.base
    ).not.toContain('LIKE "*checkout*"');
  });

  it('builds mobile_crash_free_sessions excluding JS crashes per #64', () => {
    const rule = buildAlertRuleData({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      environment: 'production',
      osName: 'Android',
      threshold: 0.995,
      minSamples: 50,
      groupBy: ['version'],
    });
    expect(rule.query.base).toContain('FROM traces-*.otel-*, logs-*.otel-*');
    expect(rule.query.base).toContain('event_name IN ("app.crash", "crash")');
    expect(rule.query.base).toContain('JavascriptException');
    expect(rule.query.base).toContain('attributes.elastic.exception.source == "javascript"');
    expect(rule.query.base).toContain('resource.attributes.os.name == "Android"');
    expect(rule.query.base).toContain('1.0 - TO_DOUBLE(crashed_sessions) / samples');
    expect(rule.query.breach?.segment).toContain('samples >= 50 AND value < 0.995');
    expect(rule.query.breach?.segment).toContain('SORT value ASC');
    expect(createRuleDataSchema.safeParse(rule).success).toBe(true);
  });

  it.each(['mobile_crash_free_sessions', 'mobile_freeze_rate'] as const)(
    'selects the documents of %s by the Elastic distro on a mobile OS, not by the SDK name',
    (templateId) => {
      const { base } = buildAlertRuleData({
        templateId,
        serviceName: 'shop-mobile',
        freezeKind: 'anr',
        groupBy: ['version'],
      }).query;

      // The whole condition, so the selector stays ANDed with the service
      expect(base).toContain(
        '| WHERE `resource.attributes.telemetry.distro.name` == "elastic" AND (`resource.attributes.os.name` IN ("Android", "iOS", "iPadOS")) AND COALESCE(`telemetry.sdk.language`, "") != "webjs" AND service.name == "shop-mobile"'
      );
      expect(base).not.toContain('telemetry.sdk.name');
    }
  );

  it('scopes mobile rules and their view to the selected release', () => {
    const rule = buildAlertRuleData({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      release: '8.4.0',
    });
    expect(rule.query.base).toContain('service.version == "8.4.0"');
    expect(rule.query.base).toContain(releaseInViewUrl('8.4.0'));
    expect(createRuleDataSchema.safeParse(rule).success).toBe(true);
  });

  it('makes the view link absolute with the public base URL, for links in notifications', () => {
    const rule = buildAlertRuleData(
      { templateId: 'js_error_rate', serviceName: 'otel-shop' },
      { spaceId: 'obs', publicBaseUrl: 'https://kibana.example.com/kbn' }
    );
    expect(rule.query.base).toContain(
      '"https://kibana.example.com/kbn/s/obs/app/digital_experience/otel-shop?'
    );
    expect(rule.query.base).not.toContain('"/s/obs/app/digital_experience');
  });

  it('does not repeat the release or environment in the view link when also grouped by them', () => {
    const rule = buildAlertRuleData({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      release: '8.4.0',
      environment: 'production',
      groupBy: ['version', 'environment'],
    });
    expect(rule.query.base).toContain(releaseInViewUrl('8.4.0'));
    expect(rule.query.base).toContain('environment=production');
    expect(rule.query.base).not.toContain('REPLACE(REPLACE(version');
    expect(rule.query.base.match(/mobileFilters=/g)).toHaveLength(1);
    expect(rule.query.base).not.toContain('"&environment="');

    const unscoped = buildAlertRuleData({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      groupBy: ['version', 'environment'],
    });
    expect(unscoped.query.base).toContain('"&mobileFilters=');
    expect(unscoped.query.base).toContain('"&environment=", URL_ENCODE_COMPONENT(environment)');
  });

  it('builds mobile_freeze_rate for Android ANRs and iOS hangs per #67', () => {
    const anrRule = buildAlertRuleData({
      templateId: 'mobile_freeze_rate',
      serviceName: 'shop-mobile',
      freezeKind: 'anr',
      groupBy: ['version'],
    });
    expect(anrRule.query.base).toContain('TO_STRING(attributes.elastic.error.kind) == "anr"');
    expect(anrRule.query.base).toContain('attributes.elastic.error.user_perceived');
    expect(anrRule.query.base).toContain('resource.attributes.os.name IN ("Android")');
    expect(anrRule.query.breach?.segment).toContain('value > 0.0047');
    expect(createRuleDataSchema.safeParse(anrRule).success).toBe(true);

    const hangRule = buildAlertRuleData({
      templateId: 'mobile_freeze_rate',
      serviceName: 'shop-mobile',
      freezeKind: 'hang',
      threshold: 0.02,
      minSamples: 30,
      groupBy: ['page'],
    });
    expect(hangRule.query.base).toContain('TO_STRING(attributes.elastic.error.kind) == "hang"');
    expect(hangRule.query.base).toContain('NOT (resource.attributes.os.name IN ("Android")');
    expect(hangRule.query.base).toContain('attributes.app.screen.name');
    expect(hangRule.query.breach?.segment).toContain('samples >= 30 AND value > 0.02');
    expect(createRuleDataSchema.safeParse(hangRule).success).toBe(true);
  });
});

describe('the view KQL query', () => {
  const KUERY = 'user_agent.name : "Chrome" and not url.path : "C:\\temp"';
  const KQL_LINE = `| WHERE KQL(${escapeStringValue(KUERY)})`;
  // A release rule follows every release of the application, so no view filter narrows it.
  const WEB_TEMPLATES = groupableTemplates.filter(
    (templateId) => !templateId.startsWith('mobile_')
  );

  const withKuery = (
    templateId: (typeof groupableTemplates)[number],
    groupBy: readonly AlertGroupByField[] = []
  ): CreateAlertRuleInput => ({ ...sampleInputFor(templateId, groupBy), kuery: KUERY }) as never;

  it.each(WEB_TEMPLATES)(
    'narrows the documents of %s right after its base conditions, as the view does',
    (templateId) => {
      const { query } = buildAlertRuleData(withKuery(templateId));
      const lines = query.base.split('\n');
      const kqlIndex = lines.indexOf(KQL_LINE);

      expect(kqlIndex).toBeGreaterThan(0);
      expect(lines.filter((line) => line.includes('KQL('))).toHaveLength(1);
      // Only the application's conditions come before it, so the KQL reads the raw documents.
      expect(lines.slice(0, kqlIndex).every((line) => !line.startsWith('| EVAL'))).toBe(true);
      expect(lines[kqlIndex - 1]).toMatch(/^\| WHERE /);
      expect(validateEsqlQuery(getBreachEsqlQuery(query))).toBeUndefined();
    }
  );

  it.each([
    ['traffic_drop on sessions, from logs and traces', { metric: 'sessions' as const }],
    ['traffic_drop on page loads', { metric: 'page_loads' as const }],
    ['traffic_drop grouped by page', { metric: 'sessions' as const, groupBy: ['page' as const] }],
  ])('keeps a valid query for %s', (_, extra) => {
    const { query } = buildAlertRuleData({
      templateId: 'traffic_drop',
      serviceName: 'otel-shop',
      kuery: KUERY,
      ...extra,
    });

    expect(query.base).toContain(KQL_LINE);
    expect(validateEsqlQuery(getBreachEsqlQuery(query))).toBeUndefined();
  });

  it('leaves the query as it was for a blank KQL query', () => {
    const input = sampleInputFor('js_error_rate');

    expect(buildAlertRuleData({ ...input, kuery: '   ' } as never).query).toEqual(
      buildAlertRuleData(input).query
    );
  });

  it('links to the view with the KQL query, for the rule and for a firing group', () => {
    const input = { ...sampleInputFor('error_group_spike'), kuery: KUERY } as CreateAlertRuleInput;
    const baseViewUrl = buildAlertViewUrl(input, { spaceId: 'obs' });

    expect(baseViewUrl.split('?')[0]).toBe('/s/obs/app/digital_experience/otel-shop/errors');
    expect(Object.fromEntries(searchParamsOf(baseViewUrl))).toMatchObject({ kuery: KUERY });

    const groupUrl = buildAlertGroupViewUrl({
      serviceName: 'otel-shop',
      templateId: 'error_group_spike',
      baseViewUrl,
      groupValues: { page: '/checkout' },
      spaceId: 'obs',
    });
    expect(Object.fromEntries(searchParamsOf(groupUrl))).toMatchObject({ kuery: KUERY });
  });

  it('puts no KQL query in the link of a rule without one', () => {
    expect(buildAlertViewUrl(sampleInputFor('js_error_rate'))).not.toContain('kuery');
  });
});

describe('grouping cap, view links, tags, and escaping', () => {
  it('caps maxGroups to [1, MAX_ALERT_GROUPS] and deduplicates groupBy in canonical order', () => {
    const cappedHigh = buildAlertRuleData({
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      groupBy: ['environment', 'page', 'page', 'version'],
      maxGroups: 999,
    });
    expect(cappedHigh.grouping?.fields).toEqual(['application', ...ALERT_GROUP_BY_FIELDS]);
    expect(cappedHigh.query.breach?.segment).toContain(`LIMIT ${MAX_ALERT_GROUPS}`);

    const cappedLow = buildAlertRuleData({
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      maxGroups: 0,
    });
    expect(cappedLow.query.breach?.segment).toContain('LIMIT 1');
  });

  it('builds space-aware Digital Experience view URLs for web, error, and mobile templates', () => {
    expect(
      buildAlertViewUrl(
        { templateId: 'web_vital', serviceName: 'otel-shop', environment: 'production' },
        { spaceId: 'obs' }
      )
    ).toBe('/s/obs/app/digital_experience/otel-shop?environment=production&source=otel');

    expect(buildAlertViewUrl({ templateId: 'error_group_spike', serviceName: 'otel-shop' })).toBe(
      '/app/digital_experience/otel-shop/errors?source=otel'
    );

    const mobileUrl = buildAlertViewUrl({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      osName: 'Android',
      release: '2.0.0',
    });
    expect(mobileUrl.split('?')[0]).toBe('/app/digital_experience/shop-mobile');
    expect(Object.fromEntries(searchParamsOf(mobileUrl))).toEqual({
      applicationType: 'mobile',
      mobileFilters: mobileFiltersParam.encode({
        os: include('Android'),
        release: include('2.0.0'),
      }),
      source: 'otel',
    });
  });

  it("puts a mobile group's release in the view link's filters, with the rule's OS", () => {
    const rule = buildAlertRuleData({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      osName: 'Android',
      groupBy: ['version'],
    });
    // The ES|QL writes the release as a quoted rison string, as rison writes `2.0.0`.
    const [before, after] = qs
      .stringify({
        mobileFilters: mobileFiltersParam.encode({
          os: include('Android'),
          release: include('2.0.0'),
        }),
      })
      .split('%272.0.0%27');

    expect(rule.query.base).toContain(escapeStringValue(`&${before}`));
    expect(rule.query.base).toContain(escapeStringValue(after));
    expect(rule.query.base).toContain(`REPLACE(REPLACE(version, "!", "!!"), "'", "!'")`);
    // Both CASE branches use one complete mobileFilters param.
    expect(rule.query.base.match(/mobileFilters=/g)).toHaveLength(2);
    expect(validateEsqlQuery(getBreachEsqlQuery(rule.query))).toBeUndefined();
  });
  it.each([
    ['group_release', "1.0'beta!"],
    ['group_release_ group_release__', '2.0.0'],
  ])(
    "keeps the rule's OS %p apart from the group's release %p in the view link",
    (osName, release) => {
      const { query } = buildAlertRuleData({
        templateId: 'mobile_crash_free_sessions',
        serviceName: 'shop-mobile',
        osName,
        groupBy: ['version'],
      });
      // The view link the ES|QL writes for a group of `release`
      const releaseExpr = `URL_ENCODE_COMPONENT(CONCAT("'", REPLACE(REPLACE(version, "!", "!!"), "'", "!'"), "'"))`;
      const at = query.base.indexOf(releaseExpr);
      const [, before] = query.base.slice(0, at).match(/("(?:[^"\\]|\\.)*"), $/) ?? [];
      const [, after] =
        query.base.slice(at + releaseExpr.length).match(/^, ("(?:[^"\\]|\\.)*")/) ?? [];
      const risonRelease = `'${release.replace(/!/g, '!!').replace(/'/g, "!'")}'`;
      const params = new URLSearchParams(
        `${JSON.parse(before)}${encodeURIComponent(risonRelease)}${JSON.parse(after)}`
      );

      expect(mobileFiltersParam.read(params.get('mobileFilters') ?? undefined)).toEqual({
        os: include(osName),
        release: include(release),
      });
    }
  );

  it("links a mobile group to its release, in the base link's filters", () => {
    const baseViewUrl = buildAlertViewUrl({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      osName: 'iOS',
      release: '1.0.0',
    });

    const groupUrl = buildAlertGroupViewUrl({
      serviceName: 'shop-mobile',
      templateId: 'mobile_crash_free_sessions',
      baseViewUrl,
      groupValues: { version: '2.0.0' },
    });

    expect(
      mobileFiltersParam.read(searchParamsOf(groupUrl).get('mobileFilters') ?? undefined)
    ).toEqual({ os: include('iOS'), release: include('2.0.0') });
    expect(searchParamsOf(groupUrl).has('release')).toBe(false);
  });

  it("keeps a mobile rule's OS in notification links when the grouped release is too long", () => {
    const osOnly = { os: include('iOS') };
    const baseViewUrl = buildAlertViewUrl({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      osName: 'iOS',
    });
    const groupUrl = buildAlertGroupViewUrl({
      serviceName: 'shop-mobile',
      templateId: 'mobile_crash_free_sessions',
      baseViewUrl,
      groupValues: { version: 'x'.repeat(MAX_RELEASE_LENGTH + 1) },
    });

    expect(
      mobileFiltersParam.read(searchParamsOf(groupUrl).get('mobileFilters') ?? undefined)
    ).toEqual(osOnly);
  });

  it("keeps a mobile rule's OS in generated alert links when the grouped release is too long", () => {
    const osOnly = { os: include('iOS') };
    const rule = buildAlertRuleData({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      osName: 'iOS',
      groupBy: ['version'],
    });
    const staticFilters = mobileFiltersParam.encode(osOnly);
    const fallback = `&${qs.stringify({ mobileFilters: staticFilters })}`;

    expect(rule.query.base).toContain(`CASE(LENGTH(version) <= ${MAX_RELEASE_LENGTH}`);
    expect(rule.query.base).toContain(escapeStringValue(fallback));
    expect(validateEsqlQuery(getBreachEsqlQuery(rule.query))).toBeUndefined();
  });

  it('keeps service names longer than a tag', () => {
    const longService = 'a'.repeat(MAX_TAG_LENGTH + 1);
    const rule = buildAlertRuleData({ templateId: 'web_vital', serviceName: longService });
    expect(createRuleDataSchema.safeParse(rule).success).toBe(true);
    expect(parseAlertRuleQuery(getBreachEsqlQuery(rule.query))?.serviceName).toBe(longService);
  });

  it('escapes quotes and backslashes in service names and error types', () => {
    const rule = buildAlertRuleData({
      templateId: 'error_group_spike',
      serviceName: 'shop "v2" \\ prod',
      errorType: 'Err"1',
    });
    expect(createRuleDataSchema.safeParse(rule).success).toBe(true);
    expect(parseAlertRuleQuery(getBreachEsqlQuery(rule.query))).toMatchObject({
      serviceName: 'shop "v2" \\ prod',
      errorType: 'Err"1',
    });
  });

  it('URL-encodes the environment and release group values it adds to the view link', () => {
    const encoded = (column: string) => `URL_ENCODE_COMPONENT(${column})`;
    const rule = buildAlertRuleData({
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'shop-mobile',
      groupBy: ['version', 'environment'],
    });

    expect(rule.query.base).toContain(`"&environment=", ${encoded('environment')}`);
    expect(rule.query.base).toContain(
      encoded(`CONCAT("'", REPLACE(REPLACE(version, "!", "!!"), "'", "!'"), "'")`)
    );
    expect(validateEsqlQuery(getBreachEsqlQuery(rule.query))).toBeUndefined();
  });

  it('includes up to 5 sample_sessions and time range params in every groupable template query', () => {
    for (const templateId of groupableTemplates) {
      const rule = buildAlertRuleData(sampleInputFor(templateId));
      expect(rule.query.base).toContain('sample_sessions = VALUES(session_id)');
      expect(rule.query.base).toContain('MV_SLICE(sample_sessions, 0, 4)');
      expect(rule.query.base).toContain('range_from = TO_STRING(?_tstart)');
      expect(rule.query.base).toContain('range_to = TO_STRING(?_tend)');
    }
  });

  it('builds group-scoped locator URLs and sample session/replay URLs', () => {
    const baseViewUrl = buildAlertViewUrl(
      {
        templateId: 'web_vital',
        serviceName: 'otel-shop',
        filters: { browser: [{ value: 'Chrome', exclude: false }] },
      },
      { spaceId: 'obs' }
    );
    const groupUrl = buildAlertGroupViewUrl({
      serviceName: 'otel-shop',
      templateId: 'web_vital',
      baseViewUrl,
      groupValues: { page: '/checkout', version: '2.1.0', environment: 'production' },
      rangeFrom: '2026-12-07T12:00:00.000Z',
      rangeTo: '2026-12-07T12:15:00.000Z',
      spaceId: 'obs',
    });
    expect(groupUrl).toContain('/s/obs/app/digital_experience/otel-shop?');
    expect(groupUrl).toContain('environment=production');
    expect(groupUrl).toContain('rangeFrom=2026-12-07T12%3A00%3A00.000Z');
    expect(groupUrl).toContain('rangeTo=2026-12-07T12%3A15%3A00.000Z');
    expect(groupUrl).toContain('pageUrl');
    expect(groupUrl).toContain('Chrome');

    expect(
      buildAlertSessionUrl({
        serviceName: 'otel-shop',
        sessionId: 'sess-123',
        focusReplay: true,
        spaceId: 'obs',
      })
    ).toBe('/s/obs/app/digital_experience/otel-shop/sessions/sess-123?focus=replay&source=otel');
  });
});
