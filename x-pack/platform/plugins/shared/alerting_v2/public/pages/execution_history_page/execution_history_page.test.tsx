/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ListPolicyExecutionHistoryResponse } from '@kbn/alerting-v2-schemas';
import { ListPageTestProviders } from '../../test_utils/test_providers';
import type { PolicyExecutionHistoryItem } from '../../services/execution_history_api';
import type { useFetchRuleExecutions } from '../../hooks/use_fetch_rule_executions';
import { ExecutionHistoryPage } from './execution_history_page';

const RULE_EXECUTION_HISTORY_DOC_LINK = 'https://docs.test/review-rule-execution-history';
const ACTION_POLICY_EXECUTION_HISTORY_DOC_LINK =
  'https://docs.test/review-action-policy-execution-history';

const mockUseFetchExecutionHistory = jest.fn();
const mockUseFetchRuleExecutions = jest.fn();
const mockRefetch = jest.fn();
const mockRuleRefetch = jest.fn();
const mockAppHeader = jest.fn();

jest.mock('@kbn/app-header', () => {
  const ReactActual = jest.requireActual('react');
  const actual = jest.requireActual('@kbn/app-header');
  return {
    ...actual,
    AppHeader: (props: Record<string, unknown>) => {
      mockAppHeader(props);
      return ReactActual.createElement(actual.AppHeader, props);
    },
  };
});

jest.mock('../../application/breadcrumb_context', () => ({
  useSetBreadcrumbs: () => jest.fn(),
}));

const mockCanReadRules = true;
let mockCanAccessClassicRules = true;

jest.mock('@kbn/core-di-browser', () => ({
  useService: (token: unknown) => {
    if (token === 'chrome') return { docTitle: { change: jest.fn() } };
    if (token === 'application') {
      return {
        getUrlForApp: (app: string, opts: { path: string }) => `/app/${app}${opts.path}`,
        capabilities: {
          management: { insightsAndAlerting: { triggersActionsRules: mockCanAccessClassicRules } },
        },
      };
    }
    if (token === 'settings') {
      return { client: { get: () => 'YYYY-MM-DD HH:mm' } };
    }
    if (token === 'http') {
      return { basePath: { prepend: (path: string) => path } };
    }
    if (token === 'docLinks') {
      return {
        links: {
          alerting: {
            reviewRuleExecutionHistory: 'https://docs.test/review-rule-execution-history',
            reviewActionPolicyExecutionHistory:
              'https://docs.test/review-action-policy-execution-history',
          },
        },
      };
    }
    if (typeof token === 'function') {
      return {
        canRead: () => mockCanReadRules,
        canWrite: () => mockCanReadRules,
        can: () => mockCanReadRules,
      };
    }
    return {};
  },
  CoreStart: (key: string) => key,
}));

jest.mock('../../hooks/use_fetch_execution_history', () => ({
  useFetchExecutionHistory: (...args: unknown[]) => mockUseFetchExecutionHistory(...args),
}));

jest.mock('../../hooks/use_fetch_rule_executions', () => ({
  useFetchRuleExecutions: (...args: unknown[]) => mockUseFetchRuleExecutions(...args),
}));

jest.mock('@kbn/alerting-v2-episodes-ui/hooks/use_alerting_rules_cache', () => ({
  useAlertingRulesCache: () => ({ rulesCache: {}, loading: false, error: undefined }),
}));

jest.mock('@kbn/unified-data-table', () => {
  const ReactActual = jest.requireActual('react');
  return {
    DataLoadingState: { loading: 'loading', loaded: 'loaded' },
    ROWS_HEIGHT_OPTIONS: { auto: -1, single: 1, default: 3 },
    UnifiedDataTable: jest.fn(({ rows, columns, externalCustomRenderers }: Record<string, any>) =>
      ReactActual.createElement(
        'div',
        { 'data-test-subj': 'unifiedDataTable' },
        rows.map((row: any) =>
          ReactActual.createElement(
            'div',
            { key: row.id, role: 'row' },
            columns.map((columnId: string) => {
              const Renderer = externalCustomRenderers?.[columnId];
              return ReactActual.createElement(
                'div',
                { key: columnId, role: 'cell' },
                Renderer
                  ? ReactActual.createElement(Renderer, { row, columnId })
                  : String(row.flattened?.[columnId] ?? '')
              );
            })
          )
        )
      )
    ),
  };
});

