/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { createMemoryHistory } from 'history';
import { Route, Router } from '@kbn/shared-ux-router';
import { AutomationsPage } from './automations_page';
import {
  useAutomationRunsInRange,
  useAutomationRunActivity,
  useAutomationsRunsInRange,
  useAutomationsRunCounts,
  useCreateAutomation,
  useCurrentUsername,
  useDeleteAutomation,
  useRunAutomation,
  useFetchAutomations,
  useAutomationsLastRuns,
  useToggleAutomation,
  useUpdateAutomation,
} from '../../data/automations/use_automations';
import { useInvestigationQuotas } from '../../data/run_quotas/use_investigation_quotas';
import type { UseAllRelayAppBindings } from '../../data/relay_apps/use_relay_app_bindings';
import { useKibana } from '../../hooks/use_kibana';
import type { Automation } from '../../data/automations/use_automations';

// The option actions have their own tests; they need the ownership API these tests replace.
jest.mock('../ownership/option_actions', () => ({ OptionActions: () => null }));
jest.mock('../../data/automations/use_automations', () => ({
  AUTOMATIONS_LOAD_ERROR_TITLE: 'Failed to load automations',
  useAutomationRunsInRange: jest.fn(),
  useAutomationDetail: () => ({
    data: { isWorkflowMissing: false },
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  }),
  useRepairAutomation: () => ({ mutate: jest.fn(), isLoading: false }),
  useAutomationRunActivity: jest.fn(),
  useAutomationsRunsInRange: jest.fn(),
  useAutomationsRunCounts: jest.fn(),
  useCreateAutomation: jest.fn(),
  useCurrentUsername: jest.fn(),
  useDeleteAutomation: jest.fn(),
  useRunAutomation: jest.fn(),
  useFetchAutomations: jest.fn(),
  useAutomationsLastRuns: jest.fn(),
  useRefreshAutomations: jest.fn(() => jest.fn()),
  useToggleAutomation: jest.fn(),
  useUpdateAutomation: jest.fn(),
}));
jest.mock('../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
let mockTeams: Array<{ slug: string; name: string; status: string }> = [];
jest.mock('../../data/ownership/use_ownership_api', () => ({
  useOwnershipTeams: () => ({ data: { teams: mockTeams } }),
  useOwnershipServices: () => ({
    data: {
      services: [
        {
          id: 'checkout',
          name: 'checkout',
          status: 'confirmed',
          owner: { team: 'payments', name: 'Payments', status: 'confirmed' },
        },
        {
          id: 'search-api',
          name: 'search-api',
          status: 'confirmed',
          owner: { team: 'search', name: 'Search', status: 'confirmed' },
        },
      ],
    },
    isLoading: false,
  }),
}));
jest.mock('../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: () => ({ services: [], isLoading: false }),
}));
const mockAsk = jest.fn();
let mockHasAgent = true;
jest.mock('../knowledge/wiki/use_ask_nightshift', () => ({
  useAskNightshiftMessage: () => (mockHasAgent ? mockAsk : undefined),
}));
let mockServiceAccount: { data?: Record<string, unknown> } = {};
jest.mock('../../data/service_accounts/use_investigator_service_account', () => ({
  useInvestigatorServiceAccount: () => mockServiceAccount,
}));
jest.mock('../../data/run_quotas/use_investigation_quotas', () => ({
  useInvestigationQuotas: jest.fn(),
}));
jest.mock('../../data/rules/use_rule_catalog', () => ({ useRuleCatalog: () => ({ data: [] }) }));
let mockConnectedChannels: UseAllRelayAppBindings;
jest.mock('../../data/relay_apps/use_relay_app_bindings', () => ({
  ...jest.requireActual('../../data/relay_apps/use_relay_app_bindings'),
  useAllRelayAppBindings: () => mockConnectedChannels,
}));
jest.mock('./flyouts/create_flyout/create_automation_flyout', () => ({
  CreateAutomationFlyout: () => <div data-test-subj="createAutomationFlyoutStub">new</div>,
}));

const mockUseAutomationRunsInRange = useAutomationRunsInRange as jest.Mock;
const mockUseAutomationsRunsInRange = useAutomationsRunsInRange as jest.Mock;
const mockUseAutomationsRunCounts = useAutomationsRunCounts as jest.Mock;
const mockUseCreateAutomation = useCreateAutomation as jest.Mock;
const mockUseCurrentUsername = useCurrentUsername as jest.Mock;
const mockUseDeleteAutomation = useDeleteAutomation as jest.Mock;
const mockUseAutomationsLastRuns = useAutomationsLastRuns as jest.Mock;
const mockUseFetchAutomations = useFetchAutomations as jest.Mock;
const mockUseToggleAutomation = useToggleAutomation as jest.Mock;
const mockUseKibana = useKibana as jest.Mock;
const mockUseInvestigationQuotas = useInvestigationQuotas as jest.Mock;

const uiSettingsValues: Record<string, string> = {
  dateFormat: 'YYYY-MM-DD HH:mm:ss',
  'dateFormat:tz': 'Browser',
  'dateFormat:dow': 'Sunday',
};

