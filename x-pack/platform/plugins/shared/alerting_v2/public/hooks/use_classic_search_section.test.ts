/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { CoreStart, useService } from '@kbn/core-di-browser';
import type { RuleTypeIndexWithDescriptions } from '@kbn/response-ops-rule-form';
import { MAX_RESULTS_PER_SECTION } from '../components/rule_create_search';
import { useClassicSearchSection } from './use_classic_search_section';
import { useClassicRuleTypes } from './use_classic_rule_types';
import { useIsClassicRulesAppAccessible } from './use_is_classic_rules_app_accessible';

jest.mock('@kbn/core-di-browser', () => ({
  ...jest.requireActual('@kbn/core-di-browser'),
  useService: jest.fn(),
}));

jest.mock('./use_is_classic_rules_app_accessible', () => ({
  useIsClassicRulesAppAccessible: jest.fn(),
}));

jest.mock('./use_classic_rule_types', () => ({
  useClassicRuleTypes: jest.fn(),
}));

const createRuleTypeIndex = (
  ruleTypes: Array<{ id: string; name: string; description?: string }>
): RuleTypeIndexWithDescriptions =>
  new Map(
    ruleTypes.map(({ id, name, description }) => [
      id,
      { id, name, description, producer: 'observability' },
    ])
  ) as unknown as RuleTypeIndexWithDescriptions;

describe('useClassicSearchSection', () => {
  const navigateToApp = jest.fn();
  const onClose = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useIsClassicRulesAppAccessible).mockReturnValue(true);
    jest
      .mocked(useService)
      .mockImplementation((token: unknown) =>
        token === CoreStart('application') ? { navigateToApp } : undefined
      );
    jest.mocked(useClassicRuleTypes).mockReturnValue({
      ruleTypeIndex: createRuleTypeIndex([
        {
          id: 'observability.rules.custom_threshold',
          name: 'Custom threshold',
          description: 'Alert when any Observability data type reaches or exceeds a given value.',
        },
        {
          id: 'datasetQuality.degradedDocs',
          name: 'Degraded docs',
          description: 'Alert when the percentage of degraded docs is above a threshold.',
        },
        { id: 'apm.error_rate', name: 'Error count threshold' },
        { id: 'logs.alert.document.count', name: 'Log threshold' },
      ]),
      isLoading: false,
    });
  });

  it('returns an empty section and defers loading while the query is blank', () => {
    const { result } = renderHook(() => useClassicSearchSection('   ', { onClose }));

    expect(result.current).toEqual({ items: [], isLoading: false });
    expect(useClassicRuleTypes).toHaveBeenCalledWith({ enabled: false });
  });

  it('returns an empty section and defers loading when the classic rules app is not accessible', () => {
    jest.mocked(useIsClassicRulesAppAccessible).mockReturnValue(false);

    const { result } = renderHook(() => useClassicSearchSection('threshol', { onClose }));

    expect(result.current).toEqual({ items: [], isLoading: false });
    expect(useClassicRuleTypes).toHaveBeenCalledWith({ enabled: false });
  });

  it('reports loading while the classic catalog loads', () => {
    jest
      .mocked(useClassicRuleTypes)
      .mockReturnValue({ ruleTypeIndex: createRuleTypeIndex([]), isLoading: true });

    const { result } = renderHook(() => useClassicSearchSection('threshol', { onClose }));

    expect(useClassicRuleTypes).toHaveBeenCalledWith({ enabled: true });
    expect(result.current).toEqual({ items: [], isLoading: true });
  });

  it('matches rule types by name and description, case-insensitively', () => {
    const { result } = renderHook(() => useClassicSearchSection('THRESHOL', { onClose }));

    expect(result.current.isLoading).toBe(false);
    expect(result.current.headerAction).toBeUndefined();
    expect(result.current.items.map(({ id }) => id)).toEqual([
      'observability.rules.custom_threshold',
      'datasetQuality.degradedDocs',
      'apm.error_rate',
      'logs.alert.document.count',
    ]);
    expect(result.current.items[0]).toMatchObject({
      title: 'Custom threshold',
      description: 'Alert when any Observability data type reaches or exceeds a given value.',
    });
  });

  it('matches on description only', () => {
    const { result } = renderHook(() => useClassicSearchSection('degraded docs is', { onClose }));

    expect(result.current.items.map(({ id }) => id)).toEqual(['datasetQuality.degradedDocs']);
  });

  it('returns no items when nothing matches', () => {
    const { result } = renderHook(() => useClassicSearchSection('zzz', { onClose }));

    expect(result.current).toEqual({ items: [], isLoading: false });
  });

  it('lists only the authorized rule types provided by the catalog', () => {
    jest.mocked(useClassicRuleTypes).mockReturnValue({
      ruleTypeIndex: createRuleTypeIndex([{ id: 'apm.error_rate', name: 'Error count threshold' }]),
      isLoading: false,
    });

    const { result } = renderHook(() => useClassicSearchSection('threshol', { onClose }));

    expect(result.current.items.map(({ id }) => id)).toEqual(['apm.error_rate']);
  });

  it(`limits the results to ${MAX_RESULTS_PER_SECTION}`, () => {
    jest.mocked(useClassicRuleTypes).mockReturnValue({
      ruleTypeIndex: createRuleTypeIndex(
        Array.from({ length: MAX_RESULTS_PER_SECTION + 5 }, (_, index) => ({
          id: `type-${index}`,
          name: `Rule type ${index}`,
        }))
      ),
      isLoading: false,
    });

    const { result } = renderHook(() => useClassicSearchSection('rule type', { onClose }));

    expect(result.current.items).toHaveLength(MAX_RESULTS_PER_SECTION);
  });

  it('navigates to the classic create rule page and closes the flyout on select', () => {
    const { result } = renderHook(() => useClassicSearchSection('degraded', { onClose }));

    result.current.items[0].onSelect();

    expect(navigateToApp).toHaveBeenCalledWith('rules', {
      path: '/create/datasetQuality.degradedDocs',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
