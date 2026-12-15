/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type PropsWithChildren } from 'react';
import { renderHook } from '@testing-library/react';
import { Container } from 'inversify';
import { useGetRuleTypesPermissions } from '@kbn/alerts-ui-shared';
import { PluginStart } from '@kbn/core-di';
import { Context, CoreStart } from '@kbn/core-di-browser';
import { useClassicRuleTypes } from './use_classic_rule_types';

jest.mock('@kbn/alerts-ui-shared', () => ({
  ...jest.requireActual('@kbn/alerts-ui-shared'),
  useGetRuleTypesPermissions: jest.fn(),
}));

describe('useClassicRuleTypes', () => {
  const http = { get: jest.fn() };
  const toasts = { addDanger: jest.fn() };
  const customThreshold = { id: 'observability.rules.custom_threshold' };
  const esQuery = { id: '.es-query' };
  const appContextRuleType = { id: 'xpack.ml.anomaly_detection_alert', requiresAppContext: true };
  const degradedDocs = { id: 'datasetQuality.degradedDocs' };
  const logThreshold = { id: 'logs.alert.document.count' };
  const noConsumers = { id: 'apm.error_rate' };
  const sloBurnRate = { id: 'slo.rules.burnRate' };
  const authorizedIndex = new Map(
    [
      { ...customThreshold, authorizedConsumers: { alerts: { read: true, all: true } } },
      { ...esQuery, authorizedConsumers: { alerts: { read: true, all: false } } },
      {
        ...degradedDocs,
        authorizedConsumers: {
          alerts: { read: true, all: false },
          stackAlerts: { read: true, all: true },
        },
      },
      { ...logThreshold, authorizedConsumers: { logs: { read: true, all: false } } },
      { ...noConsumers, authorizedConsumers: {} },
      { ...sloBurnRate, authorizedConsumers: { slo: { read: true, all: true } } },
    ].map(
      (ruleType) =>
        [ruleType.id, { enabledInLicense: ruleType.id !== sloBurnRate.id, ...ruleType }] as const
    )
  );

  const createWrapper = () => {
    const container = new Container();
    container.bind(CoreStart('http')).toConstantValue(http as never);
    container.bind(CoreStart('notifications')).toConstantValue({ toasts } as never);
    container.bind(PluginStart('triggersActionsUi')).toConstantValue({
      ruleTypeRegistry: {
        list: () => [
          { ...customThreshold, requiresAppContext: false },
          { ...esQuery, requiresAppContext: false },
          appContextRuleType,
        ],
      },
    } as never);

    return ({ children }: PropsWithChildren) => (
      <Context.Provider value={container}>{children}</Context.Provider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useGetRuleTypesPermissions).mockReturnValue({
      ruleTypesState: { data: authorizedIndex, isLoading: false },
    } as unknown as ReturnType<typeof useGetRuleTypesPermissions>);
  });

  it('registers only the rule types that do not require the app context', () => {
    renderHook(() => useClassicRuleTypes(), { wrapper: createWrapper() });

    expect(useGetRuleTypesPermissions).toHaveBeenCalledWith(
      expect.objectContaining({
        registeredRuleTypes: [
          expect.objectContaining({ id: customThreshold.id }),
          expect.objectContaining({ id: esQuery.id }),
        ],
      })
    );
  });

  it('returns the rule types the user can create with any consumer and the loading state', () => {
    const { result } = renderHook(() => useClassicRuleTypes(), { wrapper: createWrapper() });

    expect([...result.current.ruleTypeIndex.keys()]).toEqual([
      customThreshold.id,
      degradedDocs.id,
      sloBurnRate.id,
    ]);
    expect(result.current.isLoading).toBe(false);
  });

  it('keeps the rule types the license does not enable so they can be shown as disabled', () => {
    const { result } = renderHook(() => useClassicRuleTypes(), { wrapper: createWrapper() });

    expect(result.current.ruleTypeIndex.get(sloBurnRate.id)?.enabledInLicense).toBe(false);
  });

  it('leaves out the rule types the user can only read or has no consumer for', () => {
    const { result } = renderHook(() => useClassicRuleTypes(), { wrapper: createWrapper() });

    const { ruleTypeIndex } = result.current;
    expect(ruleTypeIndex.has(esQuery.id)).toBe(false);
    expect(ruleTypeIndex.has(logThreshold.id)).toBe(false);
    expect(ruleTypeIndex.has(noConsumers.id)).toBe(false);
  });

  it('passes http, toasts and the enabled flag to the permissions query', () => {
    renderHook(() => useClassicRuleTypes({ enabled: false }), { wrapper: createWrapper() });

    expect(useGetRuleTypesPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ http, toasts, enabled: false })
    );
  });

  it('loads by default', () => {
    renderHook(() => useClassicRuleTypes(), { wrapper: createWrapper() });

    expect(useGetRuleTypesPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true })
    );
  });
});
