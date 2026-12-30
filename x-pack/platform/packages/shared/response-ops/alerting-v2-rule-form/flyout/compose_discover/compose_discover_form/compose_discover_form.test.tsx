/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DASHBOARD_ARTIFACT_TYPE, RUNBOOK_ARTIFACT_TYPE } from '@kbn/alerting-v2-constants';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { QueryClientProvider } from '@kbn/react-query';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { FormProvider, useForm } from 'react-hook-form';
import { ComposeDiscoverForm, getSteps } from '.';
import { validateStep } from '../validate_step';
import {
  Comparator,
  Aggregation,
  DEFAULT_THRESHOLD_FORM_VALUES,
} from '../rule_builder/threshold/form_types';
import { BuilderStateProvider } from '../rule_builder/builder_state_context';
import { thresholdRuleBuilder } from '../rule_builder/registry';
import { RuleFormProvider, type RuleFormServices } from '../../../form/contexts';
import { createMockServices, createTestQueryClient } from '../../../test_utils';
import type { FormValues } from '../../../form/types';
import type { ComposeDiscoverState } from '../types';
import { createInitialState } from '../use_compose_discover_state';

jest.mock('./alert_condition_step', () => ({
  AlertConditionStep: () => <div data-test-subj="mockAlertConditionStep" />,
}));

jest.mock('@kbn/core-di-browser', () => ({
  useService: () => ({ mgetWorkflows: jest.fn().mockResolvedValue([]) }),
}));

const createState = (overrides: Partial<ComposeDiscoverState> = {}): ComposeDiscoverState => ({
  ...createInitialState({ mode: 'create' }),
  ...overrides,
});

const BASE_COMPOSE_VALUES: FormValues = {
  kind: 'alert',
  metadata: { name: 'Test rule', enabled: true },
  timeField: '@timestamp',
  schedule: { every: '1m', lookback: '5m' },
  query: { base: '', breach: { segment: '' } },
  stateTransitionAlertDelayMode: 'immediate',
  stateTransitionRecoveryDelayMode: 'immediate',
  artifacts: [],
  runbookArtifacts: [],
  dashboardArtifacts: [],
};

const DASHBOARD_ID = 'dashboard-123';
const DASHBOARD_TITLE = 'Dashboard 123';

const mockFindByIds = jest.fn(async (ids: string[]) =>
  ids.map((id) =>
    id === DASHBOARD_ID
      ? { id, status: 'success', attributes: { title: DASHBOARD_TITLE } }
      : { id, status: 'error', notFound: true, error: new Error('not found') }
  )
);

const mockFindDashboardsService = jest.fn(async () => ({
  search: jest.fn(async () => ({
    data: [],
    meta: { page: 1, per_page: 100, total: 0 },
  })),
  findById: jest.fn(),
  findByIds: mockFindByIds,
  findByTitle: jest.fn(),
}));

const mockDashboard = {
  findDashboardsService: mockFindDashboardsService,
} as unknown as DashboardStart;

const createComposeFormWrapper = (
  defaultValues: FormValues = BASE_COMPOSE_VALUES,
  services: RuleFormServices = { ...createMockServices(), dashboard: mockDashboard }
) => {
  const queryClient = createTestQueryClient();

  return ({ children }: { children: React.ReactNode }) => {
    const form = useForm<FormValues>({ defaultValues });

    return (
      <IntlProvider locale="en">
        <QueryClientProvider client={queryClient}>
          <FormProvider {...form}>
            <RuleFormProvider services={services} meta={{ layout: 'flyout' }}>
              {children}
            </RuleFormProvider>
          </FormProvider>
        </QueryClientProvider>
      </IntlProvider>
    );
  };
};

const renderComposeDiscoverDetailsStep = (defaultValues: FormValues = BASE_COMPOSE_VALUES) =>
  render(
    <ComposeDiscoverForm
      state={createState({ step: 2 })}
      dispatch={jest.fn()}
      services={{ ...createMockServices(), dashboard: mockDashboard }}
      onRecoveryTypeChange={jest.fn()}
      onKindChange={jest.fn()}
      isEditing={false}
      preserveInitialGrouping={false}
    />,
    { wrapper: createComposeFormWrapper(defaultValues) }
  );

