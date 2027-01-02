/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pick } from 'lodash';
import { getBreachEsqlQuery, getRecoverEsqlQuery } from '@kbn/alerting-v2-schemas';
import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { readDigitalExperienceViewArtifact } from './alert_artifact';
import { alertServiceNameFromQuery, parseAlertRule, parseAlertRuleQuery } from './alert_rule_query';
import { buildAlertRuleData, type AlertViewUrlOptions } from './alert_templates';
import type { CreateAlertRuleInput } from './types/alerts';

const OPTIONS: AlertViewUrlOptions = {
  spaceId: 'team',
  publicBaseUrl: 'https://kb.example.com/kb',
};

const queriesOf = (input: CreateAlertRuleInput) => {
  const rule = buildAlertRuleData(input, OPTIONS);
  return {
    breach: getBreachEsqlQuery(rule.query),
    recovery: getRecoverEsqlQuery(rule.query, rule.recovery),
    viewPath: readDigitalExperienceViewArtifact(rule.artifacts)?.view_path,
  };
};

const cases: Array<[string, CreateAlertRuleInput]> = [
  [
    'a scoped release comparison with a custom percentage',
    {
      templateId: 'release_regression',
      metric: 'js_error_rate',
      serviceName: 'shop',
      environment: 'staging & test',
      threshold: 0.25,
    },
  ],
  [
    'a web vital scoped by the view KQL query',
    {
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      kuery: 'user_agent.name : "Chrome" and not url.path : "/a&b?c=1"',
    },
  ],
  [
    'an error group spike scoped by the view KQL query and filters',
    {
      templateId: 'error_group_spike',
      serviceName: 'otel-shop',
      errorType: 'TypeError',
      kuery: 'os.name : "iOS"',
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
    },
  ],
  ['a web vital with defaults', { templateId: 'web_vital', serviceName: 'otel-shop' }],
  [
    'a scoped, grouped web vital with filters and a custom recovery',
    {
      templateId: 'web_vital',
      serviceName: 'shop "web" / ünïcode & co',
      environment: 'prod & staging',
      vital: 'inp',
      threshold: 350,
      recoveryThreshold: 200,
      minSamples: 12,
      maxGroups: 7,
      groupBy: ['environment', 'page', 'version'],
      filters: {
        browser: [{ value: 'Chrome', exclude: false }],
        pageUrl: [{ value: '/checkout?step=1', exclude: true }],
      },
    },
  ],
  [
    'a CLS rule',
    { templateId: 'web_vital', serviceName: 'otel-shop', vital: 'cls', threshold: 0.1 },
  ],
  [
    'a JS error rate',
    {
      templateId: 'js_error_rate',
      serviceName: 'otel-shop',
      environment: ENVIRONMENT_NOT_DEFINED_VALUE,
      threshold: 0.02,
      recoveryThreshold: 0.01,
      minSamples: 40,
      groupBy: ['version'],
      filters: { country: [{ value: 'DE', exclude: false }] },
    },
  ],
  [
    'an error group spike scoped to one group',
    {
      templateId: 'error_group_spike',
      serviceName: 'otel-shop',
      errorType: 'TypeError: "x"\nis \\ undefined',
      errorGroupId: 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa',
      threshold: 25,
      groupBy: ['page'],
    },
  ],
  [
    'an error group spike over every group',
    { templateId: 'error_group_spike', serviceName: 'otel-shop', threshold: 3 },
  ],
  [
    'a sessions drop',
    {
      templateId: 'traffic_drop',
      serviceName: 'otel-shop',
      threshold: 2,
      recoveryThreshold: 4,
      minSamples: 20,
      groupBy: ['environment'],
    },
  ],
  [
    'a page-grouped sessions drop with filters',
    {
      templateId: 'traffic_drop',
      serviceName: 'otel-shop',
      metric: 'sessions',
      groupBy: ['page'],
      filters: { browser: [{ value: 'Firefox', exclude: true }] },
    },
  ],
  [
    'a page loads drop',
    { templateId: 'traffic_drop', serviceName: 'otel-shop', metric: 'page_loads', threshold: 10 },
  ],
  [
    'a crash-free sessions rule scoped to an OS and release',
    {
      templateId: 'mobile_crash_free_sessions',
      serviceName: 'mobile-shop',
      environment: 'prod',
      osName: 'Android',
      release: '2.3.0+build 7',
      threshold: 0.995,
      recoveryThreshold: 0.999,
      minSamples: 30,
      groupBy: ['page'],
    },
  ],
  [
    'a crash-free sessions rule grouped by version',
    { templateId: 'mobile_crash_free_sessions', serviceName: 'mobile-shop', groupBy: ['version'] },
  ],
  [
    'an ANR rate',
    { templateId: 'mobile_freeze_rate', serviceName: 'mobile-shop', freezeKind: 'anr' },
  ],
  [
    'a hang rate',
    {
      templateId: 'mobile_freeze_rate',
      serviceName: 'mobile-shop',
      freezeKind: 'hang',
      threshold: 0.03,
      recoveryThreshold: 0.02,
      osName: 'iOS',
      groupBy: ['environment', 'version'],
    },
  ],
];

