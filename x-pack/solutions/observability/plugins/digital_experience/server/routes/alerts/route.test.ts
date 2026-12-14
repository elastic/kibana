/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  ALERTING_V2_API_PRIVILEGES,
  DIGITAL_EXPERIENCE_API_PRIVILEGES,
} from '../../../common/feature';
import { MAX_RELEASE_LENGTH } from '../../../common/filter_lengths';
import { MAX_ALERT_GROUPS } from '../../../common/types/alerts';
import {
  ALERT_RULES_ACTIVE_ENDPOINT,
  ALERT_RULES_CREATE_ENDPOINT,
  ALERT_RULES_LIST_ENDPOINT,
  ALERT_RULES_PREVIEW_ENDPOINT,
  ALERT_RULES_STATUS_ENDPOINT,
  ALERT_RULE_DELETE_ENDPOINT,
  ALERT_RULE_SET_ENABLED_ENDPOINT,
  alertsRouteRepository,
} from './route';

describe('alertsRouteRepository', () => {
  it('requires read privilege for status/preview, Universal Alerting rules read for the list, alerts read for active alerts and rules write for mutations', () => {
    for (const endpoint of [ALERT_RULES_STATUS_ENDPOINT, ALERT_RULES_PREVIEW_ENDPOINT] as const) {
      expect(alertsRouteRepository[endpoint].security).toEqual({
        authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] },
      });
    }
    expect(alertsRouteRepository[ALERT_RULES_LIST_ENDPOINT].security).toEqual({
      authz: {
        requiredPrivileges: [
          DIGITAL_EXPERIENCE_API_PRIVILEGES.read,
          ALERTING_V2_API_PRIVILEGES.rules.read,
        ],
      },
    });
    expect(alertsRouteRepository[ALERT_RULES_ACTIVE_ENDPOINT].security).toEqual({
      authz: {
        requiredPrivileges: [
          DIGITAL_EXPERIENCE_API_PRIVILEGES.read,
          ALERTING_V2_API_PRIVILEGES.rules.read,
          ALERTING_V2_API_PRIVILEGES.alerts.read,
        ],
      },
    });
    for (const endpoint of [
      ALERT_RULES_CREATE_ENDPOINT,
      ALERT_RULE_SET_ENABLED_ENDPOINT,
      ALERT_RULE_DELETE_ENDPOINT,
    ] as const) {
      expect(alertsRouteRepository[endpoint].security).toEqual({
        authz: {
          requiredPrivileges: [
            DIGITAL_EXPERIENCE_API_PRIVILEGES.read,
            ALERTING_V2_API_PRIVILEGES.rules.write,
          ],
        },
      });
    }
  });

  it('validates create payloads including optional custom recovery thresholds', () => {
    const schema = alertsRouteRepository[ALERT_RULES_CREATE_ENDPOINT].params;

    expect(
      schema.safeParse({
        body: {
          templateId: 'web_vital',
          serviceName: 'otel-shop',
          vital: 'lcp',
          name: 'Slow checkout LCP',
          threshold: 4000,
          recoveryThreshold: 3000,
          routingTags: ['digital-experience', 'oncall'],
        },
      }).success
    ).toBe(true);
    // Recovery on the breaching side of threshold is rejected
    expect(
      schema.safeParse({
        body: {
          templateId: 'web_vital',
          serviceName: 'otel-shop',
          threshold: 4000,
          recoveryThreshold: 5000,
        },
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        body: {
          templateId: 'traffic_drop',
          serviceName: 'otel-shop',
          threshold: 10,
          recoveryThreshold: 5,
        },
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        body: {
          templateId: 'traffic_drop',
          serviceName: 'otel-shop',
          threshold: 10,
          recoveryThreshold: 15,
        },
      }).success
    ).toBe(true);
  });

  it('validates preview payloads for all 6 templates and rejects out-of-bounds inputs', () => {
    const schema = alertsRouteRepository[ALERT_RULES_PREVIEW_ENDPOINT].params;

    for (const body of [
      { templateId: 'web_vital', serviceName: 'otel-shop', vital: 'lcp', groupBy: ['page'] },
      { templateId: 'js_error_rate', serviceName: 'otel-shop', threshold: 0.05 },
      { templateId: 'error_group_spike', serviceName: 'otel-shop', errorType: 'TypeError' },
      { templateId: 'traffic_drop', serviceName: 'otel-shop', metric: 'sessions' },
      {
        templateId: 'mobile_crash_free_sessions',
        serviceName: 'shop-mobile',
        osName: 'Android',
        threshold: 0.99,
      },
      {
        templateId: 'mobile_freeze_rate',
        serviceName: 'shop-mobile',
        freezeKind: 'anr',
        threshold: 0.0047,
      },
    ]) {
      expect(schema.safeParse({ body }).success).toBe(true);
    }

    // Invalid template
    expect(
      schema.safeParse({ body: { templateId: 'unknown', serviceName: 'otel-shop' } }).success
    ).toBe(false);
    // maxGroups above cap
    expect(
      schema.safeParse({
        body: {
          templateId: 'web_vital',
          serviceName: 'otel-shop',
          maxGroups: MAX_ALERT_GROUPS + 1,
        },
      }).success
    ).toBe(false);
    // Rate threshold > 1 on mobile templates
    expect(
      schema.safeParse({
        body: {
          templateId: 'mobile_crash_free_sessions',
          serviceName: 'shop-mobile',
          threshold: 2,
        },
      }).success
    ).toBe(false);
    // Lookback past the preview's longest window
    expect(
      schema.safeParse({
        body: { templateId: 'web_vital', serviceName: 'otel-shop', lookback: '365d' },
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        body: { templateId: 'web_vital', serviceName: 'otel-shop', lookback: '24h' },
      }).success
    ).toBe(true);
  });

  it('counts a release in code points for preview and creation, as the mobile filters do', () => {
    const boundaryRelease = `${'v'.repeat(MAX_RELEASE_LENGTH - 1)}😀`;
    const longRelease = `${'v'.repeat(MAX_RELEASE_LENGTH)}😀`;

    for (const endpoint of [ALERT_RULES_PREVIEW_ENDPOINT, ALERT_RULES_CREATE_ENDPOINT] as const) {
      const parse = (release: string) =>
        alertsRouteRepository[endpoint].params.safeParse({
          body: { templateId: 'mobile_crash_free_sessions', serviceName: 'shop-mobile', release },
        }).success;

      expect(parse(boundaryRelease)).toBe(true);
      expect(parse(longRelease)).toBe(false);
    }
  });

  it('returns status from getAlertsServices when feature flag is enabled', async () => {
    const handler = alertsRouteRepository[ALERT_RULES_STATUS_ENDPOINT].handler as unknown as (
      resources: unknown
    ) => Promise<unknown>;

    const result = await handler({
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
      context: {
        core: Promise.resolve({
          featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
          uiSettings: { globalClient: { get: jest.fn().mockResolvedValue(true) } },
        }),
      },
      getAlertsServices: jest.fn().mockResolvedValue({ alertingVTwo: undefined }),
    });

    expect(result).toEqual({ available: false });

    const disabledResult = await handler({
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
      context: {
        core: Promise.resolve({
          featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
          uiSettings: { globalClient: { get: jest.fn().mockResolvedValue(false) } },
        }),
      },
      getAlertsServices: jest.fn().mockResolvedValue({ alertingVTwo: {} }),
    });

    expect(disabledResult).toEqual({ available: false });
  });

  it('lists rules when query params are omitted', async () => {
    const handler = alertsRouteRepository[ALERT_RULES_LIST_ENDPOINT].handler as unknown as (
      resources: unknown
    ) => Promise<unknown>;

    const result = await handler({
      params: {},
      request: {},
      logger: loggingSystemMock.createLogger(),
      isCrossProjectSearch: () => false,
      context: {
        core: Promise.resolve({
          featureFlags: { getBooleanValue: jest.fn().mockResolvedValue(true) },
          uiSettings: { globalClient: { get: jest.fn().mockResolvedValue(true) } },
        }),
      },
      getAlertsServices: jest.fn().mockResolvedValue({ alertingVTwo: undefined }),
    });

    expect(result).toEqual({ available: false, rules: [] });
  });

  it('validates ruleId path params on PATCH and DELETE routes', () => {
    expect(
      alertsRouteRepository[ALERT_RULE_SET_ENABLED_ENDPOINT].params.safeParse({
        path: { ruleId: 'rule-123' },
        body: { enabled: false },
      }).success
    ).toBe(true);
    expect(
      alertsRouteRepository[ALERT_RULE_DELETE_ENDPOINT].params.safeParse({
        path: { ruleId: 'rule-123' },
      }).success
    ).toBe(true);
  });
});