jest.mock('@kbn/cell-actions', () => ({
  CellActionsProvider: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('./data_view', () => ({
  ...jest.requireActual('./data_view'),
  useRuleExecutionsDataView: () => ({ dataView: {}, error: undefined }),
  usePolicyExecutionsDataView: () => ({ dataView: {}, error: undefined }),
}));

jest.mock('./hooks/use_unified_data_table_services', () => ({
  useUnifiedDataTableServices: () => ({}),
}));

// The diagnose button depends on Agent Builder services; it is covered in its own hook tests.
jest.mock('../../hooks/use_rule_diagnose_button', () => ({
  useRuleDiagnoseButton: () => () => null,
}));

const mockUseCountNewActionPolicyExecutions = jest.fn();
jest.mock('../../hooks/use_count_new_action_policy_executions', () => ({
  useCountNewActionPolicyExecutions: (...args: unknown[]) =>
    mockUseCountNewActionPolicyExecutions(...args),
}));

const mockUseFetchRules = jest.fn();
jest.mock('../../hooks/use_fetch_rules', () => ({
  useFetchRules: (...args: unknown[]) => mockUseFetchRules(...args),
}));

jest.mock(
  '../../components/action_policy/details_flyout/action_policy_details_flyout_container',
  () => ({
    ActionPolicyDetailsFlyoutContainer: ({
      policyId,
      onClose,
    }: {
      policyId: string;
      onClose: () => void;
    }) => (
      <div data-test-subj={`mockFlyout-${policyId}`}>
        <button data-test-subj="mockFlyoutClose" onClick={onClose} type="button">
          close
        </button>
      </div>
    ),
  })
);

jest.mock('../../hooks/use_compose_discover_flyout', () => ({
  useComposeDiscoverFlyout: () => ({
    flyout: null,
    confirmationModal: null,
    openCreateFlyout: jest.fn(),
    openEditFlyout: jest.fn(),
    openCloneFlyout: jest.fn(),
  }),
}));

jest.mock('../../components/rule/flyouts/rule_summary/rule_summary_flyout_container', () => ({
  RuleSummaryFlyoutContainer: ({
    ruleId,
    onClose,
  }: {
    ruleId: string;
    onClose: () => void;
    onEdit: () => void;
    onClone: () => void;
  }) => (
    <div data-test-subj={`mockRuleFlyout-${ruleId}`}>
      <button data-test-subj="mockRuleFlyoutClose" onClick={onClose} type="button">
        close
      </button>
    </div>
  ),
}));

const buildItem = (
  overrides: Partial<PolicyExecutionHistoryItem> = {}
): PolicyExecutionHistoryItem => ({
  dispatched_at: '2026-05-05T10:00:00.000Z',
  policy: { id: 'policy-1', name: 'My Policy' },
  rules: [{ id: 'rule-1', name: 'My Rule' }],
  rule_count: 1,
  outcome: 'success',
  alert_count: 3,
  alerts: [],
  action_group_count: 2,
  workflows: [{ id: 'wf-1', name: 'My Workflow' }],
  ...overrides,
});

const buildResponse = (
  overrides: Partial<ListPolicyExecutionHistoryResponse> = {}
): ListPolicyExecutionHistoryResponse => ({
  items: [],
  page: 1,
  per_page: 50,
  total: 0,
  ...overrides,
});

/** The subset of `useFetchExecutionHistory`'s result that the page reads. */
interface MockFetchResult {
  data: ListPolicyExecutionHistoryResponse;
  isFetching: boolean;
  isError: boolean;
}

const mockFetchResult = (overrides: Partial<MockFetchResult> = {}) => {
  mockUseFetchExecutionHistory.mockReturnValue({
    data: buildResponse(),
    isFetching: false,
    isError: false,
    refetch: mockRefetch,
    ...overrides,
  });
};

const mockNewEventsCount = (total: number) => {
  mockUseCountNewActionPolicyExecutions.mockReturnValue({
    data: buildResponse({ per_page: 1, total }),
  });
};

const renderPage = () =>
  render(
    <ListPageTestProviders>
      <ExecutionHistoryPage />
    </ListPageTestProviders>
  );

const mockRuleExecutionFetchResult = (
  overrides: Partial<ReturnType<typeof useFetchRuleExecutions>> = {}
) => {
  mockUseFetchRuleExecutions.mockReturnValue({
    data: { items: [], total: 0, page: 1, per_page: 10 },
    isFetching: false,
    isError: false,
    refetch: mockRuleRefetch,
    ...overrides,
  });
};

const mockRulesFetchResult = (
  overrides: Partial<{
    data: {
      items: { id: string; metadata: { name: string } }[];
      total: number;
      page: number;
      per_page: number;
    };
    isFetching: boolean;
    isError: boolean;
  }> = {}
) => {
  mockUseFetchRules.mockReturnValue({
    data: { items: [], total: 0, page: 1, per_page: 10 },
    isFetching: false,
    isError: false,
    ...overrides,
  });
};

const switchToPoliciesTab = async () => {
  await userEvent.click(screen.getByRole('tab', { name: /action policies/i }));
};

describe('ExecutionHistoryPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCanAccessClassicRules = true;
    mockNewEventsCount(0);
    mockRuleExecutionFetchResult();
  });

  it('renders the page title and tabs', () => {
    mockFetchResult();
    renderPage();

    expect(
      screen.getByRole('heading', { level: 1, name: /execution history/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /rules/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /action policies/i })).toBeInTheDocument();
  });

  it('does not opt out of AppHeader sticky behavior', () => {
    mockFetchResult();
    renderPage();

    expect(mockAppHeader).toHaveBeenLastCalledWith(expect.not.objectContaining({ sticky: false }));
  });

  it('switches the Documentation link when changing tabs', async () => {
    mockFetchResult();
    mockRulesFetchResult();
    renderPage();

    expect(mockAppHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({ docLink: RULE_EXECUTION_HISTORY_DOC_LINK })
    );

    await switchToPoliciesTab();

    expect(mockAppHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({ docLink: ACTION_POLICY_EXECUTION_HISTORY_DOC_LINK })
    );
  });

  describe('Rules tab (default)', () => {
    it('renders the rules execution history table by default', () => {
      // The grid (and its wrapper) only renders when there are rows — an empty result shows the
      // empty state instead (covered separately below).
      mockRuleExecutionFetchResult({
        data: {
          items: [
            {
              id: 'exec-1',
              rule: { id: 'rule-1' },
              started_at: '2026-05-05T10:00:00.000Z',
              ended_at: '2026-05-05T10:00:01.000Z',
              timings: { duration_ms: 1000, scheduled_delay_ms: 0 },
              outcome: 'success',
            },
          ],
          total: 1,
          page: 1,
          per_page: 10,
        },
      });
      renderPage();

      expect(screen.getByTestId('ruleExecutionHistoryTable')).toBeInTheDocument();
    });

    it('links the Rules tab description to the Classic rule logs', () => {
      renderPage();

      expect(screen.getByTestId('executionHistoryClassicRuleLogsLink')).toHaveAttribute(
        'href',
        '/app/management/insightsAndAlerting/triggersActions/logs'
      );
    });

    it('omits the Classic rule logs link when the user cannot access Classic rules', () => {
      mockCanAccessClassicRules = false;
      renderPage();

      expect(screen.queryByTestId('executionHistoryClassicRuleLogsLink')).not.toBeInTheDocument();
      expect(screen.getByText('Review past runs for Universal rules.')).toBeInTheDocument();
    });

    it('shows the rules empty state when there are no items', () => {
      mockRuleExecutionFetchResult();
      renderPage();

      expect(screen.getByTestId('ruleExecutionHistoryEmptyPrompt')).toBeInTheDocument();
    });

    it('renders the outcome filter for the rules tab', () => {
      mockRuleExecutionFetchResult();

      renderPage();

      expect(screen.getByTestId('ruleExecutionHistoryOutcomeFilter')).toBeInTheDocument();
    });

    it('calls useFetchRuleExecutions with default params', () => {
      renderPage();

      expect(mockUseFetchRuleExecutions).toHaveBeenCalledWith({
        page: 1,
        perPage: 10,
        outcomes: undefined,
        sortField: 'startedAt',
        sortOrder: 'desc',
      });
    });
  });

  describe('Action policies tab', () => {
    beforeEach(() => {
      mockRulesFetchResult();
    });

    it('shows the 24h time window in the page description', async () => {
      mockFetchResult();

      renderPage();
      await switchToPoliciesTab();

      expect(
        screen.getByText(/Showing dispatcher decisions from the last 24 hours/i)
      ).toBeInTheDocument();
    });

    it('shows the empty state when there are no items', async () => {
      mockFetchResult();
      renderPage();
      await switchToPoliciesTab();

      expect(
        screen.getByText(/No action policy execution activity in the last 24 hours/i)
      ).toBeInTheDocument();
    });

    it('formats the timestamp using the user dateFormat setting', async () => {
      mockFetchResult({
        data: buildResponse({
          items: [buildItem({ dispatched_at: '2026-05-05T10:00:00.000Z' })],
          page: 1,
          per_page: 50,
          total: 1,
        }),
      });
      renderPage();
      await switchToPoliciesTab();

      expect(screen.queryByText('2026-05-05T10:00:00.000Z')).not.toBeInTheDocument();
      expect(screen.getByText(/2026-05-05/)).toBeInTheDocument();
    });

    it('renders rows with policy, rule, and workflow names', async () => {
      mockFetchResult({
        data: {
          items: [buildItem()],
          page: 1,
          per_page: 50,
          total: 1,
        },
      });
      renderPage();
      await switchToPoliciesTab();

      expect(screen.getByText('My Policy')).toBeInTheDocument();
      expect(screen.getByText('My Rule')).toBeInTheDocument();
      expect(screen.getByText('My Workflow')).toBeInTheDocument();
      expect(screen.getAllByText('Dispatched').length).toBeGreaterThan(0);
    });

    it('falls back to ids when names are missing', async () => {
      mockFetchResult({
        data: buildResponse({
          items: [
            buildItem({
              policy: { id: 'policy-orphan' },
              rules: [{ id: 'rule-orphan' }],
              workflows: [{ id: 'wf-orphan' }],
            }),
          ],
          page: 1,
          per_page: 50,
          total: 1,
        }),
      });
      renderPage();
      await switchToPoliciesTab();

      expect(screen.getByText('policy-orphan')).toBeInTheDocument();
      expect(screen.getByText('rule-orphan')).toBeInTheDocument();
      expect(screen.getByText('wf-orphan')).toBeInTheDocument();
    });

    it('renders the error callout with a Retry button when isError is true', async () => {
      mockFetchResult({ isError: true });
      renderPage();
      await switchToPoliciesTab();

      expect(screen.getByText(/Failed to load execution history/i)).toBeInTheDocument();
      const retry = screen.getByRole('button', { name: /retry/i });
      await userEvent.click(retry);
      expect(mockRefetch).toHaveBeenCalledTimes(1);
    });

    it('hides the table when in error state', async () => {
      mockFetchResult({ isError: true });
      renderPage();
      await switchToPoliciesTab();

      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('opens the flyout when the policy link is clicked and closes it on dismiss', async () => {
      mockFetchResult({
        data: {
          items: [buildItem()],
          page: 1,
          per_page: 50,
          total: 1,
        },
      });
      renderPage();
      await switchToPoliciesTab();

      expect(screen.queryByTestId('mockFlyout-policy-1')).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'My Policy' }));
      expect(screen.getByTestId('mockFlyout-policy-1')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('mockFlyoutClose'));
      expect(screen.queryByTestId('mockFlyout-policy-1')).not.toBeInTheDocument();
    });

    it('opens the rule flyout when the rule link is clicked and closes it on dismiss', async () => {
      mockFetchResult({
        data: {
          items: [buildItem()],
          page: 1,
          per_page: 50,
          total: 1,
        },
      });
      renderPage();
      await switchToPoliciesTab();

      expect(screen.queryByTestId('mockRuleFlyout-rule-1')).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'My Rule' }));
      expect(screen.getByTestId('mockRuleFlyout-rule-1')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('mockRuleFlyoutClose'));
      expect(screen.queryByTestId('mockRuleFlyout-rule-1')).not.toBeInTheDocument();
    });

    it('renders workflow pills as links to the workflows app', async () => {
      mockFetchResult({
        data: {
          items: [buildItem()],
          page: 1,
          per_page: 50,
          total: 1,
        },
      });
      renderPage();
      await switchToPoliciesTab();

      const workflowLink = screen.getByRole('link', { name: 'My Workflow' });
      expect(workflowLink).toHaveAttribute('href', '/app/workflows/wf-1');
      expect(workflowLink).toHaveAttribute('target', '_blank');
    });

    it('queries with default page=1, perPage=10, outcome=all and no search', async () => {
      mockFetchResult();
      renderPage();
      await switchToPoliciesTab();

      expect(mockUseFetchExecutionHistory).toHaveBeenCalledWith({
        page: 1,
        perPage: 10,
        search: undefined,
        ruleIds: undefined,
        outcomes: undefined,
      });
    });

    it('renders the search bar and outcome filter above the table', async () => {
      mockFetchResult();
      renderPage();
      await switchToPoliciesTab();

      expect(screen.getByTestId('executionHistorySearchBar')).toBeInTheDocument();
      expect(screen.getByTestId('executionHistoryOutcomeFilter')).toBeInTheDocument();
    });

    it('changing the outcome filter resets to page 1 and refetches with the new outcome', async () => {
      mockFetchResult();
      renderPage();
      await switchToPoliciesTab();

      await userEvent.selectOptions(screen.getByTestId('executionHistoryOutcomeFilter'), 'success');

      await waitFor(() => {
        expect(mockUseFetchExecutionHistory).toHaveBeenLastCalledWith({
          page: 1,
          perPage: 10,
          search: undefined,
          ruleIds: undefined,
          outcomes: ['success'],
        });
      });
    });

    it('typing in the search bar debounces and forwards the trimmed search term', async () => {
      mockFetchResult();
      renderPage();
      await switchToPoliciesTab();

      await userEvent.type(screen.getByTestId('executionHistorySearchBar'), '  cpu  ');

      await waitFor(
        () => {
          expect(mockUseFetchExecutionHistory).toHaveBeenLastCalledWith({
            page: 1,
            perPage: 10,
            search: 'cpu',
            ruleIds: undefined,
            outcomes: undefined,
          });
        },
        { timeout: 2000 }
      );
    });

    it('shows the filtered empty state when search or outcome is active and there are no rows', async () => {
      mockFetchResult();
      renderPage();
      await switchToPoliciesTab();

      await userEvent.selectOptions(
        screen.getByTestId('executionHistoryOutcomeFilter'),
        'throttled'
      );

      expect(screen.getByTestId('executionHistoryFilteredEmptyPrompt')).toBeInTheDocument();
      expect(
        screen.queryByText(/No action policy execution activity in the last 24 hours/i)
      ).not.toBeInTheDocument();
    });

    it('shows the new-events banner when count > 0', async () => {
      mockFetchResult();
      mockNewEventsCount(3);
      renderPage();
      await switchToPoliciesTab();

      expect(screen.getByTestId('executionHistoryNewEventsBanner')).toBeInTheDocument();
      expect(screen.getByText(/3 new events since the last refresh/i)).toBeInTheDocument();
    });

    it('hides the new-events banner when count is 0', async () => {
      mockFetchResult();
      mockNewEventsCount(0);
      renderPage();
      await switchToPoliciesTab();

      expect(screen.queryByTestId('executionHistoryNewEventsBanner')).not.toBeInTheDocument();
    });

    it('hides the banner when in error state even if count > 0', async () => {
      mockFetchResult({ isError: true });
      mockNewEventsCount(5);
      renderPage();
      await switchToPoliciesTab();

      expect(screen.queryByTestId('executionHistoryNewEventsBanner')).not.toBeInTheDocument();
    });

    it('clicking "Load new events" resets to page 1 and refetches', async () => {
      mockFetchResult();
      mockNewEventsCount(2);
      renderPage();
      await switchToPoliciesTab();

      await userEvent.click(screen.getByTestId('executionHistoryLoadNewEventsButton'));

      expect(mockRefetch).toHaveBeenCalledTimes(1);
    });

    it('keeps the banner visible with a loading button while the fetch is in flight', async () => {
      mockFetchResult({ isFetching: true });
      mockNewEventsCount(2);
      renderPage();
      await switchToPoliciesTab();

      await userEvent.click(screen.getByTestId('executionHistoryLoadNewEventsButton'));

      expect(screen.getByTestId('executionHistoryNewEventsBanner')).toBeInTheDocument();
      expect(screen.getByTestId('executionHistoryLoadNewEventsButton')).toBeDisabled();
    });
  });
});