describe('parseAlertRuleQuery', () => {
  it.each(cases)('reads back %s', (_, input) => {
    const { breach, recovery, viewPath } = queriesOf(input);
    const parsed = parseAlertRuleQuery(breach, recovery, viewPath);

    expect(parsed).not.toBeNull();
    expect(queriesOf(parsed as CreateAlertRuleInput)).toEqual({ breach, recovery, viewPath });
    expect(parsed).toMatchObject({
      templateId: input.templateId,
      serviceName: input.serviceName,
      ...(input.recoveryThreshold !== undefined
        ? { recoveryThreshold: input.recoveryThreshold }
        : {}),
    });
  });

  it('reads back a stored rule', () => {
    const input: CreateAlertRuleInput = {
      templateId: 'js_error_rate',
      serviceName: 'otel-shop',
      threshold: 0.1,
      recoveryThreshold: 0.05,
    };

    expect(parseAlertRule(buildAlertRuleData(input))).toEqual({
      ...input,
      minSamples: 10,
      maxGroups: 50,
    });
  });

  it('reads a signal rule, whose query holds the breach condition', () => {
    const { query } = buildAlertRuleData({ templateId: 'web_vital', serviceName: 'otel-shop' });

    expect(parseAlertRuleQuery(`${query.base}\n| ${query.breach?.segment}`)).toMatchObject({
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      vital: 'lcp',
    });
  });

  it.each([
    ['without a scope', {}],
    ['scoped to an OS and release', { osName: 'i"OS\\', release: '1.0 "rc"' }],
  ])(
    'reads a mobile rule %s, whose service name looks like an OS condition',
    (_, scope: { osName?: string; release?: string }) => {
      const serviceName = 'shop resource.attributes.os.name == "Android" service.version == "9"';
      const { breach } = queriesOf({
        templateId: 'mobile_crash_free_sessions',
        serviceName,
        ...scope,
      });
      const parsed = parseAlertRuleQuery(breach);

      expect(parsed?.serviceName).toBe(serviceName);
      expect(pick(parsed, ['osName', 'release'])).toEqual(scope);
    }
  );

  it('does not read comparison-like text at the end of a service name as mobile scope', () => {
    const serviceName = 'shop resource.attributes.os.name == ';
    const { breach } = queriesOf({
      templateId: 'mobile_crash_free_sessions',
      serviceName,
    });
    const parsed = parseAlertRuleQuery(breach);

    expect(parsed?.serviceName).toBe(serviceName);
    expect(pick(parsed, ['osName', 'release'])).toEqual({});
  });

  it('ignores a recovery on the breaching side', () => {
    const { breach } = queriesOf({ templateId: 'web_vital', serviceName: 'otel-shop' });

    expect(parseAlertRuleQuery(breach, `${breach} | WHERE value >= 1000`)).not.toHaveProperty(
      'recoveryThreshold'
    );
  });

  it.each([
    ['a query of another rule', 'FROM logs-* | STATS value = COUNT(*) | WHERE value > 5'],
    [
      'a template query without its view link',
      'FROM logs-* | STATS crashed_sessions = COUNT_DISTINCT(session_id) | LIMIT 5',
    ],
  ])('returns null for %s', (_, query) => {
    expect(parseAlertRuleQuery(query)).toBeNull();
  });

  it('extracts serviceName from view_url or service.name filter even when a query is customized', () => {
    expect(
      alertServiceNameFromQuery(
        'FROM logs-* | WHERE resource.attributes.service.name == "otel-shop" | STATS value = COUNT(*)'
      )
    ).toBe('otel-shop');
    expect(
      alertServiceNameFromQuery('FROM traces-* | WHERE service.name == "mobile \\"v2\\""')
    ).toBe('mobile "v2"');
    expect(alertServiceNameFromQuery('FROM logs-* | STATS value = COUNT(*)')).toBeNull();
  });
});
