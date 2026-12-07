/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertingServerStart, RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import type { KibanaRequest } from '@kbn/core/server';
import { buildAlertRuleData } from '../../../common/alert_templates';
import {
  DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE,
  DIGITAL_EXPERIENCE_ALERT_TAG,
} from '../../../common/types/alerts';
import {
  createAlertRule,
  deleteAlertRule,
  getAlertRulesStatus,
  listAlertRules,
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

describe('alerts_service', () => {
  it('reports status based on alertingVTwo availability', () => {
    expect(getAlertRulesStatus({ alertingVTwo: undefined })).toEqual({ available: false });
    expect(getAlertRulesStatus(makeServices({}))).toEqual({ available: true });
  });

  it('returns unavailable empty list and throws 503 on mutations when alertingVTwo is unavailable', async () => {
    const services: AlertsServices = { alertingVTwo: undefined };
    await expect(listAlertRules({ services, request: makeRequest() })).resolves.toEqual({
      available: false,
      rules: [],
    });
    await expect(
      createAlertRule({
        services,
        request: makeRequest(),
        input: { templateId: 'web_vital', serviceName: 'otel-shop' },
      })
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 503 } });
  });

  it('creates a rule with the request spaceId in view_url and maps the response', async () => {
    const createRule = jest
      .fn()
      .mockImplementation(async ({ data }) =>
        makeRuleResponse('rule-1', { ...data, enabled: data.enabled ?? true })
      );
    const services = makeServices({ createRule });
    const request = makeRequest('obs');

    const created = await createAlertRule({
      services,
      request,
      input: {
        templateId: 'js_error_rate',
        serviceName: 'otel-shop',
        groupBy: ['page'],
      },
    });

    expect(services.alertingVTwo?.getRulesClientWithRequest).toHaveBeenCalledWith(request, {
      app: DIGITAL_EXPERIENCE_ALERT_BUILDER_TYPE,
    });
    expect(createRule).toHaveBeenCalledTimes(1);
    const createdData = createRule.mock.calls[0][0].data;
    expect(createdData.query.base).toContain('/s/obs/app/digital_experience/otel-shop');
    expect(created).toMatchObject({
      id: 'rule-1',
      templateId: 'js_error_rate',
      serviceName: 'otel-shop',
      groupingFields: ['application', 'page'],
      enabled: true,
    });
  });

  it('lists only Digital Experience rules and filters by serviceName', async () => {
    const shopRule = makeRuleResponse('rule-shop');
    const docsRule = makeRuleResponse('rule-docs', {
      ...buildAlertRuleData({ templateId: 'traffic_drop', serviceName: 'docs-web' }),
    });
    const foreignRule = makeRuleResponse('rule-other', {
      metadata: {
        name: 'Foreign rule',
        tags: [DIGITAL_EXPERIENCE_ALERT_TAG],
        routing_tags: [],
        builder: { type: 'other_builder' },
      },
    });
    const findRules = jest.fn().mockResolvedValue({
      items: [shopRule, docsRule, foreignRule],
      total: 3,
      page: 1,
      per_page: 100,
    });
    const services = makeServices({ findRules });

    const all = await listAlertRules({ services, request: makeRequest() });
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
      serviceName: 'docs-web',
    });
    expect(filtered.rules.map((r) => r.id)).toEqual(['rule-docs']);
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
      id: 'rule-1',
      enabled: false,
    });
    expect(disabled.enabled).toBe(false);
    expect(disableRule).toHaveBeenCalledWith({ id: 'rule-1' });

    const enabled = await setAlertRuleEnabled({
      services,
      request: makeRequest(),
      id: 'rule-1',
      enabled: true,
    });
    expect(enabled.enabled).toBe(true);
    expect(enableRule).toHaveBeenCalledWith({ id: 'rule-1' });

    await expect(
      deleteAlertRule({ services, request: makeRequest(), id: 'rule-1' })
    ).resolves.toEqual({ id: 'rule-1' });
    expect(deleteRule).toHaveBeenCalledWith({ id: 'rule-1' });
  });

  it('refuses to mutate or delete rules not owned by Digital Experience', async () => {
    const foreignRule = makeRuleResponse('rule-foreign', {
      metadata: {
        name: 'Other rule',
        tags: [],
        routing_tags: [],
        builder: { type: 'other_builder' },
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
        id: 'rule-foreign',
        enabled: false,
      })
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 404 } });
    await expect(
      deleteAlertRule({ services, request: makeRequest(), id: 'rule-foreign' })
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 404 } });

    expect(disableRule).not.toHaveBeenCalled();
    expect(deleteRule).not.toHaveBeenCalled();
  });
});
