/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import {
  buildSequenceRuleQueryData,
  generateStepId,
  type SequenceFormValues,
} from '@kbn/alerting-v2-rule-form';
import { useSequenceBuilderForm, useSequenceBuilderState } from './use_sequence_builder_form';

const mockGetRule = jest.fn();
const mockUpsertRule = jest.fn();
const mockCreateRule = jest.fn();

jest.mock('@kbn/core-di-browser', () => ({
  CoreStart: (key: string) => key,
  useService: (token: unknown) =>
    token === 'notifications'
      ? { toasts: { addSuccess: jest.fn(), addError: jest.fn() } }
      : { getRule: mockGetRule, upsertRule: mockUpsertRule, createRule: mockCreateRule },
}));

jest.mock('../../application/locator_context', () => ({
  useAlertingLocators: () => ({ rulesLocators: { navigateSync: jest.fn() } }),
}));

const SEQUENCE_RULE_ID = 'sequence-rule-id';
const REASON = { template: 'Sequence on {{ data.host }} for {{ rule.name }}' };

const makeSubRule = (id: string) => ({
  ruleId: id,
  ruleName: id,
  groupingFields: [],
  kind: 'alert' as const,
});

const sequence: SequenceFormValues = {
  steps: [
    { id: generateStepId(), rules: [makeSubRule('rule-a')], operator: 'or' },
    { id: generateStepId(), rules: [makeSubRule('rule-b')], operator: 'or' },
  ],
  hopWindows: [{ value: 5, unit: 'm' }],
  recoveryMode: 'last',
};

const buildSequenceRule = () => {
  const queryData = buildSequenceRuleQueryData(sequence)!;
  return {
    id: SEQUENCE_RULE_ID,
    kind: 'alert',
    metadata: { name: 'My sequence', enabled: true, builder: { type: 'sequence' } },
    reason: REASON,
    time_field: '@timestamp',
    schedule: { every: '1m', lookback: queryData.lookbackString },
    query: { base: queryData.breachQuery },
    recovery: { strategy: 'query', query: queryData.recoveryQuery },
    no_data: { strategy: 'ignore' },
    grouping: { fields: queryData.groupingFields },
  };
};

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

describe('Sequence Builder reason', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUpsertRule.mockResolvedValue({});
    mockGetRule.mockImplementation(async (id: string) =>
      id === SEQUENCE_RULE_ID
        ? buildSequenceRule()
        : { id, kind: 'alert', metadata: { name: id }, grouping: { fields: [] } }
    );
  });

  it('keeps the reason of a rule when it is loaded and saved again', async () => {
    const { result: formResult } = renderHook(() => useSequenceBuilderForm(SEQUENCE_RULE_ID), {
      wrapper,
    });
    await waitFor(() => expect(formResult.current.parsedSeqValues).toBeDefined());

    const { result: stateResult } = renderHook(
      () => useSequenceBuilderState(formResult.current.parsedSeqValues),
      { wrapper }
    );

    await act(async () => {
      await stateResult.current.save(formResult.current.methods.getValues(), SEQUENCE_RULE_ID);
    });

    expect(mockUpsertRule).toHaveBeenCalledTimes(1);
    expect(mockUpsertRule).toHaveBeenCalledWith(
      SEQUENCE_RULE_ID,
      expect.objectContaining({ reason: REASON })
    );
  });

  it('keeps the reason of a rule when it is cloned', async () => {
    mockCreateRule.mockResolvedValue({});
    const { result: formResult } = renderHook(
      () => useSequenceBuilderForm(SEQUENCE_RULE_ID, { isClone: true }),
      { wrapper }
    );
    await waitFor(() => expect(formResult.current.parsedSeqValues).toBeDefined());

    const { result: stateResult } = renderHook(
      () => useSequenceBuilderState(formResult.current.parsedSeqValues),
      { wrapper }
    );

    // A clone is saved without a rule id, so it is created instead of replacing the original.
    await act(async () => {
      await stateResult.current.save(formResult.current.methods.getValues());
    });

    expect(mockUpsertRule).not.toHaveBeenCalled();
    expect(mockCreateRule).toHaveBeenCalledTimes(1);
    expect(mockCreateRule).toHaveBeenCalledWith(expect.objectContaining({ reason: REASON }));
  });
});