describe('step validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('alertCondition step validation', () => {
    const alertStep = getSteps(false).steps.find((s) => s.id === 'alertCondition')!;

    it('declares query fields, queryCommitted meetsPrecondition, and no custom validate', () => {
      expect(alertStep.fields).toEqual(['query']);
      expect(alertStep.validate).toBeUndefined();
      expect(alertStep.meetsPrecondition?.(createState({ queryCommitted: true }))).toBe(true);
      expect(alertStep.meetsPrecondition?.(createState({ queryCommitted: false }))).toBe(false);
    });

    it('delegates to methods.trigger with query when meetsPrecondition passes', async () => {
      const state = createState({ queryCommitted: true });
      const methods = {
        trigger: jest.fn().mockResolvedValue(true),
      } as unknown as UseFormReturn<FormValues>;

      const result = await validateStep(alertStep, methods, state);

      expect(methods.trigger).toHaveBeenCalledWith(['query']);
      expect(result).toBe(true);
    });

    it('returns false when queryCommitted is false without calling trigger', async () => {
      const state = createState({ queryCommitted: false });
      const methods = {
        trigger: jest.fn(),
      } as unknown as UseFormReturn<FormValues>;

      expect(await validateStep(alertStep, methods, state)).toBe(false);
      expect(methods.trigger).not.toHaveBeenCalled();
    });

    it('returns false when trigger rejects query validation', async () => {
      const state = createState({ queryCommitted: true });
      const methods = {
        trigger: jest.fn().mockResolvedValue(false),
      } as unknown as UseFormReturn<FormValues>;

      expect(await validateStep(alertStep, methods, state)).toBe(false);
    });
  });

  describe('details step validation', () => {
    const detailsStep = getSteps(false).steps.find((s) => s.id === 'details')!;

    it('declares the name and reason fields and no custom validate', () => {
      expect(detailsStep.fields).toEqual(['metadata.name', 'reason.template']);
      expect(detailsStep.validate).toBeUndefined();
    });

    it('delegates to methods.trigger with the name and reason', async () => {
      const state = createState();
      const methods = {
        trigger: jest.fn().mockResolvedValue(true),
      } as unknown as UseFormReturn<FormValues>;

      const result = await validateStep(detailsStep, methods, state);

      expect(methods.trigger).toHaveBeenCalledWith(['metadata.name', 'reason.template']);
      expect(result).toBe(true);
    });

    it('returns false when trigger rejects validation', async () => {
      const state = createState();
      const methods = {
        trigger: jest.fn().mockResolvedValue(false),
      } as unknown as UseFormReturn<FormValues>;

      const result = await validateStep(detailsStep, methods, state);

      expect(result).toBe(false);
    });
  });

  describe('details.render', () => {
    it('renders runbook and related dashboard artifact fields', () => {
      renderComposeDiscoverDetailsStep();

      expect(screen.getByText('Rule details')).toBeInTheDocument();
      expect(screen.getByText('Artifacts')).toBeTruthy();
      expect(screen.getByText('Runbook')).toBeTruthy();
      expect(screen.getByTestId('addRunbookButton')).toBeTruthy();
      expect(screen.getByText('Related dashboards')).toBeTruthy();
      expect(screen.getByPlaceholderText('Link related dashboards for investigation')).toBeTruthy();
    });

    it('renders existing runbook and related dashboard artifacts', async () => {
      renderComposeDiscoverDetailsStep({
        ...BASE_COMPOSE_VALUES,
        runbookArtifacts: [
          {
            id: 'runbook-id',
            type: RUNBOOK_ARTIFACT_TYPE,
            data: { content: 'Investigate failed transactions\nCheck service logs' },
          },
        ],
        dashboardArtifacts: [
          {
            id: 'dashboard-id',
            type: DASHBOARD_ARTIFACT_TYPE,
            data: { dashboard_id: DASHBOARD_ID },
          },
        ],
      });

      expect(screen.getByText('Investigate failed transactions')).toBeTruthy();
      expect(screen.getByLabelText('Edit Runbook')).toBeTruthy();
      expect(screen.getByLabelText('Delete Runbook')).toBeTruthy();

      await waitFor(() => {
        expect(screen.getByText(DASHBOARD_TITLE)).toBeTruthy();
      });
      expect(mockFindByIds).toHaveBeenCalledWith([DASHBOARD_ID]);
    });
  });

  describe('step registry', () => {
    it('outcome has no validate function', () => {
      const outcomeStep = getSteps(true).steps.find((s) => s.id === 'outcome')!;
      expect(outcomeStep.validate).toBeUndefined();
    });

    it('outcome triggers both lifecycle fields, so the no-data rule blocks "Next"', () => {
      const outcomeStep = getSteps(true).steps.find((s) => s.id === 'outcome')!;
      expect(outcomeStep.fields).toEqual(['recovery', 'noData']);
    });

    it('builderCondition does not inherit queryCommitted meetsPrecondition from the ES|QL registry', () => {
      const builderStep = getSteps(true, 'threshold', thresholdRuleBuilder).steps.find(
        (s) => s.id === 'builderCondition'
      )!;
      expect(builderStep.meetsPrecondition).toBeUndefined();
      expect(builderStep.fields).toBeUndefined();
    });

    it('validateStep uses threshold builder validation without queryCommitted', async () => {
      const builderStep = getSteps(true, 'threshold', thresholdRuleBuilder).steps.find(
        (s) => s.id === 'builderCondition'
      )!;
      const state = createState({ queryCommitted: false });
      const methods = {} as UseFormReturn<FormValues>;
      const validBuilderState = {
        indexPattern: 'logs-*',
        timeField: '@timestamp',
        stats: [{ id: 's1', label: 'count', aggregation: Aggregation.COUNT }],
        evaluations: [],
        alertConditions: [
          { id: 'c1', metric: 'count', comparator: Comparator.GT, threshold: [100] },
        ],
        conditionOperator: 'AND' as const,
        groupByFields: [],
      };

      expect(await validateStep(builderStep, methods, state, undefined, validBuilderState)).toBe(
        true
      );
      expect(await validateStep(builderStep, methods, state, undefined, undefined)).toBe(false);
    });
  });

  describe('notifications step validation', () => {
    const notificationsStep = getSteps(true).steps.find((s) => s.id === 'notifications')!;

    it('validates the routing tags field and has no custom validate', () => {
      expect(notificationsStep.fields).toEqual(['metadata.routingTags']);
      expect(notificationsStep.validate).toBeUndefined();
    });

    it('triggers validation of the routing tags field', async () => {
      const state = createState();
      const methods = {
        trigger: jest.fn().mockResolvedValue(false),
      } as unknown as UseFormReturn<FormValues>;

      const result = await validateStep(notificationsStep, methods, state);

      expect(methods.trigger).toHaveBeenCalledWith(['metadata.routingTags']);
      expect(result).toBe(false);
    });

    it('is not a step for signal rules', () => {
      expect(getSteps(false).steps.map(({ id }) => id)).not.toContain('notifications');
    });
  });

  describe('notifications.render', () => {
    const renderNotificationsStep = (ruleId?: string) =>
      render(
        <ComposeDiscoverForm
          state={createState({ step: 3 })}
          dispatch={jest.fn()}
          services={{ ...createMockServices(), dashboard: mockDashboard }}
          onRecoveryTypeChange={jest.fn()}
          onKindChange={jest.fn()}
          isEditing={ruleId !== undefined}
          preserveInitialGrouping={ruleId !== undefined}
        />,
        { wrapper: createComposeFormWrapper() }
      );

    it('renders the action policies section in create mode', async () => {
      renderNotificationsStep();
      await waitFor(() => {
        expect(screen.getByText('Action policies')).toBeInTheDocument();
      });
    });

    it('renders the action policies section in edit mode', async () => {
      renderNotificationsStep('rule-1');
      await waitFor(() => {
        expect(screen.getByText('Action policies')).toBeInTheDocument();
      });
    });
  });

  it('includes the correct steps based on isAlert', () => {
    expect(getSteps(false).steps.map((step) => step.id)).toEqual([
      'alertCondition',
      'outcome',
      'details',
    ]);
    expect(getSteps(true).steps.map((step) => step.id)).toEqual([
      'alertCondition',
      'outcome',
      'details',
      'notifications',
    ]);
  });
});

