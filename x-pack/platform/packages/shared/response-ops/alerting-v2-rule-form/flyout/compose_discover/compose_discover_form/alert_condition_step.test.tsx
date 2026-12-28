/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useForm, FormProvider, type UseFormReturn } from 'react-hook-form';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@kbn/react-query';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { createTestQueryClient, createMockServices } from '../../../test_utils';
import { RuleFormProvider, type RuleFormServices } from '../../../form/contexts';
import { createInitialState } from '../use_compose_discover_state';
import type { ComposeDiscoverState } from '../types';
import type { FormValues, RuleQuery } from '../../../form/types';
import { AlertConditionStep } from './alert_condition_step';
import { ComposeDiscoverForm } from './compose_discover_form';
import { QueryFieldRules } from './query_field_rules';

jest.mock('@kbn/esql-utils', () => ({
  ...jest.requireActual('@kbn/esql-utils'),
  getEsqlColumns: jest.fn(async () => []),
}));

jest.mock('../use_compose_discover_time_field', () => ({
  useComposeDiscoverTimeField: () => ({
    timeFieldOptions: [{ value: '@timestamp', text: '@timestamp' }],
    isTimeFieldResolved: true,
  }),
}));

const BASE_QUERY = 'FROM logs-*';
const ALERT_BLOCK = '| WHERE count > 100';

const createState = (overrides: Partial<ComposeDiscoverState> = {}): ComposeDiscoverState => ({
  ...createInitialState({ mode: 'create' }),
  ...overrides,
});

const BASE_COMPOSE_VALUES: FormValues = {
  kind: 'alert',
  metadata: { name: '', enabled: true },
  timeField: '@timestamp',
  schedule: { every: '1m', lookback: '5m' },
  query: {
    base: BASE_QUERY,
    breach: { segment: ALERT_BLOCK },
  },
  stateTransitionAlertDelayMode: 'immediate',
  stateTransitionRecoveryDelayMode: 'immediate',
};

const createComposeFormWrapper = (
  formValueOverrides: Partial<FormValues> = {},
  services: RuleFormServices = createMockServices(),
  formRef?: { current: UseFormReturn<FormValues> | null },
  queryCommitted = true
) => {
  const queryClient = createTestQueryClient();
  const defaultValues: FormValues = {
    ...BASE_COMPOSE_VALUES,
    ...formValueOverrides,
  };

  const Wrapper = ({ children }: { children: React.ReactNode }) => {
    const form = useForm<FormValues>({ defaultValues, mode: 'onBlur' });
    if (formRef) {
      formRef.current = form;
    }
    return (
      <IntlProvider locale="en">
        <QueryClientProvider client={queryClient}>
          <FormProvider {...form}>
            <RuleFormProvider services={services} meta={{ layout: 'flyout' }}>
              <QueryFieldRules queryCommitted={queryCommitted} />
              {children}
            </RuleFormProvider>
          </FormProvider>
        </QueryClientProvider>
      </IntlProvider>
    );
  };

  return Wrapper;
};

interface RenderOptions {
  preserveInitialGrouping?: boolean;
  formValueOverrides?: Partial<FormValues>;
}

const renderStep = (
  stateOverrides: Partial<ComposeDiscoverState> = {},
  { preserveInitialGrouping = false, formValueOverrides = {} }: RenderOptions = {}
) => {
  const state = createState({
    queryCommitted: true,
    ...stateOverrides,
  });
  const dispatch = jest.fn();
  const services = createMockServices();
  const formRef: { current: UseFormReturn<FormValues> | null } = { current: null };

  const step = (
    <AlertConditionStep
      state={state}
      dispatch={dispatch}
      services={services}
      preserveInitialGrouping={preserveInitialGrouping}
      lastGroupingQueryRef={{ current: null }}
    />
  );
  const { rerender } = render(step, {
    wrapper: createComposeFormWrapper(formValueOverrides, services, formRef, state.queryCommitted),
  });

  return { dispatch, state, formRef, step, rerender };
};

