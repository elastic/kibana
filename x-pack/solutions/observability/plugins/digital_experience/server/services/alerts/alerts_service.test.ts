/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTING_V2_ENABLED_SETTING_ID } from '@kbn/alerting-v2-constants';
import type { AlertingServerStart, RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { uiSettingsServiceMock } from '@kbn/core-ui-settings-server-mocks';
import {
  DIGITAL_EXPERIENCE_VIEW_ARTIFACT_ID,
  DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE,
} from '../../../common/alert_artifact';
import { buildAlertRuleData } from '../../../common/alert_templates';
import { DIGITAL_EXPERIENCE_ALERT_TAG } from '../../../common/types/alerts';
import {
  createAlertRule,
  getAlertRulesStatus,
  getAlertSampleSessions,
  listActiveAlerts,
  listAlertRules,
  type AlertsServices,
} from './alerts_service';

const makeRequest = (spaceId = 'default'): KibanaRequest =>
  ({ spaceId }) as unknown as KibanaRequest;

const makeRuleResponse = (id: string, overrides: Partial<RuleResponse> = {}): RuleResponse => {
  const data = buildAlertRuleData({
    templateId: 'web_vital',
    serviceName: 'otel-shop',
    vital: 'lcp',
  });
  return {
    ...data,
    id,
    version: 1,
    enabled: data.enabled ?? true,
    created_by: null,
    created_at: '2026-12-07T10:00:00.000Z',
    updated_by: null,
    updated_at: '2026-12-07T10:00:00.000Z',
    ...overrides,
  };
};

const makeServices = (client: Partial<RulesClientApi>): AlertsServices => ({
  alertingVTwo: {
    getRulesClientWithRequest: jest.fn().mockResolvedValue(client),
  } as unknown as AlertingServerStart,
});

const makeGlobalUiSettings = (enabled = true) => {
  const client = uiSettingsServiceMock.createClient();
  client.get.mockImplementation(async (key: string) =>
    key === ALERTING_V2_ENABLED_SETTING_ID ? enabled : undefined
  );
  return client;
};

describe('alerts_service', () => {
  it('reports status based on alertingVTwo availability and alerting:v2:enabled setting', async () => {
    await expect(
      getAlertRulesStatus({
        services: { alertingVTwo: undefined },
        globalUiSettings: makeGlobalUiSettings(true),
      })
    ).resolves.toEqual({ available: false });
    await expect(
      getAlertRulesStatus({
        services: makeServices({}),
        globalUiSettings: makeGlobalUiSettings(false),
      })
    ).resolves.toEqual({ available: false });
    await expect(
      getAlertRulesStatus({
        services: makeServices({}),
        globalUiSettings: makeGlobalUiSettings(true),
      })
    ).resolves.toEqual({ available: true });
  });

  it('returns unavailable empty list and throws 503 on creation when alertingVTwo is unavailable or disabled', async () => {
    const unavailable: AlertsServices = { alertingVTwo: undefined };
    await expect(
      listAlertRules({
        services: unavailable,
        request: makeRequest(),
        globalUiSettings: makeGlobalUiSettings(true),
      })
    ).resolves.toEqual({
      available: false,
      rules: [],
    });

    const disabledSettings = makeGlobalUiSettings(false);
    const services = makeServices({});
    await expect(
      listAlertRules({ services, request: makeRequest(), globalUiSettings: disabledSettings })
    ).resolves.toEqual({ available: false, rules: [] });
    await expect(
      createAlertRule({
        services,
        request: makeRequest(),
        globalUiSettings: disabledSettings,
        input: { templateId: 'web_vital', serviceName: 'otel-shop', vital: 'lcp' },
      })
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 503 } });
  });

  it('lists only Digital Experience rules and filters by serviceName', async () => {
    const shopRule = makeRuleResponse('rule-shop');
    const docsRule = makeRuleResponse('rule-docs', {
      ...buildAlertRuleData({ templateId: 'traffic_drop', serviceName: 'docs-web' }),
    });
    const foreignRule = makeRuleResponse('rule-other', {
      metadata: {
        name: 'Foreign rule',
        tags: ['other-tag'],
        routing_tags: [],
      },
    });
    const findRules = jest.fn().mockResolvedValue({
      items: [shopRule, docsRule, foreignRule],
      total: 3,
      page: 1,
      per_page: 100,
    });
    const services = makeServices({ findRules });

    const all = await listAlertRules({
      services,
      request: makeRequest(),
      globalUiSettings: makeGlobalUiSettings(),
    });
    expect(all.available).toBe(true);
    expect(all.rules.map((r) => r.id)).toEqual(['rule-shop', 'rule-docs']);
    expect(findRules).toHaveBeenCalledWith({
      filter: `metadata.tags: "${DIGITAL_EXPERIENCE_ALERT_TAG}"`,
      page: 1,
      perPage: 100,
      sortField: 'name',
      sortOrder: 'asc',
    });

    const filtered = await listAlertRules({
      services,
      request: makeRequest(),
      globalUiSettings: makeGlobalUiSettings(),
      serviceName: 'docs-web',
    });
    expect(filtered.rules.map((r) => r.id)).toEqual(['rule-docs']);
    expect(filtered.rules[0]).toMatchObject({
      templateId: 'traffic_drop',
      serviceName: 'docs-web',
    });
  });

  it.each([1000, 1001])(
    'reports truncation before filtering %i rules by application',
    async (total) => {
      const other = makeRuleResponse('other', {
        metadata: { name: 'Other', tags: [], routing_tags: [] },
      });
      const findRules = jest.fn().mockResolvedValue({ items: Array(100).fill(other), total });
      const result = await listAlertRules({
        services: makeServices({ findRules }),
        request: makeRequest(),
        globalUiSettings: makeGlobalUiSettings(),
        serviceName: 'shop',
      });
      expect(findRules).toHaveBeenCalledTimes(10);
      expect(result.rules).toEqual([]);
      expect(result.truncated).toBe(total > 1000);
    }
  );

  it('creates a plain ES|QL rule with the Digital Experience tag and view artifact', async () => {
    const createdRule = makeRuleResponse('rule-new');
    const createRule = jest.fn().mockResolvedValue(createdRule);
    const services: AlertsServices = {
      ...makeServices({ createRule }),
      publicBaseUrl: 'https://kibana.example.com/kbn',
    };

    const summary = await createAlertRule({
      services,
      request: makeRequest('obs'),
      globalUiSettings: makeGlobalUiSettings(),
      input: {
        templateId: 'web_vital',
        serviceName: 'otel-shop',
        vital: 'lcp',
        threshold: 3500,
        recoveryThreshold: 2500,
      },
    });

    expect(createRule).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metadata: expect.objectContaining({
          tags: [DIGITAL_EXPERIENCE_ALERT_TAG],
        }),
        recovery: { strategy: 'condition', segment: 'WHERE value <= 2500' },
        artifacts: [
          expect.objectContaining({
            id: DIGITAL_EXPERIENCE_VIEW_ARTIFACT_ID,
            type: DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE,
            data: expect.objectContaining({
              view_path: expect.stringContaining(
                'https://kibana.example.com/kbn/s/obs/app/digital_experience/otel-shop'
              ),
            }),
          }),
        ],
      }),
    });
    expect(createRule.mock.calls[0][0].data.query.base).not.toContain('view_url');
    expect(createRule.mock.calls[0][0].data.metadata).not.toHaveProperty('builder');
    expect(summary).toMatchObject({
      id: 'rule-new',
      templateId: 'web_vital',
      serviceName: 'otel-shop',
      viewPath: expect.stringContaining('/app/digital_experience/otel-shop'),
    });
  });

  it('reads the template and application from the query, even when customized in ES|QL', async () => {
    const shopRule = makeRuleResponse('rule-shop', {
      metadata: {
        name: 'Renamed',
        tags: [DIGITAL_EXPERIENCE_ALERT_TAG, 'digital-experience:app:docs-web'],
      },
    });
    const customRule = makeRuleResponse('rule-custom', {
      metadata: {
        name: 'Custom ES|QL',
        tags: [DIGITAL_EXPERIENCE_ALERT_TAG],
      },
      query: {
        base: 'FROM logs-* | WHERE resource.attributes.service.name == "otel-shop" | STATS value = COUNT(*)',
        breach: { segment: 'WHERE value > 10' },
      },
    });
    const findRules = jest
      .fn()
      .mockResolvedValue({ items: [shopRule, customRule], total: 2, page: 1, per_page: 100 });

    const { rules } = await listAlertRules({
      services: makeServices({ findRules }),
      request: makeRequest(),
      globalUiSettings: makeGlobalUiSettings(),
      serviceName: 'otel-shop',
    });
    expect(rules).toEqual([
      expect.objectContaining({
        id: 'rule-shop',
        templateId: 'web_vital',
        serviceName: 'otel-shop',
      }),
      expect.objectContaining({
        id: 'rule-custom',
        templateId: null,
        serviceName: 'otel-shop',
      }),
    ]);
  });

  it('creates a release rule with the fixed schedule and release pair grouping', async () => {
    const input = {
      templateId: 'release_regression',
      serviceName: 'shop',
      metric: 'inp',
      threshold: 0.2,
    } as const;
    const result = await createAlertRule({
      services: makeServices({ createRule: async ({ data }) => makeRuleResponse('rollout', data) }),
      request: makeRequest(),
      globalUiSettings: makeGlobalUiSettings(),
      input,
    });

    expect(result).toMatchObject({
      templateId: 'release_regression',
      serviceName: 'shop',
      every: '15m',
      lookback: '31d',
      groupingFields: ['application', 'environment', 'current_version', 'previous_version'],
    });
  });

  it('leaves out a rule whose Digital Experience tag was removed', async () => {
    const shopRule = makeRuleResponse('rule-shop');
    const untaggedRule = { ...shopRule, metadata: { ...shopRule.metadata, tags: [] } };
    const findRules = jest
      .fn()
      .mockResolvedValue({ items: [untaggedRule], total: 1, page: 1, per_page: 100 });

    const { rules } = await listAlertRules({
      services: makeServices({ findRules }),
      request: makeRequest(),
      globalUiSettings: makeGlobalUiSettings(),
    });
    expect(rules).toEqual([]);
  });

  it('rejects a rule before creating it if the scoped query is too long to save', async () => {
    const createRule = jest.fn();
    const browser = Array.from({ length: 12 }, (_, index) => ({
      value: `browser-${index}-`.padEnd(1000, 'x'),
      exclude: false,
    }));

    await expect(
      createAlertRule({
        services: makeServices({ createRule }),
        request: makeRequest(),
        globalUiSettings: makeGlobalUiSettings(),
        input: { templateId: 'error_group_spike', serviceName: 'shop', filters: { browser } },
      })
    ).rejects.toMatchObject({ output: { statusCode: 400 } });
    expect(createRule).not.toHaveBeenCalled();
  });

  it('counts active alerts per application from Universal Alerting events', async () => {
    const shopRule = makeRuleResponse('rule-shop', {
      ...buildAlertRuleData({
        templateId: 'web_vital',
        serviceName: 'otel-shop',
        vital: 'lcp',
        groupBy: ['page'],
      }),
    });
    const findRules = jest.fn().mockResolvedValue({
      items: [shopRule],
      total: 1,
      page: 1,
      per_page: 100,
    });
    const esClient = {
      esql: {
        query: jest.fn().mockResolvedValue({
          columns: [
            { name: 'group_hash' },
            { name: 'last_timestamp' },
            { name: 'alert_id' },
            { name: 'alert_status' },
            { name: 'data_json' },
            { name: 'rule_id' },
          ],
          values: [
            [
              'hash-1',
              '2026-12-07T12:15:00.000Z',
              'ep-1',
              'active',
              JSON.stringify({ application: 'otel-shop' }),
              'rule-shop',
            ],
          ],
        }),
      },
    } as unknown as ElasticsearchClient;
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T12:00:00.000Z'));

    const result = await listActiveAlerts({
      services: makeServices({ findRules }),
      esClient,
      request: makeRequest('obs'),
      globalUiSettings: makeGlobalUiSettings(),
    });
    now.mockRestore();

    expect(result).toEqual({
      available: true,
      countsByServiceName: { 'otel-shop': 1 },
    });
    expect(esClient.esql.query).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.stringContaining('BY rule_id = rule.id, group_hash, alert_id = alert.id'),
        filter: { range: { '@timestamp': { gte: '2026-12-07T12:00:00.000Z' } } },
      })
    );
  });

  it('returns empty counts when .rule-events index does not exist yet', async () => {
    const findRules = jest.fn().mockResolvedValue({
      items: [makeRuleResponse('rule-shop')],
      total: 1,
      page: 1,
      per_page: 100,
    });
    const esClient = {
      esql: {
        query: jest.fn().mockRejectedValue({
          statusCode: 404,
          message: 'index_not_found_exception',
        }),
      },
    } as unknown as ElasticsearchClient;

    await expect(
      listActiveAlerts({
        services: makeServices({ findRules }),
        esClient,
        request: makeRequest(),
        globalUiSettings: makeGlobalUiSettings(),
      })
    ).resolves.toEqual({ available: true, countsByServiceName: {} });
  });

  it('fetches sample sessions on demand with Session Replay links and space-aware URLs', async () => {
    const esClient = {
      esql: {
        query: jest.fn().mockResolvedValue({
          columns: [{ name: 'session_id' }, { name: 'last_seen' }],
          values: [
            ['sess-replay', '2026-12-07T12:14:00.000Z'],
            ['sess-plain', '2026-12-07T12:10:00.000Z'],
          ],
        }),
      },
      search: jest.fn().mockResolvedValue({
        aggregations: {
          sessions: {
            buckets: [{ key: 'sess-replay' }],
          },
        },
      }),
    } as unknown as ElasticsearchClient;

    const result = await getAlertSampleSessions({
      esClient,
      logger: loggingSystemMock.createLogger(),
      spaceId: 'obs',
      serviceName: 'otel-shop',
      environment: 'production',
      page: '/checkout',
      version: '2.1.0',
      rangeFrom: '2026-12-07T12:00:00.000Z',
      rangeTo: '2026-12-07T12:15:00.000Z',
    });

    expect(esClient.esql.query).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.stringContaining('page == "/checkout"'),
        filter: {
          range: {
            '@timestamp': {
              gte: '2026-12-07T12:00:00.000Z',
              lte: '2026-12-07T12:15:00.000Z',
            },
          },
        },
      }),
      expect.anything()
    );
    expect(result.sampleSessions).toEqual([
      expect.objectContaining({
        sessionId: 'sess-replay',
        hasReplay: true,
        sessionUrl: expect.stringContaining(
          '/s/obs/app/digital_experience/otel-shop/sessions/sess-replay'
        ),
        replayUrl: expect.stringContaining('focus=replay'),
      }),
      expect.objectContaining({
        sessionId: 'sess-plain',
        hasReplay: false,
      }),
    ]);
    expect(result.sampleSessions[1].replayUrl).toBeUndefined();
  });

  it('logs a failed replay lookup and still returns sample sessions without replays', async () => {
    const esClient = {
      esql: {
        query: jest.fn().mockResolvedValue({
          columns: [{ name: 'session_id' }],
          values: [['sess-1']],
        }),
      },
      search: jest
        .fn()
        .mockRejectedValue(Object.assign(new Error('security_exception'), { statusCode: 403 })),
    } as unknown as ElasticsearchClient;
    const logger = loggingSystemMock.createLogger();

    const result = await getAlertSampleSessions({
      esClient,
      logger,
      serviceName: 'otel-shop',
      rangeFrom: '2026-12-07T12:00:00.000Z',
      rangeTo: '2026-12-07T12:15:00.000Z',
    });

    expect(result.sampleSessions).toEqual([
      expect.objectContaining({ sessionId: 'sess-1', hasReplay: false }),
    ]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('security_exception'));
  });
});
