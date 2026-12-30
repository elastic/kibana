/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useAlertingRulesListHref } from '../../hooks/use_alerting_rule_href';
import { useCreateAlert } from './create_alert_context';
import { useCreateAlertMenuItem } from './use_create_alert_menu_item';

jest.mock('./create_alert_context');
jest.mock('../../hooks/use_alerting_rule_href');

const PREFILL = {
  serviceName: 'otel-shop',
  environment: 'production',
  filters: { browser: [{ value: 'Chrome', exclude: false }] },
};

describe('useCreateAlertMenuItem', () => {
  const openCreateAlert = jest.fn();

  const mockCanManageRules = (canManageRules: boolean, canReadRules = true) =>
    jest.mocked(useCreateAlert).mockReturnValue({
      available: true,
      canReadRules,
      canManageRules,
      canReadAlerts: true,
      isStatusLoading: false,
      openCreateAlert,
      rulesRevision: 0,
    });

  beforeEach(() => {
    openCreateAlert.mockClear();
    jest.mocked(useAlertingRulesListHref).mockReturnValue('/app/rules');
  });

  it('opens a selected web template with the current view scope', () => {
    mockCanManageRules(true);
    const { result } = renderHook(() => useCreateAlertMenuItem(PREFILL));

    expect(result.current).toMatchObject({ label: 'Alerts', iconType: 'bell' });
    const items = result.current?.items;
    expect(items?.map(({ label }) => label)).toEqual([
      'Core Web Vital (p75)',
      'JS error rate',
      'Error group spike',
      'Traffic drop',
      'Release regression',
      'Manage rules',
    ]);
    expect(items?.[0].items?.map(({ label }) => label)).toEqual(['LCP', 'INP', 'CLS']);
    items?.[0].items?.[1].run?.();
    expect(openCreateAlert).toHaveBeenCalledWith({
      ...PREFILL,
      templateId: 'web_vital',
      vital: 'inp',
    });
    items?.[3].items?.[1].run?.();
    expect(openCreateAlert).toHaveBeenLastCalledWith({
      ...PREFILL,
      templateId: 'traffic_drop',
      metric: 'page_loads',
    });
  });

  it('opens a release regression rule for the application without the view filters', () => {
    mockCanManageRules(true);
    const { result } = renderHook(() =>
      useCreateAlertMenuItem({ ...PREFILL, kuery: 'user_agent.name : "Chrome"' })
    );
    const releaseItems = result.current?.items?.[4].items;

    expect(releaseItems?.map(({ label }) => label)).toEqual(['LCP', 'INP', 'CLS', 'JS error rate']);
    releaseItems?.[3].run?.();
    expect(openCreateAlert).toHaveBeenCalledWith({
      serviceName: 'otel-shop',
      environment: 'production',
      templateId: 'release_regression',
      metric: 'js_error_rate',
    });
  });

  it('keeps the selected release, OS and unsupported filters for mobile templates', () => {
    mockCanManageRules(true);
    const mobile = {
      serviceName: 'shop',
      osName: 'iOS',
      release: '1.0',
      kuery: 'kind : "crash"',
      hasUnsupportedFilters: true,
    };
    const { result } = renderHook(() => useCreateAlertMenuItem({ ...mobile, isMobile: true }));
    expect(result.current?.items?.map(({ label }) => label)).toEqual([
      'Crash-free sessions',
      'iOS Hang rate',
      'Manage rules',
    ]);
    result.current?.items?.[1].run?.();
    expect(openCreateAlert).toHaveBeenCalledWith({
      ...mobile,
      templateId: 'mobile_freeze_rate',
      freezeKind: 'hang',
    });
  });

  it('offers both freeze templates without an OS filter', () => {
    mockCanManageRules(true);
    const { result } = renderHook(() =>
      useCreateAlertMenuItem({ serviceName: 'shop', isMobile: true, hasUnsupportedFilters: false })
    );
    expect(result.current?.items?.map(({ label }) => label)).toEqual([
      'Crash-free sessions',
      'Android ANR rate',
      'iOS Hang rate',
      'Manage rules',
    ]);
  });

  it('offers only the Rules link to readers', () => {
    mockCanManageRules(false);
    const { result } = renderHook(() => useCreateAlertMenuItem(PREFILL));
    expect(result.current?.items).toMatchObject([{ label: 'Manage rules', href: '/app/rules' }]);
  });

  it('does not expose rule actions without read access', () => {
    mockCanManageRules(false, false);
    const { result } = renderHook(() => useCreateAlertMenuItem(PREFILL));
    expect(result.current).toBeUndefined();
  });

  it('omits an empty menu if the rules locator is unavailable', () => {
    mockCanManageRules(false);
    jest.mocked(useAlertingRulesListHref).mockReturnValue(undefined);
    const { result } = renderHook(() => useCreateAlertMenuItem(PREFILL));
    expect(result.current).toBeUndefined();
  });

  it('is left out without a prefill', () => {
    mockCanManageRules(true);
    const { result } = renderHook(() => useCreateAlertMenuItem(undefined));

    expect(result.current).toBeUndefined();
  });
});