const UNIFIED_QUERY: RuleQuery = {
  base: 'FROM logs-* | LIMIT 10',
  breach: { segment: '' },
};

const SPLIT_QUERY: RuleQuery = {
  base: 'FROM logs-* | STATS count = COUNT(*) BY host.name',
  breach: { segment: '| WHERE count > 100' },
};

const SPLIT_QUERY_EMPTY_BASE: RuleQuery = {
  base: '',
  breach: { segment: '| WHERE count > 100' },
};

describe('AlertConditionStep', () => {
  describe('query display', () => {
    it('shows the before-apply summary state when query is not committed (alert)', () => {
      renderStep({ queryCommitted: false });

      expect(screen.getByTestId('esqlQuerySummarySection-before_apply')).toBeInTheDocument();
      expect(screen.getByText('Open the editor to write your ES|QL query')).toBeInTheDocument();
      expect(screen.getByTestId('esqlSummaryOpenEditor')).toBeInTheDocument();
    });

    it('shows a unified query summary for signal kind without alert-condition messaging', () => {
      renderStep(
        { queryCommitted: true },
        { formValueOverrides: { kind: 'signal', query: UNIFIED_QUERY } }
      );

      expect(screen.getByTestId('esqlQuerySummarySection-no_alert_condition')).toBeInTheDocument();
      expect(screen.getByTestId('esqlSummaryOpenEditor')).toBeInTheDocument();
      expect(screen.getByText('FROM logs-* | LIMIT 10')).toBeInTheDocument();
      expect(
        screen.queryByText('Base query defined — no separate alert condition')
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('esqlSummaryNoAlertConditionCallout')).not.toBeInTheDocument();
    });

    it('shows the success state with base and alert condition for alert kind', () => {
      renderStep(
        { queryCommitted: true },
        { formValueOverrides: { kind: 'alert', query: SPLIT_QUERY } }
      );

      expect(screen.getByTestId('esqlQuerySummarySection-success')).toBeInTheDocument();
      expect(screen.getByText('Base query')).toBeInTheDocument();
      expect(screen.getByText('Alert condition')).toBeInTheDocument();
      expect(screen.getByTestId('esqlSummaryOpenEditor')).toBeInTheDocument();
    });

    it('shows split-failed state (no callout) when base query is empty', () => {
      renderStep(
        { queryCommitted: true },
        { formValueOverrides: { kind: 'alert', query: SPLIT_QUERY_EMPTY_BASE } }
      );

      expect(screen.getByTestId('esqlQuerySummarySection-split_failed')).toBeInTheDocument();
      expect(screen.getByText('Review your query or separate it manually')).toBeInTheDocument();
    });

    it('shows the no-alert-condition callout when base is present but alert condition is empty', () => {
      renderStep(
        { queryCommitted: true },
        {
          formValueOverrides: {
            kind: 'alert',
            query: { base: 'FROM logs-*', breach: { segment: '' } },
          },
        }
      );

      expect(screen.getByTestId('esqlSummaryNoAlertConditionCallout')).toBeInTheDocument();
      expect(screen.getByText('No alert condition')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Without an alert condition, every row returned by the base query is treated as a breach.'
        )
      ).toBeInTheDocument();
    });

    it('shows the empty-query callout when both base and alert condition are empty', () => {
      renderStep(
        { queryCommitted: true },
        {
          formValueOverrides: {
            kind: 'alert',
            query: { base: '', breach: { segment: '' } },
          },
        }
      );

      expect(screen.getByTestId('esqlQuerySummarySection-empty')).toBeInTheDocument();
      expect(screen.getByTestId('esqlSummaryEmptyCallout')).toBeInTheDocument();
      expect(screen.queryByTestId('esqlSummaryNoAlertConditionCallout')).not.toBeInTheDocument();
    });

    it('does not show the no-alert-condition callout when both queries are defined', () => {
      renderStep(
        { queryCommitted: true },
        { formValueOverrides: { kind: 'alert', query: SPLIT_QUERY } }
      );

      expect(screen.queryByTestId('esqlSummaryNoAlertConditionCallout')).not.toBeInTheDocument();
    });
  });

  describe('editor buttons', () => {
    it('disables the edit CTA when child flyout is open (alert before apply)', () => {
      renderStep({ queryCommitted: false, childOpen: true });

      expect(screen.getByTestId('esqlSummaryOpenEditor')).toBeDisabled();
    });

    it('disables "Edit query" when child flyout is open (signal)', () => {
      renderStep(
        { queryCommitted: true, childOpen: true },
        { formValueOverrides: { kind: 'signal', query: UNIFIED_QUERY } }
      );

      expect(screen.getByTestId('esqlSummaryOpenEditor')).toBeDisabled();
    });

    it('disables the edit CTA when child flyout is open (alert committed)', () => {
      renderStep(
        { queryCommitted: true, childOpen: true },
        { formValueOverrides: { kind: 'alert', query: SPLIT_QUERY } }
      );

      expect(screen.getByTestId('esqlSummaryOpenEditor')).toBeDisabled();
    });

    it('dispatches OPEN_CHILD_FOR_STEP on edit CTA click', () => {
      const { dispatch, state } = renderStep({ queryCommitted: false, childOpen: false });

      fireEvent.click(screen.getByTestId('esqlSummaryOpenEditor'));

      expect(dispatch).toHaveBeenCalledWith({
        type: 'OPEN_CHILD_FOR_STEP',
        step: state.step,
        isAlert: true,
      });
    });
  });

  describe('time field', () => {
    it('renders the time field selector', () => {
      renderStep({ queryCommitted: true });

      expect(screen.getByTestId('composeDiscoverTimeField')).toBeInTheDocument();
    });

    it('disables time field when child flyout is open', () => {
      renderStep({ queryCommitted: true, childOpen: true });

      expect(screen.getByTestId('composeDiscoverTimeField')).toBeDisabled();
    });
  });

  describe('group fields', () => {
    it('renders the group fields selector', () => {
      renderStep({ queryCommitted: true });

      expect(screen.getByTestId('composeDiscoverGroupFields')).toBeInTheDocument();
    });
  });

  describe('query-dependent field gating', () => {
    it('disables time field and group fields when no query is committed', () => {
      renderStep({ queryCommitted: false });

      expect(screen.getByTestId('composeDiscoverTimeField')).toBeDisabled();
      expect(screen.getByTestId('comboBoxSearchInput')).toBeDisabled();
    });

    it('disables time field and group fields when the committed query is empty', () => {
      renderStep(
        { queryCommitted: true },
        {
          formValueOverrides: {
            kind: 'alert',
            query: { base: '', breach: { segment: '' } },
          },
        }
      );

      expect(screen.getByTestId('composeDiscoverTimeField')).toBeDisabled();
      expect(screen.getByTestId('comboBoxSearchInput')).toBeDisabled();
    });

    it('enables time field and group fields once a usable query is committed', () => {
      renderStep(
        { queryCommitted: true },
        { formValueOverrides: { kind: 'alert', query: SPLIT_QUERY } }
      );

      expect(screen.getByTestId('composeDiscoverTimeField')).toBeEnabled();
      expect(screen.getByTestId('comboBoxSearchInput')).toBeEnabled();
    });
  });

  describe('group-by auto-population in tracking mode', () => {
    it('keeps a manual subset of inferred fields across Next and Back until the query changes', () => {
      const services = createMockServices();
      const formRef: { current: UseFormReturn<FormValues> | null } = { current: null };
      const query = {
        ...SPLIT_QUERY,
        base: 'FROM logs-* | STATS count = COUNT(*) BY service.name, host.name',
      };
      const formAt = (step: number) => (
        <ComposeDiscoverForm
          state={createState({ step, queryCommitted: true })}
          dispatch={jest.fn()}
          services={services}
          onRecoveryTypeChange={jest.fn()}
          onKindChange={jest.fn()}
          isEditing={false}
          preserveInitialGrouping={false}
        />
      );
      const { rerender } = render(formAt(0), {
        wrapper: createComposeFormWrapper({ query }, services, formRef),
      });

      expect(formRef.current?.getValues('grouping')?.fields).toEqual(['service.name', 'host.name']);
      act(() =>
        formRef.current?.setValue('grouping', { fields: ['service.name'] }, { shouldDirty: true })
      );
      rerender(formAt(1));
      rerender(formAt(0));
      expect(formRef.current?.getValues('grouping')?.fields).toEqual(['service.name']);

      act(() => formRef.current?.setValue('query', SPLIT_QUERY));
      expect(formRef.current?.getValues('grouping')?.fields).toEqual(['host.name']);
    });

    it('does not infer grouping for a prefilled query with no group fields', () => {
      const { formRef } = renderStep(
        {},
        {
          preserveInitialGrouping: true,
          formValueOverrides: { query: SPLIT_QUERY },
        }
      );

      expect(formRef.current?.getValues('grouping')).toBeUndefined();
    });

    it('keeps grouping cleared when returning to the condition step', () => {
      const { formRef, rerender, step } = renderStep(
        {},
        {
          preserveInitialGrouping: true,
          formValueOverrides: { query: SPLIT_QUERY, grouping: { fields: ['host.name'] } },
        }
      );

      expect(screen.getByText('host.name')).toBeInTheDocument();
      act(() => formRef.current?.setValue('grouping', undefined, { shouldDirty: true }));
      rerender(<></>);
      rerender(step);

      expect(formRef.current?.getValues('grouping')).toBeUndefined();
    });

    it('keeps prefilled grouping until a different query is applied', async () => {
      const { formRef } = renderStep(
        { queryCommitted: true },
        {
          preserveInitialGrouping: true,
          formValueOverrides: {
            query: {
              base: 'FROM logs-* | STATS total = COUNT(*) BY application = service.name',
              breach: { segment: '| WHERE total > 100' },
            },
            grouping: { fields: ['application'] },
          },
        }
      );

      expect(formRef.current?.getValues('grouping')).toEqual({ fields: ['application'] });
      act(() => formRef.current?.setValue('query', SPLIT_QUERY));
      await waitFor(() => {
        expect(formRef.current?.getValues('grouping')).toEqual({ fields: ['host.name'] });
      });
    });

    it('extracts BY columns from the base query', async () => {
      renderStep(
        { queryCommitted: true },
        {
          formValueOverrides: {
            query: {
              base: 'FROM logs-*\n| STATS count = COUNT(*) BY host.name',
              breach: { segment: '| WHERE count > 100' },
            },
          },
        }
      );

      await waitFor(() => {
        expect(screen.getByText('host.name')).toBeInTheDocument();
      });
    });

    it('extracts multiple BY columns from the base query', async () => {
      renderStep(
        { queryCommitted: true },
        {
          formValueOverrides: {
            query: {
              base: 'FROM kibana_sample_data_ecommerce\n| STATS total = SUM(taxful_total_price) BY customer_gender, day_of_week',
              breach: { segment: '| WHERE total > 1000' },
            },
          },
        }
      );

      await waitFor(() => {
        expect(screen.getByText('customer_gender')).toBeInTheDocument();
        expect(screen.getByText('day_of_week')).toBeInTheDocument();
      });
    });

    it('keeps edited group fields when the saved query shows up after the first paint', async () => {
      const services = createMockServices();
      const queryClient = createTestQueryClient();
      const formRef: { current: UseFormReturn<FormValues> | null } = { current: null };
      const savedQuery: RuleQuery = {
        base: 'FROM logs-*\n| STATS count = COUNT(*) BY host.name',
        breach: { segment: '| WHERE count > 100' },
      };

      const Harness = ({ queryCommitted }: { queryCommitted: boolean }) => {
        const lastGroupingQueryRef = React.useRef<string | null>(null);
        const form = useForm<FormValues>({
          defaultValues: {
            ...BASE_COMPOSE_VALUES,
            grouping: { fields: ['service.name'] },
            query: savedQuery,
          },
        });
        formRef.current = form;
        return (
          <IntlProvider locale="en">
            <QueryClientProvider client={queryClient}>
              <FormProvider {...form}>
                <RuleFormProvider services={services} meta={{ layout: 'flyout' }}>
                  <QueryFieldRules queryCommitted={queryCommitted} />
                  <AlertConditionStep
                    state={createState({ queryCommitted })}
                    dispatch={jest.fn()}
                    services={services}
                    preserveInitialGrouping
                    lastGroupingQueryRef={lastGroupingQueryRef}
                  />
                </RuleFormProvider>
              </FormProvider>
            </QueryClientProvider>
          </IntlProvider>
        );
      };

      const view = render(<Harness queryCommitted={false} />);
      expect(screen.getByText('service.name')).toBeInTheDocument();

      view.rerender(<Harness queryCommitted={true} />);

      await waitFor(() => {
        expect(formRef.current?.getValues('grouping')).toEqual({ fields: ['service.name'] });
      });
      expect(screen.getByText('service.name')).toBeInTheDocument();
      expect(screen.queryByText('host.name')).not.toBeInTheDocument();

      act(() => {
        formRef.current?.setValue('query', {
          base: 'FROM logs-*\n| STATS count = COUNT(*) BY new.field',
          breach: { segment: '| WHERE count > 100' },
        });
      });

      await waitFor(() => {
        expect(screen.getByText('new.field')).toBeInTheDocument();
      });
    });

    it('clears group fields when the base query has no STATS BY', async () => {
      renderStep(
        { queryCommitted: true },
        {
          formValueOverrides: {
            query: {
              base: 'FROM logs-*\n| STATS count = COUNT(*)',
              breach: { segment: '| WHERE count > 100' },
            },
          },
        }
      );

      const comboBox = screen.getByTestId('composeDiscoverGroupFields');
      await waitFor(() => {
        expect(comboBox).toBeInTheDocument();
      });
      expect(comboBox.querySelectorAll('[data-test-subj="euiComboBoxPill"]')).toHaveLength(0);
    });
  });

  describe('query field validation', () => {
    it('passes trigger for an alert with base but no breach segment (conditionless rule)', async () => {
      const { formRef } = renderStep(
        { queryCommitted: true },
        {
          formValueOverrides: {
            kind: 'alert',
            query: {
              base: 'FROM logs-*',
              breach: { segment: '' },
            },
          },
        }
      );

      let valid = false;
      await act(async () => {
        valid = await formRef.current!.trigger('query');
      });

      expect(valid).toBe(true);
      expect(screen.queryByTestId('composeDiscoverQueryFieldError')).not.toBeInTheDocument();
    });

    it('passes trigger for a valid split alert query', async () => {
      const { formRef } = renderStep(
        { queryCommitted: true },
        { formValueOverrides: { kind: 'alert', query: SPLIT_QUERY } }
      );

      let valid = false;
      await act(async () => {
        valid = await formRef.current!.trigger('query');
      });

      expect(valid).toBe(true);
      expect(screen.queryByTestId('composeDiscoverQueryFieldError')).not.toBeInTheDocument();
    });

    it('passes trigger for a unified alert query without a WHERE clause (conditionless rule)', async () => {
      const { formRef } = renderStep(
        { queryCommitted: true },
        {
          formValueOverrides: {
            kind: 'alert',
            query: { base: 'FROM logs-*', breach: { segment: '' } },
          },
        }
      );

      let valid = false;
      await act(async () => {
        valid = await formRef.current!.trigger('query');
      });

      expect(valid).toBe(true);
      expect(screen.queryByTestId('composeDiscoverQueryFieldError')).not.toBeInTheDocument();
    });
  });
});
