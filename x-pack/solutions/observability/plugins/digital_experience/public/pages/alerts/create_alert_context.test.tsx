/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { CreateRuleOptionsFlyoutProps } from '@kbn/alerting-v2-plugin/public';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import { hasAlertingV2Capability, isAlertingV2Enabled } from '@kbn/alerting-v2-utils';
import { useApiClient } from '../../hooks/use_api_client';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import {
  CreateAlertProvider,
  useCreateAlert,
  type CreateAlertPrefill,
} from './create_alert_context';

jest.mock('../../hooks/use_api_client');
jest.mock('../../hooks/use_kibana_services');
jest.mock('@kbn/alerting-v2-utils');

describe('CreateAlertProvider', () => {
  const fetch = jest.fn();
  const addWarning = jest.fn();
  const CreateRuleOptionsFlyout = jest.fn((_props: CreateRuleOptionsFlyoutProps) => null);
  const renderProvider = () =>
    renderHook(useCreateAlert, {
      wrapper: ({ children }) => (
        <MemoryRouter>
          <CreateAlertProvider>{children}</CreateAlertProvider>
        </MemoryRouter>
      ),
    }).result;

  const open = async (prefill: CreateAlertPrefill) => {
    const result = renderProvider();
    await waitFor(() => expect(result.current.canManageRules).toBe(true));
    act(() => result.current.openCreateAlert(prefill));
    expect(CreateRuleOptionsFlyout).toHaveBeenCalled();
    const [props] = CreateRuleOptionsFlyout.mock.calls[0];
    return { ...props, result };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(isAlertingV2Enabled).mockReturnValue(true);
    jest.mocked(hasAlertingV2Capability).mockReturnValue(true);
    fetch.mockResolvedValue({ available: true });
    jest.mocked(useApiClient).mockReturnValue({ fetch } as never);
    jest.mocked(useKibanaServices).mockReturnValue({
      alertingVTwo: { CreateRuleOptionsFlyout },
      http: {
        basePath: {
          get: () => '/kbn/s/obs',
          serverBasePath: '/kbn',
          publicBaseUrl: 'https://example.org/kbn',
        },
      },
      notifications: { toasts: { addWarning } },
    } as never);
  });

  it('passes editable web defaults with the card filters and space-aware link to the shared form', async () => {
    const { initialRule } = await open({
      serviceName: 'otel-shop',
      templateId: 'web_vital',
      vital: 'lcp',
      environment: 'production',
      filters: { pageUrl: [{ value: '/checkout', exclude: false }] },
      groupBy: ['page'],
    });
    expect(initialRule).not.toHaveProperty('id');
    expect(initialRule).not.toHaveProperty('enabled');
    expect(initialRule).not.toHaveProperty('metadata.builder');
    expect(initialRule).toMatchObject({
      metadata: {
        name: expect.stringContaining('otel-shop'),
        tags: ['digital-experience'],
        routing_tags: ['digital-experience'],
      },
      schedule: { every: '5m', lookback: '15m' },
      grouping: { fields: ['application', 'page'] },
      recovery: { strategy: 'no_breach' },
      reason: { template: expect.any(String) },
      query: {
        base: expect.stringContaining('PERCENTILE'),
        breach: { segment: expect.stringContaining('4000') },
      },
    });
    expect(initialRule?.query.base).toContain('production');
    expect(initialRule?.query.base).toContain('/checkout');
    expect(initialRule?.query.base).not.toContain('view_url');
    expect(initialRule?.artifacts).toEqual([
      expect.objectContaining({
        id: 'digital-experience-view',
        type: 'digital_experience.view',
        data: expect.objectContaining({
          view_path: expect.stringContaining(
            'https://example.org/kbn/s/obs/app/digital_experience/otel-shop'
          ),
        }),
      }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'GET /internal/digital_experience/alerts/status',
      expect.anything()
    );
  });

  it('retains the fingerprint when creating a rule from an error group', async () => {
    const errorGroupId = 'f19b4db68b7b40f5578a948290577ff6da1871ca1832217f77eaea53cb0f3ffa';
    const { initialRule } = await open({
      serviceName: 'shop',
      templateId: 'error_group_spike',
      errorType: 'TypeError',
      errorGroupId,
    });
    expect(initialRule?.query.base).toContain(errorGroupId);
    expect(initialRule?.query.base).toContain('TypeError');
  });

  it('keeps mobile release and OS but omits the all-environments sentinel', async () => {
    const { initialRule } = await open({
      serviceName: 'shop-mobile',
      templateId: 'mobile_crash_free_sessions',
      release: '8.4.0',
      osName: 'Android',
      environment: ENVIRONMENT_ALL_VALUE,
    });
    expect(initialRule?.query.base).toContain('service.version == "8.4.0"');
    expect(initialRule?.query.base).toContain('Android');
    expect(initialRule?.query.base).not.toContain(ENVIRONMENT_ALL_VALUE);
    expect(addWarning).not.toHaveBeenCalled();
  });

  it('prefills the exact ANR fraction in the breach condition', async () => {
    const { initialRule } = await open({
      serviceName: 'shop-mobile',
      templateId: 'mobile_freeze_rate',
      freezeKind: 'anr',
    });
    expect(initialRule?.query.breach).toMatchObject({
      segment: expect.stringContaining('value > 0.0047 |'),
    });
  });

  it('warns when the mobile tab has its own KQL query', async () => {
    await open({
      serviceName: 'shop-mobile',
      templateId: 'mobile_crash_free_sessions',
      kuery: 'kind : "crash"',
    });
    expect(addWarning).toHaveBeenCalledWith(expect.stringContaining('KQL'));
  });

  it('warns about unsupported mobile filters while applying a single OS and release', async () => {
    const { initialRule } = await open({
      serviceName: 'shop-mobile',
      templateId: 'mobile_freeze_rate',
      freezeKind: 'hang',
      osName: 'iOS',
      release: '1.0.0',
      hasUnsupportedFilters: true,
    });
    expect(initialRule?.query.base).toContain('iOS');
    expect(initialRule?.query.base).toContain('service.version == "1.0.0"');
    expect(addWarning).toHaveBeenCalledWith(expect.stringContaining('a single OS and release'));
  });

  it('applies the KQL query of a web view to the rule, without a warning', async () => {
    const { initialRule } = await open({
      serviceName: 'shop',
      templateId: 'js_error_rate',
      kuery: 'user_agent.name: Chrome',
    });
    expect(initialRule?.query.base).toContain('| WHERE KQL("user_agent.name: Chrome")');
    expect(addWarning).not.toHaveBeenCalled();
  });

  it('leaves the KQL query of a mobile view out of the rule, as its fields are the summaries', async () => {
    const { initialRule } = await open({
      serviceName: 'shop-mobile',
      templateId: 'mobile_crash_free_sessions',
      kuery: 'kind : "crash"',
    });
    expect(initialRule?.query.base).not.toContain('KQL(');
  });

  it('warns about unsupported session filters and still applies supported ones', async () => {
    const { initialRule } = await open({
      serviceName: 'shop',
      templateId: 'traffic_drop',
      metric: 'sessions',
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
      hasUnsupportedFilters: true,
    });
    expect(initialRule?.query.base).toContain('Chrome');
    expect(initialRule?.schedule.lookback).toBe('30m');
    expect(addWarning).toHaveBeenCalledWith(expect.stringContaining('filters'));
  });

  it('refreshes rules only when a rule was created, not on dismissal', async () => {
    const prefill = { serviceName: 'shop', templateId: 'js_error_rate' } as const;
    const { result, onClose } = await open(prefill);
    act(() => onClose());
    expect(result.current.rulesRevision).toBe(0);
    act(() => result.current.openCreateAlert(prefill));
    const [props] = CreateRuleOptionsFlyout.mock.calls.at(-1) ?? [];
    act(() => {
      props?.onCreated?.({} as never);
      props?.onClose();
    });
    expect(result.current.rulesRevision).toBe(1);
  });

  it('does not offer creation without the browser plugin', async () => {
    jest.mocked(useKibanaServices).mockReturnValue({} as never);
    const result = renderProvider();
    await waitFor(() => expect(result.current.isStatusLoading).toBe(false));
    expect(result.current.canManageRules).toBe(false);
  });
});