describe('shell shared fields', () => {
  const renderShell = (
    stateOverrides: Partial<ComposeDiscoverState> = {},
    formOverrides: Partial<FormValues> = {},
    isEditing = false
  ) => {
    const services = { ...createMockServices(), dashboard: mockDashboard };
    return render(
      <ComposeDiscoverForm
        state={createState({ queryCommitted: true, ...stateOverrides })}
        dispatch={jest.fn()}
        services={services}
        onRecoveryTypeChange={jest.fn()}
        onKindChange={jest.fn()}
        isEditing={isEditing}
        preserveInitialGrouping={isEditing}
      />,
      { wrapper: createComposeFormWrapper({ ...BASE_COMPOSE_VALUES, ...formOverrides }, services) }
    );
  };

  it('renders ScheduleField and LookbackWindowField on alert condition step without kind or alert delay', () => {
    renderShell({ step: 0 }, { kind: 'alert' });

    expect(screen.queryByTestId('composeDiscoverKindSelect')).not.toBeInTheDocument();
    expect(screen.queryByText('Alert conditions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('alertDelayFormRow')).not.toBeInTheDocument();
    expect(screen.getByText('Rule execution')).toBeInTheDocument();
    expect(screen.getByText('Schedule')).toBeInTheDocument();
    expect(screen.getByText('Lookback Window')).toBeInTheDocument();
  });

  it('renders Outcome kind cards, AlertDelayField, and Recovery for alert kind', () => {
    renderShell({ step: 1 }, { kind: 'alert' });

    expect(screen.getByTestId('composeDiscoverKindSelect')).toBeInTheDocument();
    expect(screen.getByText('Alert conditions')).toBeInTheDocument();
    expect(screen.getByTestId('alertDelayFormRow')).toBeInTheDocument();
    expect(screen.getByTestId('composeDiscoverRecoveryType')).toBeInTheDocument();
    expect(screen.queryByText('Rule execution')).not.toBeInTheDocument();
  });

  it('renders Outcome kind cards without alert-only fields for signal kind', () => {
    renderShell(
      { step: 1 },
      { kind: 'signal', query: { base: 'FROM logs-*', breach: { segment: '' } } }
    );

    expect(screen.getByTestId('composeDiscoverKindSelect')).toBeInTheDocument();
    expect(screen.queryByText('Alert conditions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('alertDelayFormRow')).not.toBeInTheDocument();
    expect(screen.queryByTestId('composeDiscoverRecoveryType')).not.toBeInTheDocument();
  });

  it('renders section titles on the threshold builder alert condition step', () => {
    const services = { ...createMockServices(), dashboard: mockDashboard };
    const builderState = DEFAULT_THRESHOLD_FORM_VALUES;
    render(
      <BuilderStateProvider builderState={builderState} setBuilderState={jest.fn()}>
        <ComposeDiscoverForm
          state={createState({ queryCommitted: true, step: 0 })}
          dispatch={jest.fn()}
          services={services}
          onRecoveryTypeChange={jest.fn()}
          onKindChange={jest.fn()}
          isEditing={false}
          preserveInitialGrouping={false}
          builderType="threshold"
        />
      </BuilderStateProvider>,
      { wrapper: createComposeFormWrapper({ ...BASE_COMPOSE_VALUES }, services) }
    );

    expect(screen.getByText('Rule execution')).toBeInTheDocument();
  });

  it('does not render shared fields on details step', () => {
    // step 2 = 'details' (alertCondition -> outcome -> details)
    renderShell({ step: 2 });

    expect(screen.queryByTestId('composeDiscoverKindSelect')).not.toBeInTheDocument();
    expect(screen.queryByTestId('alertDelayFormRow')).not.toBeInTheDocument();
    expect(screen.queryByText('Schedule')).not.toBeInTheDocument();
    expect(screen.queryByText('Lookback Window')).not.toBeInTheDocument();
  });

  it('renders KindSelect as read-only in edit mode on Outcome', () => {
    renderShell({ step: 1, queryCommitted: true, childOpen: false }, { kind: 'alert' }, true);

    expect(screen.getByTestId('composeDiscoverKindSelect-alert')).toBeInTheDocument();
    expect(screen.queryByTestId('composeDiscoverKindSelect-signal')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('composeDiscoverKindSelect-alert').querySelector('input')
    ).toBeDisabled();
  });

  it('shows the read-only outcome info tooltip in edit mode', () => {
    renderShell({ step: 1, queryCommitted: true, childOpen: false }, { kind: 'alert' }, true);

    expect(screen.getByTestId('composeDiscoverKindSelect-readOnlyTooltip')).toBeInTheDocument();
  });

  it('enables KindSelect in create mode on Outcome when sandbox is closed', () => {
    renderShell({ step: 1, queryCommitted: true, childOpen: false });

    expect(
      screen.getByTestId('composeDiscoverKindSelect-alert').querySelector('input')
    ).not.toBeDisabled();
  });

  it('does not show the read-only outcome info tooltip in create mode', () => {
    renderShell({ step: 1, queryCommitted: true, childOpen: false });

    expect(
      screen.queryByTestId('composeDiscoverKindSelect-readOnlyTooltip')
    ).not.toBeInTheDocument();
  });

  it('disables KindSelect when sandbox is open on Outcome', () => {
    renderShell({ step: 1, queryCommitted: true, childOpen: true });

    expect(
      screen.getByTestId('composeDiscoverKindSelect-alert').querySelector('input')
    ).toBeDisabled();
  });
});
