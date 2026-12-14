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
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { uiSettingsServiceMock } from '@kbn/core-ui-settings-server-mocks';
import { buildAlertRuleData } from '../../../common/alert_templates';
import { DIGITAL_EXPERIENCE_ALERT_TAG } from '../../../common/types/alerts';
import { esqlResponse } from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import {
  createAlertRule,
  deleteAlertRule,
  getAlertRulesStatus,
  listActiveAlerts,
  listAlertRules,
  previewAlertRule,
  setAlertRuleEnabled,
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

  it('returns unavailable empty list and throws 503 on mutations when alertingVTwo is unavailable or disabled', async () => {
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
    await expect(
      setAlertRuleEnabled({
        services: unavailable,
        request: makeRequest(),
        globalUiSettings: makeGlobalUiSettings(true),
        id: 'rule-1',
        enabled: false,
      })
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 503 } });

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
    await expect(
      deleteAlertRule({
        services,
        request: makeRequest(),
        globalUiSettings: disabledSettings,
        id: 'rule-1',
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

  it('creates a plain ES|QL rule with the Digital Experience tag and absolute view URL', async () => {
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
        query: expect.objectContaining({
          base: expect.stringContaining(
            'https://kibana.example.com/kbn/s/obs/app/digital_experience/otel-shop'
          ),
        }),
      }),
    });
    expect(createRule.mock.calls[0][0].data.metadata).not.toHaveProperty('builder');
    expect(summary).toMatchObject({
      id: 'rule-new',
      templateId: 'web_vital',
      serviceName: 'otel-shop',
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

  it('enables, disables, and deletes only rules owned by Digital Experience', async () => {
    const ownedRule = makeRuleResponse('rule-1');
    const getRule = jest.fn().mockResolvedValue(ownedRule);
    const disableRule = jest.fn().mockResolvedValue({ ...ownedRule, enabled: false });
    const enableRule = jest.fn().mockResolvedValue({ ...ownedRule, enabled: true });
    const deleteRule = jest.fn().mockResolvedValue(undefined);
    const services = makeServices({ getRule, disableRule, enableRule, deleteRule });

    const disabled = await setAlertRuleEnabled({
      services,
      request: makeRequest(),
      globalUiSettings: makeGlobalUiSettings(),
      id: 'rule-1',
      enabled: false,
    });
    expect(disabled.enabled).toBe(false);
    expect(disableRule).toHaveBeenCalledWith({ id: 'rule-1' });

    const enabled = await setAlertRuleEnabled({
      services,
      request: makeRequest(),
      globalUiSettings: makeGlobalUiSettings(),
      id: 'rule-1',
      enabled: true,
    });
    expect(enabled.enabled).toBe(true);
    expect(enableRule).toHaveBeenCalledWith({ id: 'rule-1' });

    await expect(
      deleteAlertRule({
        services,
        request: makeRequest(),
        globalUiSettings: makeGlobalUiSettings(),
        id: 'rule-1',
      })
    ).resolves.toEqual({ id: 'rule-1' });
    expect(deleteRule).toHaveBeenCalledWith({ id: 'rule-1' });
  });

  it('refuses to mutate or delete rules not owned by Digital Experience', async () => {
    const foreignRule = makeRuleResponse('rule-foreign', {
      metadata: {
        name: 'Other rule',
        tags: ['other-tag'],
        routing_tags: [],
      },
    });
    const getRule = jest.fn().mockResolvedValue(foreignRule);
    const disableRule = jest.fn();
    const deleteRule = jest.fn();
    const services = makeServices({ getRule, disableRule, deleteRule });

    await expect(
      setAlertRuleEnabled({
        services,
        request: makeRequest(),
        globalUiSettings: makeGlobalUiSettings(),
        id: 'rule-foreign',
        enabled: false,
      })
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 404 } });
    await expect(
      deleteAlertRule({
        services,
        request: makeRequest(),
        globalUiSettings: makeGlobalUiSettings(),
        id: 'rule-foreign',
      })
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 404 } });

    expect(disableRule).not.toHaveBeenCalled();
    expect(deleteRule).not.toHaveBeenCalled();
  });

  it('rejects a preview before querying ES if the scoped rule is still too long to save', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.esql.query.mockResolvedValue(esqlResponse([]));
    const pageUrl = Array.from({ length: 6 }, (_, index) => ({
      value: `/${index}`.padEnd(1000, 'x'),
      exclude: false,
    }));

    await expect(
      previewAlertRule({
        esClient,
        request: makeRequest(),
        signal: new AbortController().signal,
        input: { templateId: 'error_group_spike', serviceName: 'shop', filters: { pageUrl } },
      })
    ).rejects.toMatchObject({ output: { statusCode: 400 } });
    expect(esClient.esql.query).not.toHaveBeenCalled();
  });

  it('previews recent group values against threshold and flags breaching groups', async () => {
    const esClient = {
      esql: {
        query: jest.fn().mockResolvedValue({
          columns: [
            { name: 'application' },
            { name: 'page' },
            { name: 'value' },
            { name: 'samples' },
            { name: 'sample_sessions' },
          ],
          values: [
            ['otel-shop', '/checkout', 5200, 12, ['sess-1', 'sess-2']],
            ['otel-shop', '/home', 1800, 30, null],
            ['otel-shop', '/beta', 6000, 2, 'sess-3'],
          ],
        }),
      },
    } as unknown as ElasticsearchClient;

    const preview = await previewAlertRule({
      esClient,
      request: makeRequest('obs'),
      signal: new AbortController().signal,
      input: {
        templateId: 'web_vital',
        serviceName: 'otel-shop',
        vital: 'lcp',
        threshold: 4000,
        minSamples: 5,
        groupBy: ['page'],
      },
      now: new Date('2026-12-07T12:15:00.000Z'),
    });

    expect(preview.comparison).toBe('gt');
    expect(preview.rangeFrom).toBe('2026-12-07T12:00:00.000Z');
    expect(preview.rangeTo).toBe('2026-12-07T12:15:00.000Z');
    expect(preview.query).toContain('WHERE samples >= 5 AND value > 4000');
    expect(preview.rows).toEqual([
      {
        application: 'otel-shop',
        groupValues: { page: '/checkout' },
        value: 5200,
        samples: 12,
        breaching: true,
        sampleSessionIds: ['sess-1', 'sess-2'],
      },
      {
        application: 'otel-shop',
        groupValues: { page: '/home' },
        value: 1800,
        samples: 30,
        breaching: false,
        sampleSessionIds: [],
      },
      {
        application: 'otel-shop',
        groupValues: { page: '/beta' },
        value: 6000,
        samples: 2,
        breaching: false,
        sampleSessionIds: ['sess-3'],
      },
    ]);
  });

  it.each([undefined, 0.35])(
    'previews the largest release increases first and includes equality at threshold %s',
    async (threshold) => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      const signal = new AbortController().signal;
      const boundary = threshold ?? 0.2;
      esClient.esql.query.mockResponse({
        columns: [
          { name: 'environment', type: 'keyword' },
          { name: 'current_version', type: 'keyword' },
          { name: 'previous_version', type: 'keyword' },
          { name: 'value', type: 'double' },
          { name: 'samples', type: 'long' },
        ],
        values: [
          ['prod', '2', '1', boundary, 50],
          ['dev', '3', '2', boundary - 0.01, 200],
        ],
      });
      const rangeFrom = '2026-11-06T12:15:00.000Z';
      const rangeTo = '2026-12-07T12:15:00.000Z';
      const preview = await previewAlertRule({
        esClient,
        request: makeRequest(),
        signal,
        input: { templateId: 'release_regression', serviceName: 'shop', metric: 'inp', threshold },
        now: new Date(rangeTo),
      });

      expect(esClient.esql.query).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.stringContaining(
            '| WHERE value IS NOT NULL\n| SORT value DESC\n| LIMIT 25'
          ),
          filter: { range: { '@timestamp': { gt: rangeFrom, lte: rangeTo } } },
          params: [{ _tstart: rangeFrom }, { _tend: rangeTo }],
          allow_partial_results: false,
        }),
        expect.objectContaining({ signal, maxRetries: 0 })
      );
      expect(preview).toMatchObject({
        comparison: 'gte',
        threshold: boundary,
        minSamples: 50,
        lookback: '31d',
        rangeFrom,
        rangeTo,
        rows: [
          {
            application: 'shop',
            groupValues: { environment: 'prod', current_version: '2', previous_version: '1' },
            value: boundary,
            samples: 50,
            breaching: true,
          },
          { breaching: false },
        ],
      });
    }
  );

  it('surfaces release query failures instead of reporting no regressions', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.esql.query.mockRejectedValue(new Error('Unknown index'));
    await expect(
      previewAlertRule({
        esClient,
        request: makeRequest(),
        signal: new AbortController().signal,
        input: { templateId: 'release_regression', serviceName: 'shop', metric: 'lcp' },
      })
    ).rejects.toThrow('Unknown index');
  });

  it('links a release alert to the measured day and environment without pinning a version', async () => {
    const rule = makeRuleResponse(
      'rollout',
      buildAlertRuleData({
        templateId: 'release_regression',
        serviceName: 'shop',
        metric: 'cls',
      })
    );
    const findRules = jest.fn().mockResolvedValue({ items: [rule], total: 1 });
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const groupValues = { environment: 'prod', current_version: '2', previous_version: '1' };
    const rangeFrom = '2026-12-06T12:15:00.000Z';
    const rangeTo = '2026-12-07T12:15:00.000Z';
    esClient.esql.query.mockResponse({
      columns: ['rule_id', 'first_timestamp', 'last_timestamp', 'data_json'].map((name) => ({
        name,
        type: 'keyword',
      })),
      values: [['rollout', '2026-12-07T12:00:00.000Z', rangeTo, JSON.stringify(groupValues)]],
    });

    const { alerts } = await listActiveAlerts({
      services: makeServices({ findRules }),
      request: makeRequest('obs'),
      globalUiSettings: makeGlobalUiSettings(),
      logger: loggingSystemMock.createLogger(),
      esClient,
    });
    expect(alerts[0]).toMatchObject({ rangeFrom, rangeTo, groupValues });
    const url = new URL(alerts[0].viewUrl, 'https://kibana.example.com');
    expect(url.pathname).toBe('/s/obs/app/digital_experience/shop');
    expect(url.searchParams.get('environment')).toBe('prod');
    expect(url.searchParams.get('rangeFrom')).toBe(rangeFrom);
    expect(url.searchParams.get('rangeTo')).toBe(rangeTo);
    expect(url.searchParams.has('filters')).toBe(false);
  });

  it('lists active alerts with group-scoped view URLs, sample sessions, replay flags, and per-app counts', async () => {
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
            { name: 'first_timestamp' },
            { name: 'alert_id' },
            { name: 'alert_status' },
            { name: 'severity' },
            { name: 'reason' },
            { name: 'data_json' },
            { name: 'rule_id' },
          ],
          values: [
            [
              'hash-1',
              '2026-12-07T12:15:00.000Z',
              '2026-12-07T12:05:00.000Z',
              'ep-1',
              'active',
              'high',
              'p75 LCP on otel-shop (page=/checkout) is 5200',
              JSON.stringify({
                application: 'otel-shop',
                page: '/checkout',
                value: 5200,
                threshold: 4000,
                samples: 12,
                range_from: '2026-12-07T12:00:00.000Z',
                range_to: '2026-12-07T12:15:00.000Z',
                view_url: '/s/obs/app/digital_experience/otel-shop?source=otel',
                sample_sessions: ['sess-replay', 'sess-plain'],
              }),
              'rule-shop',
            ],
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
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T12:00:00.000Z'));

    const result = await listActiveAlerts({
      services: makeServices({ findRules }),
      esClient,
      request: makeRequest('obs'),
      globalUiSettings: makeGlobalUiSettings(),
      logger: loggingSystemMock.createLogger(),
    });
    now.mockRestore();

    expect(result.available).toBe(true);
    expect(esClient.esql.query).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.stringContaining('BY rule_id = rule.id, group_hash, alert_id = alert.id'),
        filter: { range: { '@timestamp': { gte: '2026-12-07T12:00:00.000Z' } } },
      })
    );
    expect(esClient.esql.query).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.stringContaining('alert_status = LAST(alert.status, @timestamp)'),
      })
    );
    expect(esClient.esql.query).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.stringContaining(
          'data_json = LAST(data_json, @timestamp) WHERE status == "breached" AND data_json IS NOT NULL AND data_json != "{}"'
        ),
      })
    );
    expect(result.countsByServiceName).toEqual({ 'otel-shop': 1 });
    expect(result.alerts).toHaveLength(1);
    expect(result.alerts[0]).toMatchObject({
      episodeId: 'ep-1',
      ruleId: 'rule-shop',
      serviceName: 'otel-shop',
      episodeStatus: 'active',
      value: 5200,
      threshold: 4000,
      groupValues: { page: '/checkout' },
      rangeFrom: '2026-12-07T12:00:00.000Z',
      rangeTo: '2026-12-07T12:15:00.000Z',
    });
    expect(result.alerts[0].viewUrl).toContain('/s/obs/app/digital_experience/otel-shop?');
    expect(result.alerts[0].viewUrl).toContain('pageUrl');
    expect(result.alerts[0].viewUrl).toContain('rangeFrom=2026-12-07T12%3A00%3A00.000Z');
    expect(result.alerts[0].sampleSessions).toEqual([
      expect.objectContaining({
        sessionId: 'sess-replay',
        hasReplay: true,
        replayUrl: expect.stringContaining('focus=replay'),
      }),
      expect.objectContaining({
        sessionId: 'sess-plain',
        hasReplay: false,
      }),
    ]);
    expect(result.alerts[0].sampleSessions[1].replayUrl).toBeUndefined();
  });

  it('logs a failed replay lookup and lists the alerts without replays', async () => {
    const findRules = jest.fn().mockResolvedValue({
      items: [makeRuleResponse('rule-shop')],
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
            { name: 'data_json' },
            { name: 'rule_id' },
          ],
          values: [
            [
              'hash-1',
              '2026-12-07T12:15:00.000Z',
              'ep-1',
              JSON.stringify({ application: 'otel-shop', sample_sessions: ['sess-1'] }),
              'rule-shop',
            ],
          ],
        }),
      },
      search: jest
        .fn()
        .mockRejectedValue(Object.assign(new Error('security_exception'), { statusCode: 403 })),
    } as unknown as ElasticsearchClient;
    const logger = loggingSystemMock.createLogger();

    const result = await listActiveAlerts({
      services: makeServices({ findRules }),
      esClient,
      request: makeRequest(),
      globalUiSettings: makeGlobalUiSettings(),
      logger,
    });

    expect(result.alerts[0].sampleSessions).toEqual([
      expect.objectContaining({ sessionId: 'sess-1', hasReplay: false }),
    ]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('security_exception'));
  });

  it('returns empty active alerts when .rule-events index does not exist yet', async () => {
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
      search: jest.fn(),
    } as unknown as ElasticsearchClient;

    await expect(
      listActiveAlerts({
        services: makeServices({ findRules }),
        esClient,
        request: makeRequest(),
        globalUiSettings: makeGlobalUiSettings(),
        logger: loggingSystemMock.createLogger(),
      })
    ).resolves.toEqual({ available: true, alerts: [], countsByServiceName: {} });
  });
});