describe('AutomationsPage', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  beforeEach(() => {
    (useAutomationRunActivity as jest.Mock).mockReturnValue({ data: { isRunning: false } });
    (useRunAutomation as jest.Mock).mockReturnValue({ mutate: jest.fn(), isLoading: false });

    mockConnectedChannels = {
      bindings: [],
      isLoading: false,
      isError: false,
      isComplete: true,
    };
    mockServiceAccount = {
      data: { serviceAccountsEnabled: true, canModifyBoundWorkflows: true },
    };
    mockUseKibana.mockReturnValue({
      services: {
        application: {
          capabilities: { nightshift: { manage: true } },
          navigateToUrl: jest.fn(),
          getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
        },
        http: { basePath: { prepend: (path: string) => path } },
        charts: { theme: { useChartsBaseTheme: () => ({}), useSparklineOverrides: () => ({}) } },
        uiSettings: {
          get: jest.fn((key: string) => uiSettingsValues[key]),
        },
      },
    });
    mockUseAutomationsLastRuns.mockReturnValue({
      data: undefined,
    });
    mockUseFetchAutomations.mockReturnValue({ data: { automations: [] }, isInitialLoading: false });
    mockUseAutomationsRunsInRange.mockReturnValue([]);
    mockUseAutomationsRunCounts.mockReturnValue(undefined);
    mockUseInvestigationQuotas.mockReturnValue({ data: undefined, refetch: jest.fn() });
    mockUseAutomationRunsInRange.mockReturnValue({ runs: [], isLoading: false });
    mockUseCreateAutomation.mockReturnValue({ mutate: jest.fn(), isLoading: false });
    mockUseCurrentUsername.mockReturnValue('Daniel Hughes');
    mockUseDeleteAutomation.mockReturnValue({ mutate: jest.fn(), isLoading: false });
    mockUseToggleAutomation.mockReturnValue({ mutate: jest.fn(), isLoading: false });
    (useUpdateAutomation as jest.Mock).mockReturnValue({ mutate: jest.fn(), isLoading: false });
  });

  const renderPage = (initialPath = '/automations') => {
    const history = createMemoryHistory({ initialEntries: [initialPath] });
    return {
      history,
      ...render(
        <I18nProvider>
          <Router history={history}>
            <>
              <Route path="/automations/:id/runs" component={AutomationsPage} />
              <Route path="/automations/:id" component={AutomationsPage} />
              <Route path="/automations" component={AutomationsPage} />
            </>
          </Router>
        </I18nProvider>
      ),
    };
  };

  describe('Slack channel binding', () => {
    const slackAutomation = (id: string, trigger: Record<string, unknown>) => ({
      id,
      name: `Automation ${id}`,
      isEnabled: true,
      tags: [],
      trigger: { rows: [trigger] },
      execution: { promptTemplate: 'Look into it.' },
      completions: [],
      runtime: {},
      author: 'alice',
    });
    const connected = (
      bindings: Array<{ channel: string; displayName: string }>
    ): UseAllRelayAppBindings => ({
      bindings: bindings.map((binding) => ({ ...binding, status: 'bound_to_self' })),
      isLoading: false,
      isError: false,
      isComplete: true,
    });

    beforeEach(() => {
      mockUseFetchAutomations.mockReturnValue({
        data: {
          automations: [
            slackAutomation('both', { kind: 'slack', event: 'message', channels: ['C1', 'C2'] }),
            slackAutomation('kept', { kind: 'slack', event: 'message', channels: ['C2'] }),
            slackAutomation('alert', { kind: 'alert' }),
            slackAutomation('schedule', { kind: 'schedule', schedulePreset: 'hourly' }),
          ],
        },
        isInitialLoading: false,
      });
    });

    it('flags only automations on a channel that is no longer connected', async () => {
      mockConnectedChannels = connected([{ channel: 'C2', displayName: 'oncall' }]);
      renderPage();

      const flags = screen.getAllByTestId('automationBrokenSlackChannel');
      expect(flags).toHaveLength(1);
      expect(screen.getByText('Automation both').closest('tr')).toContainElement(flags[0]);
      fireEvent.mouseOver(flags[0]);
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Slack channel not connected: C1. Messages there will not start this automation.'
      );
    });

    it('flags Slack automations after the only binding was deleted', () => {
      mockConnectedChannels = connected([]);
      renderPage();

      expect(screen.getAllByTestId('automationBrokenSlackChannel')).toHaveLength(2);
    });

    it.each([
      ['fails to load', { isError: true }],
      ['is still loading', { isLoading: true }],
    ])('flags nothing when the connected list %s', (_state, state) => {
      mockConnectedChannels = { ...connected([]), ...state };
      renderPage();

      expect(screen.queryByTestId('automationBrokenSlackChannel')).not.toBeInTheDocument();
    });

    it('shows a callout with a Settings link in the detail flyout', () => {
      mockConnectedChannels = connected([{ channel: 'C2', displayName: 'oncall' }]);
      renderPage('/automations/both');

      expect(screen.getByTestId('automationBrokenSlackChannelCallout')).toHaveTextContent(
        'Slack channel not connected: C1. Messages there will not start this automation.'
      );
      expect(screen.getByTestId('automationBrokenSlackChannelCalloutLink')).toHaveAttribute(
        'href',
        '/app/nightshift/settings/general'
      );
    });

    it('shows no callout in the detail flyout when every channel is connected', () => {
      mockConnectedChannels = connected([{ channel: 'C2', displayName: 'oncall' }]);
      renderPage('/automations/kept');

      expect(screen.queryByTestId('automationBrokenSlackChannelCallout')).not.toBeInTheDocument();
    });
  });

  it('runs an enabled scheduled automation immediately from the row menu', async () => {
    const automation = {
      id: 'scheduled-1',
      name: 'Health review',
      isEnabled: true,
      tags: [],
      trigger: { rows: [{ kind: 'schedule', schedulePreset: 'hourly' }] },
      execution: { promptTemplate: 'Review health.' },
      completions: [],
      runtime: {},
      author: 'alice',
    };
    mockUseFetchAutomations.mockReturnValue({
      data: { automations: [automation] },
      isInitialLoading: false,
    });
    const mutate = jest.fn();
    (useRunAutomation as jest.Mock).mockReturnValue({ mutate, isLoading: false });
    renderPage();
    fireEvent.click(screen.getByTestId('automationActions-scheduled-1'));
    fireEvent.click(screen.getByTestId('runAutomation'));
    expect(mutate).toHaveBeenCalledWith(automation, expect.anything());
    await waitFor(() => expect(screen.queryByTestId('runAutomation')).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([undefined, 'drop', 'queue', 'cancel_in_progress'] as const)(
    'handles an active execution with overlap policy %s in the row menu',
    async (overlapPolicy) => {
      mockUseFetchAutomations.mockReturnValue({
        data: {
          automations: [
            {
              id: 'scheduled-1',
              name: 'Health review',
              isEnabled: true,
              tags: [],
              trigger: { rows: [{ kind: 'schedule', schedulePreset: 'hourly' }] },
              execution: { promptTemplate: 'Review health.' },
              completions: [],
              runtime: { overlapPolicy },
              author: 'alice',
            },
          ],
        },
        isInitialLoading: false,
      });
      (useAutomationRunActivity as jest.Mock).mockReturnValue({ data: { isRunning: true } });
      const mutate = jest.fn();
      (useRunAutomation as jest.Mock).mockReturnValue({ mutate, isLoading: false });
      renderPage();
      fireEvent.click(screen.getByTestId('automationActions-scheduled-1'));
      const run = screen.getByTestId('runAutomation');
      if (overlapPolicy === undefined || overlapPolicy === 'drop') {
        expect(run).toBeDisabled();
        fireEvent.click(run);
        expect(mutate).not.toHaveBeenCalled();
        fireEvent.mouseOver(run);
        expect(await screen.findByRole('tooltip')).toHaveTextContent(
          'This automation is already running. Wait for it to finish before running it again.'
        );
      } else {
        expect(run).toBeEnabled();
        fireEvent.click(run);
        expect(mutate).toHaveBeenCalledTimes(1);
      }
    }
  );

  it.each(['manual_investigation', 'total_investigation'] as const)(
    'disables queued manual Run at the %s quota with a reset explanation',
    async (group) => {
      mockUseFetchAutomations.mockReturnValue({
        data: {
          automations: [
            {
              id: 'scheduled-1',
              name: 'Health review',
              isEnabled: true,
              tags: [],
              author: 'alice',
              trigger: { rows: [{ kind: 'schedule', schedulePreset: 'hourly' }] },
              execution: {},
              completions: [],
              runtime: { overlapPolicy: 'queue' },
            },
          ],
        },
        isInitialLoading: false,
      });
      mockUseInvestigationQuotas.mockReturnValue({
        data: {
          enabled: true,
          limits: {
            automatic_investigation: null,
            manual_investigation: null,
            total_investigation: null,
            [group]: 1,
          },
          counts: {
            automatic_investigation: 0,
            manual_investigation: 0,
            total_investigation: 0,
            [group]: 1,
          },
          window: {
            start: '2040-01-01T00:00:00.000Z',
            resetsAt: '2040-01-02T00:00:00.000Z',
            timezone: 'UTC',
          },
        },
      });
      const mutate = jest.fn();
      (useRunAutomation as jest.Mock).mockReturnValue({ mutate, isLoading: false });
      renderPage();
      fireEvent.click(screen.getByTestId('automationActions-scheduled-1'));
      const run = screen.getByTestId('runAutomation');
      expect(run).toBeDisabled();
      fireEvent.click(run);
      expect(mutate).not.toHaveBeenCalled();
      fireEvent.mouseOver(run);
      const tooltip = await screen.findByRole('tooltip');
      expect(tooltip).toHaveTextContent(
        group === 'manual_investigation'
          ? 'The daily manual investigation limit has been reached.'
          : 'The daily total investigation limit has been reached.'
      );
      expect(tooltip).toHaveTextContent('Jan 2');
      expect(tooltip).toHaveTextContent('UTC');
    }
  );

  it.each([
    { enabled: true, manualLimit: 1, manualCount: 0 },
    { enabled: true, manualLimit: null, manualCount: 20 },
    { enabled: false, manualLimit: 1, manualCount: 20 },
  ])(
    'keeps Run available for automatic-only limits, unlimited or disabled manual quotas: %j',
    (settings) => {
      mockUseFetchAutomations.mockReturnValue({
        data: {
          automations: [
            {
              id: 'scheduled-1',
              name: 'Health review',
              isEnabled: true,
              tags: [],
              author: 'alice',
              trigger: { rows: [{ kind: 'schedule', schedulePreset: 'hourly' }] },
              execution: {},
              completions: [],
              runtime: { dailyDispatchLimit: 1 },
            },
          ],
        },
        isInitialLoading: false,
      });
      mockUseAutomationsRunsInRange.mockReturnValue([{ data: { runs: [], usedToday: 100 } }]);
      mockUseInvestigationQuotas.mockReturnValue({
        data: {
          enabled: settings.enabled,
          limits: {
            automatic_investigation: 1,
            manual_investigation: settings.manualLimit,
            total_investigation: null,
          },
          counts: {
            automatic_investigation: 1,
            manual_investigation: settings.manualCount,
            total_investigation: 20,
          },
        },
      });
      renderPage();
      fireEvent.click(screen.getByTestId('automationActions-scheduled-1'));
      expect(screen.getByTestId('runAutomation')).toBeEnabled();
    }
  );

  it('disables Run for a disabled automation and explains why', async () => {
    mockUseFetchAutomations.mockReturnValue({
      data: {
        automations: [
          {
            id: 'disabled-1',
            name: 'Health review',
            isEnabled: false,
            tags: [],
            trigger: { rows: [{ kind: 'schedule', schedulePreset: 'hourly' }] },
            execution: { promptTemplate: 'Review health.' },
            completions: [],
            runtime: {},
            author: 'alice',
          },
        ],
      },
      isInitialLoading: false,
    });
    const mutate = jest.fn();
    (useRunAutomation as jest.Mock).mockReturnValue({ mutate, isLoading: false });
    renderPage();
    fireEvent.click(screen.getByTestId('automationActions-disabled-1'));
    const run = screen.getByTestId('runAutomation');
    expect(run).toBeDisabled();
    fireEvent.click(run);
    expect(mutate).not.toHaveBeenCalled();
    fireEvent.mouseOver(run);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'This automation is disabled. Enable it to run on a schedule or manually.'
    );
  });

  it.each([
    [true, [{ kind: 'alert' }], false],
    [true, [{ kind: 'slack', event: 'message' }], false],
    [true, [{ kind: 'schedule', schedulePreset: 'hourly' }, { kind: 'alert' }], false],
    [true, [{ kind: 'schedule', schedulePreset: 'hourly' }], true],
  ])(
    'disables Run for ineligible or pending automations: enabled=%s rows=%j pending=%s',
    (isEnabled, rows, isLoading) => {
      mockUseFetchAutomations.mockReturnValue({
        data: {
          automations: [
            {
              id: 'a1',
              name: 'Review',
              isEnabled,
              trigger: { rows },
              execution: {},
              completions: [],
              runtime: {},
              tags: [],
              author: 'alice',
            },
          ],
        },
        isInitialLoading: false,
      });
      const mutate = jest.fn();
      (useRunAutomation as jest.Mock).mockReturnValue({ mutate, isLoading });
      renderPage();
      fireEvent.click(screen.getByTestId('automationActions-a1'));
      expect(screen.getByTestId('runAutomation')).toBeDisabled();
      fireEvent.click(screen.getByTestId('runAutomation'));
      expect(mutate).not.toHaveBeenCalled();
    }
  );

  it('shows the empty state and create action when no automations exist', () => {
    renderPage();

    expect(screen.getByText('Automations run on triggers you define')).toBeInTheDocument();
    expect(screen.queryByTestId('automationsSearch')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create custom automation' }));
    expect(screen.getByTestId('createAutomationFlyoutStub')).toHaveTextContent('new');
  });

  it('is read-only for Nightshift managers without manage_security', () => {
    mockServiceAccount = {
      data: { serviceAccountsEnabled: true, canModifyBoundWorkflows: false },
    };
    renderPage();

    expect(screen.getByTestId('nightshiftAutomationsServiceAccountReadOnly')).toHaveTextContent(
      'manage_security'
    );
    // The action stays visible, disabled, so the reason is discoverable where it is needed.
    expect(screen.getByRole('button', { name: 'Create custom automation' })).toBeDisabled();
  });

  it('explains the missing privilege on the disabled create action', async () => {
    mockServiceAccount = {
      data: { serviceAccountsEnabled: true, canModifyBoundWorkflows: false },
    };
    renderPage();

    fireEvent.mouseOver(screen.getByRole('button', { name: 'Create custom automation' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Requires the manage_security cluster privilege'
    );
  });

  it('offers no edit actions to users without Nightshift manage', () => {
    mockUseKibana.mockReturnValue({
      services: {
        application: { capabilities: { nightshift: { manage: false } }, navigateToUrl: jest.fn() },
        http: { basePath: { prepend: (path: string) => path } },
        charts: { theme: { useChartsBaseTheme: () => ({}), useSparklineOverrides: () => ({}) } },
      },
    });
    mockServiceAccount = {
      data: { serviceAccountsEnabled: true, canModifyBoundWorkflows: false },
    };
    renderPage();

    expect(
      screen.queryByTestId('nightshiftAutomationsServiceAccountReadOnly')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Create custom automation' })
    ).not.toBeInTheDocument();
  });

  it('lets Nightshift managers edit automations while service accounts are off', () => {
    mockServiceAccount = {
      data: { serviceAccountsEnabled: false, canModifyBoundWorkflows: false },
    };
    renderPage();

    expect(
      screen.queryByTestId('nightshiftAutomationsServiceAccountReadOnly')
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create custom automation' })).toBeInTheDocument();
  });

  it('filters automations by name and clears filters', () => {
    mockUseFetchAutomations.mockReturnValue({
      data: {
        automations: [
          {
            id: 'automation-1',
            name: 'Alert triage',
            isEnabled: true,
            trigger: { rows: [{ kind: 'alert' }] },
            runtime: { dailyDispatchLimit: 20 },
            author: 'alice',
          },
          {
            id: 'automation-2',
            name: 'Weekly schedule',
            isEnabled: false,
            trigger: { rows: [{ kind: 'schedule' }] },
            runtime: { dailyDispatchLimit: 20 },
            author: 'bob',
          },
        ],
      },
      isInitialLoading: false,
    });

    renderPage();

    fireEvent.change(screen.getByTestId('automationsSearch'), { target: { value: 'weekly' } });
    expect(screen.getByText('Weekly schedule')).toBeInTheDocument();
    expect(screen.queryByText('Alert triage')).not.toBeInTheDocument();

    expect(screen.getByText('Showing 1 of 2 automations')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('automationsSearch'), { target: { value: 'nothing' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));
    expect(screen.getByText('Alert triage')).toBeInTheDocument();
    expect(screen.getByText('Weekly schedule')).toBeInTheDocument();
  });

  describe('teams', () => {
    const teamAutomation = (id: string, name: string, teams?: string[]) => ({
      id,
      name,
      isEnabled: true,
      trigger: { rows: [{ kind: 'alert' }] },
      runtime: { dailyDispatchLimit: 20 },
      author: 'alice',
      ...(teams ? { teams } : {}),
    });
    const mutateAsync = jest.fn();

    beforeEach(() => {
      mockHasAgent = true;
      mockAsk.mockClear();
      mutateAsync.mockReset().mockResolvedValue({});
      (useUpdateAutomation as jest.Mock).mockReturnValue({
        mutate: jest.fn(),
        mutateAsync,
        isLoading: false,
      });
      mockTeams = [
        { slug: 'payments', name: 'Payments', status: 'confirmed' },
        { slug: 'search', name: 'Search', status: 'suggested' },
      ];
      mockUseFetchAutomations.mockReturnValue({
        data: {
          automations: [
            teamAutomation('a1', 'Alert triage', ['payments']),
            teamAutomation('a2', 'Weekly schedule'),
            teamAutomation('a3', 'Latency watch'),
          ],
        },
        isInitialLoading: false,
      });
    });

    it('shows the team of each automation in a column, and nothing when there is none', () => {
      renderPage();

      expect(screen.getAllByTestId('nightshiftTeamCell')).toHaveLength(1);
      expect(screen.getByTestId('nightshiftTeamLink-payments')).toHaveTextContent('Payments');
    });

    it('filters by team from the URL, with a No team choice', async () => {
      const { history } = renderPage('/automations?team=payments');

      expect(screen.getByText('Alert triage')).toBeInTheDocument();
      expect(screen.queryByText('Weekly schedule')).not.toBeInTheDocument();

      history.push('/automations?team=none');
      await waitFor(() => expect(screen.getByText('Weekly schedule')).toBeInTheDocument());
      expect(screen.getByText('Latency watch')).toBeInTheDocument();
      expect(screen.queryByText('Alert triage')).not.toBeInTheDocument();
    });

    it('writes the picked team to the URL', async () => {
      const { history } = renderPage();

      fireEvent.click(screen.getByTestId('automationTeamFilter'));
      fireEvent.click(await screen.findByTestId('automationTeamFilterOption-payments'));

      await waitFor(() => expect(history.location.search).toBe('?team=payments'));
    });

    it('offers to add existing automations or ask for help when the filtered team has none', () => {
      renderPage('/automations?team=search');

      expect(screen.getByTestId('automationsTeamEmptyState')).toBeInTheDocument();
      expect(screen.getByText('Search has no automations yet')).toBeInTheDocument();
      expect(screen.getByTestId('automationsTeamEmptyAddExisting')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('automationsTeamEmptyHelp'));
      fireEvent.click(screen.getByTestId('nightshiftAgentAction-talk'));
      expect(mockAsk).toHaveBeenCalledWith('Help the Search team set up automations.');
    });

    it('filters by service to the team that owns it, and drafts a scoped prompt when empty', () => {
      renderPage('/automations?service=checkout');
      expect(screen.getByText('Alert triage')).toBeInTheDocument();
      expect(screen.queryByText('Latency watch')).not.toBeInTheDocument();
      cleanup();

      renderPage('/automations?service=search-api');
      expect(screen.getByTestId('automationsServiceEmptyState')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('automationsServiceEmptyHelp'));
      fireEvent.click(screen.getByTestId('nightshiftAgentAction-talk'));
      expect(mockAsk).toHaveBeenCalledWith(
        'Help set up automations for the service: search-api (owned by Search).'
      );
    });

    it('assigns the picked un-teamed automations to the team', async () => {
      renderPage('/automations?team=search');

      fireEvent.click(screen.getByTestId('automationsTeamEmptyAddExisting'));
      // Only automations without a team are listed.
      expect(await screen.findByText('Weekly schedule')).toBeInTheDocument();
      expect(screen.queryByText('Alert triage')).not.toBeInTheDocument();
      fireEvent.click(screen.getByText('Weekly schedule'));
      fireEvent.click(screen.getByTestId('automationsTeamEmptySave'));

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
      expect(mutateAsync).toHaveBeenCalledWith({
        id: 'a2',
        body: { name: 'Weekly schedule', teams: ['search'] },
      });
    });

    it('keeps the agent action without an agent, with Talk disabled', () => {
      mockHasAgent = false;
      renderPage('/automations?team=search');

      expect(screen.getByTestId('automationsTeamEmptyAddExisting')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('automationsTeamEmptyHelp'));
      expect(screen.getByTestId('nightshiftAgentAction-talk')).toBeDisabled();
    });

    it('keeps the generic empty state when other filters are applied too', () => {
      renderPage('/automations?team=search');
      fireEvent.change(screen.getByTestId('automationsSearch'), { target: { value: 'zzz' } });

      expect(screen.queryByTestId('automationsTeamEmptyState')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Clear search and filters' })).toBeInTheDocument();
    });

    it('has no team prompt without a team filter', () => {
      mockUseFetchAutomations.mockReturnValue({
        data: { automations: [] },
        isInitialLoading: false,
      });
      renderPage();

      expect(screen.queryByTestId('automationsTeamEmptyState')).not.toBeInTheDocument();
      expect(screen.getByTestId('automationsEmptyState')).toBeInTheDocument();
    });
  });

  it('shows an error state and lets the user retry after loading fails', () => {
    const refetch = jest.fn();
    mockUseFetchAutomations.mockReturnValue({
      error: new Error('request failed'),
      isInitialLoading: false,
      refetch,
    });

    renderPage();

    expect(screen.getByText('Failed to load automations')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetch).toHaveBeenCalled();
  });

  describe('with automations', () => {
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    const buildAutomation = (overrides: Partial<Automation>): Automation => ({
      id: 'automation',
      name: 'Automation',
      automationType: 'custom',
      isEnabled: true,
      trigger: { rows: [{ kind: 'alert' }] },
      execution: {},
      completions: [],
      runtime: { dailyDispatchLimit: 20 },
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
      author: 'elastic',
      ...overrides,
    });
    const automations = [
      buildAutomation({
        id: 'triage',
        name: 'Triage incoming alerts',
        tags: ['triage', 'alerts'],
        runtime: { dailyDispatchLimit: 20 },
        author: 'Emily Clarke',
      }),
      buildAutomation({
        id: 'report',
        name: 'Daily report',
        isEnabled: false,
        trigger: { rows: [{ kind: 'schedule', schedulePreset: 'daily', time: '09:00' }] },
        runtime: { dailyDispatchLimit: 5 },
        author: 'Daniel Hughes',
      }),
    ];
    const totals: Record<string, { range: number; today: number }> = {
      triage: { range: 28, today: 27 },
      report: { range: 2, today: 1 },
    };
    const createMutate = jest.fn();
    const deleteMutate = jest.fn();
    const toggleMutate = jest.fn();

    const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

    beforeEach(() => {
      (useRunAutomation as jest.Mock).mockReturnValue({ mutate: jest.fn(), isLoading: false });

      createMutate.mockClear();
      deleteMutate.mockClear();
      toggleMutate.mockClear();
      mockUseFetchAutomations.mockReturnValue({ data: { automations }, isInitialLoading: false });
      mockUseAutomationsRunsInRange.mockImplementation((ids: string[]) =>
        ids.map((id) => ({ data: { usedToday: totals[id].today } }))
      );
      mockUseAutomationsRunCounts.mockReturnValue({
        triage: { succeeded: 25, running: 0, failed: 0, skipped: 3 },
      });
      mockUseAutomationRunsInRange.mockImplementation(() => ({
        runs: [{ status: 'completed', startedAt: new Date().toISOString() }],
        isLoading: false,
      }));
      mockUseCreateAutomation.mockReturnValue({ mutate: createMutate, isLoading: false });
      mockUseDeleteAutomation.mockReturnValue({ mutate: deleteMutate, isLoading: false });
      mockUseToggleAutomation.mockReturnValue({ mutate: toggleMutate, isLoading: false });
    });

    it('shows tags, run counts, usage, and the daily limit warning', () => {
      renderPage();

      const triageRow = rowOf('Triage incoming alerts');
      expect(within(triageRow).getByTestId('automationTags')).toHaveTextContent('2');
      expect(within(triageRow).getByTestId('automationRuns-succeeded-triage')).toHaveTextContent(
        '25'
      );
      expect(within(triageRow).getByTestId('automationRuns-failed-triage')).toHaveTextContent('–');
      expect(within(triageRow).getByTestId('automationRuns-skipped-triage')).toHaveTextContent('3');
      expect(within(triageRow).getByTestId('automationUsage')).toHaveTextContent('27 / 20');
      expect(within(triageRow).getByTestId('automationLimitReached')).toBeInTheDocument();
      expect(within(triageRow).getByText('Emily Clarke')).toBeInTheDocument();
      expect(within(rowOf('Daily report')).getByText('You')).toBeInTheDocument();

      const reportRow = rowOf('Daily report');
      expect(within(reportRow).queryByTestId('automationTags')).not.toBeInTheDocument();
      expect(within(reportRow).getByTestId('automationUsage')).toHaveTextContent('1 / 5');
      expect(within(reportRow).queryByTestId('automationLimitReached')).not.toBeInTheDocument();
    });

    it('shows trigger labels, Slack destinations, and the latest run outside the default count range', () => {
      const lastRunAt = '2026-10-01T12:00:00.000Z';
      mockConnectedChannels = {
        ...mockConnectedChannels,
        bindings: [
          {
            channel: 'C12345',
            displayName: 'payments-oncall',
            visibility: 'public',
            status: 'bound_to_self',
          },
        ],
      };
      mockUseFetchAutomations.mockReturnValue({
        data: {
          automations: [
            buildAutomation({
              ...automations[0],
              completions: [
                { action: 'post_to_slack', targetMode: 'channel', destination: 'C12345' },
              ],
            }),
            automations[1],
            buildAutomation({
              id: 'slack',
              name: 'Investigate Slack messages',
              trigger: { rows: [{ kind: 'slack', event: 'message' }] },
              completions: [{ action: 'post_to_slack', targetMode: 'thread' }],
            }),
          ],
        },
        isInitialLoading: false,
      });
      mockUseAutomationsLastRuns.mockReturnValue({
        data: { triage: lastRunAt },
      });
      mockUseAutomationsRunsInRange.mockReturnValue([]);
      mockUseAutomationsRunCounts.mockReturnValue({});

      renderPage();

      const alertRow = rowOf('Triage incoming alerts');
      expect(within(alertRow).getByText('Alert')).toBeVisible();
      expect(within(alertRow).getByText('#payments-oncall')).toBeVisible();
      expect(alertRow.querySelector('time')).toHaveAttribute('datetime', lastRunAt);

      const scheduleRow = within(rowOf('Daily report'));
      expect(scheduleRow.getByText('Scheduled')).toBeVisible();
      const emptyDestination = scheduleRow.getByRole('cell', { name: 'No destination' });
      expect(within(emptyDestination).getByText('—')).toBeVisible();
      expect(scheduleRow.getByText('No runs recorded')).toBeVisible();

      const slackRow = within(rowOf('Investigate Slack messages'));
      expect(slackRow.getByText('Slack')).toBeVisible();
      expect(slackRow.getByText('Original Slack thread')).toBeVisible();
      expect(slackRow.getByText('No runs recorded')).toBeVisible();
    });

    it('shows a loading state while keeping the automation row visible', () => {
      mockUseAutomationsLastRuns.mockReturnValue({ isInitialLoading: true });

      renderPage();

      expect(
        within(rowOf('Triage incoming alerts')).getByLabelText('Loading last run')
      ).toBeVisible();
    });

    it('shows the last run error and lets users retry while keeping the automation visible', () => {
      const retryLastRuns = jest.fn();
      mockUseAutomationsLastRuns.mockReturnValue({
        data: { triage: '2026-10-01T12:00:00.000Z' },
        isError: true,
        refetch: retryLastRuns,
      });

      renderPage();

      const row = rowOf('Triage incoming alerts');
      expect(within(row).getByText('Unavailable')).toBeVisible();
      expect(row.querySelector('time')).not.toBeInTheDocument();
      expect(screen.getByText('Could not load last run times')).toBeVisible();
      expect(screen.getByText('This only affects the Last run column.')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(retryLastRuns).toHaveBeenCalledTimes(1);
    });

    it('toggles an automation', () => {
      renderPage();

      fireEvent.click(screen.getByTestId('automationToggle-report'));

      expect(toggleMutate).toHaveBeenCalledWith({
        id: 'report',
        name: 'Daily report',
        isEnabled: true,
      });
    });

    it('clones an automation from the row actions', async () => {
      renderPage();

      fireEvent.click(screen.getByTestId('automationActions-triage'));
      fireEvent.click(await screen.findByTestId('cloneAutomation'));

      expect(createMutate).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Triage incoming alerts (copy)' })
      );
      expect(screen.queryByTestId('automationDetailFlyout')).not.toBeInTheDocument();
    });

    it('deletes an automation after confirmation', async () => {
      renderPage();

      fireEvent.click(screen.getByTestId('automationActions-report'));
      fireEvent.click(await screen.findByTestId('deleteAutomation'));
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      expect(deleteMutate).toHaveBeenCalledWith(
        { id: 'report', name: 'Daily report' },
        expect.anything()
      );
    });

    it('returns to the list when the automation id in the URL does not exist', () => {
      const { history } = renderPage('/automations/missing');

      expect(screen.queryByTestId('automationDetailFlyout')).not.toBeInTheDocument();
      expect(history.location.pathname).toBe('/automations');
    });

    it('opens a detail flyout and returns to the list with router navigation', () => {
      renderPage();

      fireEvent.click(screen.getByRole('button', { name: 'Triage incoming alerts' }));

      expect(screen.getByTestId('automationDetailFlyout')).toBeInTheDocument();
      expect(document.querySelector('.euiTableRow-isSelected')).toHaveTextContent(
        'Triage incoming alerts'
      );
      fireEvent.click(screen.getByTestId('automationCloseButton'));
      expect(screen.queryByTestId('automationDetailFlyout')).not.toBeInTheDocument();
    });

    it('opens run history filtered by the clicked run count', () => {
      renderPage();

      fireEvent.click(screen.getByTestId('automationRuns-skipped-triage'));

      for (const pill of screen.getAllByTestId('automationRunFilter-skipped')) {
        expect(pill).toHaveAttribute('aria-pressed', 'true');
      }
    });

    it('steps through automations in the table sort order', () => {
      renderPage();

      fireEvent.click(screen.getByRole('button', { name: 'Triage incoming alerts' }));
      expect(screen.getByTestId('automationPreviousButton')).toBeEnabled();
      expect(screen.getByTestId('automationNextButton')).toBeDisabled();

      fireEvent.click(screen.getAllByTestId('tableHeaderSortButton')[0]);
      expect(screen.getByTestId('automationPreviousButton')).toBeDisabled();
      expect(screen.getByTestId('automationNextButton')).toBeEnabled();
    });

    it('moves to the next automation with the arrow key while focus is in the flyout', () => {
      renderPage();

      fireEvent.click(screen.getByRole('button', { name: 'Daily report' }));
      fireEvent.keyDown(screen.getByTestId('automationCloseButton'), { key: 'ArrowDown' });

      expect(screen.getByRole('heading', { name: 'Triage incoming alerts' })).toBeInTheDocument();
    });

    it('filters by status with counts and clears the selection', async () => {
      renderPage();

      fireEvent.click(screen.getByTestId('automationStatusFilter'));
      const activeOption = await screen.findByRole('option', { name: /Enabled/ });
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'Enabled1',
        'Paused1',
        'Rate limited1',
      ]);
      expect(activeOption).toHaveTextContent('1');
      expect(
        screen.queryByTestId('nightshiftAutomationFilterClearSelection')
      ).not.toBeInTheDocument();

      fireEvent.click(activeOption);
      expect(screen.queryByRole('link', { name: 'Daily report' })).not.toBeInTheDocument();
      expect(screen.getByText('Showing 1 of 2 automations')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('nightshiftAutomationFilterClearSelection'));
      expect(
        screen.getAllByTestId('nightshiftAutomationName').map(({ textContent }) => textContent)
      ).toContain('Daily report');
    });

    it('filters rate limited automations from the banner', () => {
      renderPage();

      expect(screen.getByTestId('automationsRateLimitBanner')).toHaveTextContent(
        '1 automation reached daily run limit'
      );
      fireEvent.click(screen.getByTestId('automationsShowRateLimited'));
      expect(screen.queryByTestId('automationsShowRateLimited')).not.toBeInTheDocument();

      expect(screen.queryByRole('link', { name: 'Daily report' })).not.toBeInTheDocument();
      expect(screen.getByText('Triage incoming alerts')).toBeInTheDocument();
    });

    it('clears the search when filtering rate limited automations from the banner', () => {
      renderPage();

      fireEvent.change(screen.getByTestId('automationsSearch'), { target: { value: 'Daily' } });
      fireEvent.click(screen.getByTestId('automationsShowRateLimited'));

      expect(screen.getByText('Triage incoming alerts')).toBeInTheDocument();
    });

    it('shows only the global callout when automations are also rate limited', () => {
      mockUseInvestigationQuotas.mockReturnValue({
        data: {
          enabled: true,
          limits: { automatic_investigation: 3 },
          counts: { automatic_investigation: 3 },
        },
      });
      renderPage();

      expect(screen.getByTestId('automationsGlobalLimitBanner')).toBeInTheDocument();
      expect(screen.queryByTestId('automationsRateLimitBanner')).not.toBeInTheDocument();
    });

    it('hides the global callout and keeps the page working when the limit cannot be loaded', () => {
      mockUseInvestigationQuotas.mockReturnValue({
        data: undefined,
        error: new Error('Forbidden'),
        refetch: jest.fn(),
      });
      renderPage();

      expect(screen.queryByTestId('automationsGlobalLimitBanner')).not.toBeInTheDocument();
      expect(screen.getByTestId('automationsRateLimitBanner')).toBeInTheDocument();
      expect(screen.getByText('Triage incoming alerts')).toBeInTheDocument();
    });

    it('shows the paused callout only when the global investigation limit is reached', () => {
      const quotas = (used: number) => ({
        data: {
          enabled: true,
          limits: { automatic_investigation: 3 },
          counts: { automatic_investigation: used },
        },
      });
      mockUseInvestigationQuotas.mockReturnValue(quotas(2));
      const { unmount } = renderPage();
      expect(screen.queryByTestId('automationsGlobalLimitBanner')).not.toBeInTheDocument();
      unmount();

      mockUseInvestigationQuotas.mockReturnValue(quotas(3));
      renderPage();
      expect(screen.getByTestId('automationsGlobalLimitBanner')).toBeInTheDocument();
    });

    it('links the paused callout to the investigation settings only when the user can manage limits', () => {
      const quotas = (canManage: boolean) => ({
        data: {
          enabled: true,
          limits: { automatic_investigation: 3 },
          counts: { automatic_investigation: 3 },
          canManage,
        },
      });
      mockUseInvestigationQuotas.mockReturnValue(quotas(false));
      const { unmount } = renderPage();
      expect(screen.queryByTestId('automationsGlobalLimitSettingsLink')).not.toBeInTheDocument();
      unmount();

      mockUseInvestigationQuotas.mockReturnValue(quotas(true));
      renderPage();
      expect(screen.getByTestId('automationsGlobalLimitSettingsLink')).toHaveAttribute(
        'href',
        '/app/nightshift/settings/investigations'
      );
    });

    it('filters by the configured triggers', async () => {
      renderPage();

      fireEvent.click(screen.getByTestId('automationTriggerFilter'));
      expect(await screen.findByRole('option', { name: /Alert/ })).toBeInTheDocument();
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'Alert1',
        'Scheduled1',
      ]);
      fireEvent.click(screen.getByRole('option', { name: /Scheduled/ }));

      expect(screen.queryByText('Triage incoming alerts')).not.toBeInTheDocument();
      expect(screen.getByTestId('nightshiftAutomationName')).toHaveTextContent('Daily report');
    });

    it('hides management actions for read-only users', () => {
      mockUseKibana.mockReturnValue({
        services: {
          application: { capabilities: { nightshift: {} } },
          uiSettings: {
            get: jest.fn((key: string) => uiSettingsValues[key]),
          },
        },
      });
      renderPage();

      expect(screen.queryByRole('button', { name: 'Create automation' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('automationActions-triage')).not.toBeInTheDocument();
      expect(screen.getByTestId('automationToggle-triage')).toBeDisabled();
    });
  });
});
