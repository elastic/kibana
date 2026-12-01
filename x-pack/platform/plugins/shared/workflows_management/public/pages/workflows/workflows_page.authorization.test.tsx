/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { I18nProvider } from '@kbn/i18n-react';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { WorkflowsManagementUiActions } from '@kbn/workflows/common/privileges';
import { useShowManagedWorkflowsSetting, useWorkflows } from '@kbn/workflows-ui';
import { WorkflowsPage } from '.';
import { PLUGIN_ID } from '../../../common';
import { APP_PATHS } from '../../app_paths';
import { useWorkflowFiltersOptions } from '../../entities/workflows/model/use_workflow_stats';
import { TestWrapper } from '../../shared/test_utils/test_wrapper';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

const mockUseKibana = useKibana as jest.MockedFunction<typeof useKibana>;

// Force the app menu to render at the xl breakpoint so the primary action button
// (create) renders inline instead of collapsing into the overflow popover.
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useIsWithinBreakpoints: (breakpoints: string[]) => breakpoints.includes('xl'),
}));

jest.mock('@kbn/workflows-ui', () => {
  const actual = jest.requireActual('@kbn/workflows-ui');
  return {
    ...actual,
    useShowManagedWorkflowsSetting: jest.fn(),
    useWorkflows: jest.fn(),
  };
});

jest.mock('../../hooks/use_workflow_breadcrumbs/use_workflow_breadcrumbs', () => ({
  useWorkflowsBreadcrumbs: jest.fn(),
}));

jest.mock('../../entities/workflows/model/use_workflow_stats', () => ({
  useWorkflowFiltersOptions: jest.fn(),
}));

jest.mock('../../features/workflow_list', () => ({
  WorkflowList: () => <div data-test-subj="mockWorkflowListForAuthzTest" />,
}));

jest.mock('../../widgets/workflow_search_field/ui/workflow_search_field', () => ({
  WorkflowSearchField: ({ onSearch }: { onSearch: (query: string) => void }) => (
    <button type="button" data-test-subj="workflowSearchField" onClick={() => onSearch('security')}>
      {'Search workflows'}
    </button>
  ),
}));

jest.mock('../../features/workflow_executions_stats/ui', () => ({
  WorkflowExecutionStatsBar: () => <div data-test-subj="mockWorkflowExecutionStatsBar" />,
}));

const mockUseWorkflows = useWorkflows as jest.MockedFunction<typeof useWorkflows>;
const mockUseShowManagedWorkflowsSetting = useShowManagedWorkflowsSetting as jest.MockedFunction<
  typeof useShowManagedWorkflowsSetting
>;
const mockUseWorkflowFiltersOptions = useWorkflowFiltersOptions as jest.MockedFunction<
  typeof useWorkflowFiltersOptions
>;
let mockNavigateToApp: jest.Mock;
let isExecutionStatsBarEnabled = false;

const emptyWorkflowsResult = {
  data: { results: [], total: 0 },
  isLoading: false,
  error: undefined,
  refetch: jest.fn(),
};

const filtersData = {
  enabled: [{ label: 'false', key: 'false' }],
  createdBy: [{ label: 'alice', key: 'alice' }],
  tags: [{ label: 'prod', key: 'prod' }],
};

const renderPage = (routerHistory?: React.ComponentProps<typeof TestWrapper>['routerHistory']) =>
  render(
    <TestWrapper routerHistory={routerHistory}>
      <I18nProvider>
        <EuiProvider colorMode="light">
          <WorkflowsPage />
        </EuiProvider>
      </I18nProvider>
    </TestWrapper>
  );

function mockCapabilities(
  createWorkflow: boolean,
  updateWorkflow: boolean,
  {
    readWorkflow = true,
    readManagedWorkflow = true,
    manageConnectors = true,
    manageSecrets = false,
  }: {
    readWorkflow?: boolean;
    readManagedWorkflow?: boolean;
    manageConnectors?: boolean;
    manageSecrets?: boolean;
  } = {}
): void {
  mockNavigateToApp = jest.fn();
  mockUseKibana.mockReturnValue({
    services: {
      application: {
        capabilities: {
          workflowsManagement: {
            createWorkflow,
            readWorkflow,
            readManagedWorkflow,
            updateWorkflow,
            [WorkflowsManagementUiActions.manageSecrets]: manageSecrets,
          },
          management: {
            insightsAndAlerting: {
              triggersActionsConnectors: manageConnectors,
            },
          },
        },
        getUrlForApp: jest.fn((appId: string, options?: { deepLinkId?: string; path?: string }) => {
          const deepLinkPath = options?.deepLinkId
            ? `/insightsAndAlerting/${options.deepLinkId}`
            : '';
          return `/app/${appId}${deepLinkPath}${options?.path ?? ''}`;
        }),
        navigateToApp: mockNavigateToApp,
      },
      featureFlags: {
        useBooleanValue: () => isExecutionStatsBarEnabled,
      },
    },
  } as ReturnType<typeof useKibana>);
}

describe('WorkflowsPage authorization', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isExecutionStatsBarEnabled = false;
    mockUseWorkflows.mockReturnValue(emptyWorkflowsResult as any);
    mockUseShowManagedWorkflowsSetting.mockReturnValue(false);
    mockUseWorkflowFiltersOptions.mockReturnValue({
      data: filtersData,
    } as unknown as ReturnType<typeof useWorkflowFiltersOptions>);
  });

  it.each([
    {
      label: 'editor (create + update)',
      createWorkflow: true,
      updateWorkflow: true,
      expectCreate: true,
      expectImport: true,
    },
    {
      label: 'create only (import hidden — needs update too)',
      createWorkflow: true,
      updateWorkflow: false,
      expectCreate: true,
      expectImport: false,
    },
    {
      label: 'update only',
      createWorkflow: false,
      updateWorkflow: true,
      expectCreate: false,
      expectImport: false,
    },
    {
      label: 'read-only',
      createWorkflow: false,
      updateWorkflow: false,
      expectCreate: false,
      expectImport: false,
    },
  ])(
    'header: $label — Create=$expectCreate, Import=$expectImport',
    async ({ createWorkflow, updateWorkflow, expectCreate, expectImport }) => {
      mockCapabilities(createWorkflow, updateWorkflow);
      mockUseWorkflows.mockReturnValue({
        ...emptyWorkflowsResult,
        data: { results: [{}], total: 1 },
      } as any);

      renderPage();

      // The app menu renders through a React.lazy boundary, so wait for it to resolve.
      await screen.findByTestId('appHeader');

      if (expectCreate) {
        expect(await screen.findByTestId('createWorkflowButton')).toBeInTheDocument();
      } else {
        expect(screen.queryByTestId('createWorkflowButton')).not.toBeInTheDocument();
      }

      if (expectImport) {
        // Import is an overflow menu item; open the overflow popover to reveal it.
        await openAppMenuOverflow();
        expect(await screen.findByTestId('importWorkflowsButton')).toBeInTheDocument();
      } else {
        expect(screen.queryByTestId('importWorkflowsButton')).not.toBeInTheDocument();
      }
    }
  );

  it('hides the header create button in the empty state, which has its own create entry points', async () => {
    mockCapabilities(true, true);

    renderPage();

    await screen.findByTestId('appHeader');
    expect(screen.queryByTestId('createWorkflowButton')).not.toBeInTheDocument();
  });

  it('hides the header create button while workflows are loading', async () => {
    mockCapabilities(true, true);
    mockUseWorkflows.mockReturnValue({
      ...emptyWorkflowsResult,
      data: undefined,
      isLoading: true,
    } as any);

    renderPage();

    await screen.findByTestId('appHeader');
    expect(screen.queryByTestId('createWorkflowButton')).not.toBeInTheDocument();
  });

  it('shows the header create button when filters match no workflows', async () => {
    mockCapabilities(true, true);

    renderPage(['/?query=security']);

    expect(await screen.findByTestId('createWorkflowButton')).toBeInTheDocument();
  });

  it('resets page to 1 when the query changes', () => {
    mockCapabilities(true, true);
    mockUseWorkflows.mockReturnValue({
      ...emptyWorkflowsResult,
      data: { results: [{}], total: 1 },
    } as any);

    renderPage(['/?page=3']);

    fireEvent.click(screen.getByTestId('workflowSearchField'));

    expect(mockNavigateToApp).toHaveBeenCalledWith(PLUGIN_ID, {
      path: '?query=security',
      replace: true,
    });
  });

  it('links to connector management from the overflow menu', async () => {
    mockCapabilities(true, true);

    renderPage();

    await openAppMenuOverflow();
    expect(await screen.findByTestId('workflowAddConnectorsLink')).toHaveAttribute(
      'href',
      '/app/management/insightsAndAlerting/triggersActionsConnectors/connectors'
    );
    expect(screen.queryByText('Add integrations')).not.toBeInTheDocument();
  });

  it('hides connector management when the capability is missing', async () => {
    mockCapabilities(true, true, { manageConnectors: false });

    renderPage();

    await openAppMenuOverflow();
    expect(screen.queryByTestId('workflowAddConnectorsLink')).not.toBeInTheDocument();
  });

  it('opens the secrets page from the overflow menu for a user who can manage secrets', async () => {
    mockCapabilities(true, true, { manageSecrets: true });

    renderPage();

    await openAppMenuOverflow();
    fireEvent.click(await screen.findByTestId('workflowsSecretsButton'));

    expect(mockNavigateToApp).toHaveBeenCalledWith(PLUGIN_ID, { path: APP_PATHS.secrets });
  });

  it('hides the secrets entry from a user who cannot manage secrets', async () => {
    mockCapabilities(true, true, { manageSecrets: false });

    renderPage();

    await openAppMenuOverflow();
    expect(await screen.findByTestId('importWorkflowsButton')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowsSecretsButton')).not.toBeInTheDocument();
  });

  it('hides the managed filter when the setting is disabled', () => {
    mockCapabilities(true, true);
    mockUseWorkflows.mockReturnValue({
      ...emptyWorkflowsResult,
      data: { results: [{}], total: 1 },
    } as any);

    renderPage();

    expect(screen.queryByTestId('managed-filter-popover-button')).not.toBeInTheDocument();
  });

  it('shows the workflow type filter when the managed workflow setting is enabled', () => {
    mockCapabilities(true, true);
    mockUseShowManagedWorkflowsSetting.mockReturnValue(true);
    mockUseWorkflows.mockReturnValue({
      ...emptyWorkflowsResult,
      data: { results: [{}], total: 1 },
    } as any);

    renderPage();

    expect(screen.getByTestId('managed-filter-popover-button')).toBeInTheDocument();
    expect(mockUseWorkflows).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ managed: expect.anything() })
    );
  });

  it.each([
    {
      label: 'base workflow read is missing',
      readWorkflow: false,
      readManagedWorkflow: true,
    },
    {
      label: 'managed workflow read is missing',
      readWorkflow: true,
      readManagedWorkflow: false,
    },
  ])('hides the workflow type filter when $label', ({ readWorkflow, readManagedWorkflow }) => {
    mockCapabilities(true, true, { readWorkflow, readManagedWorkflow });
    mockUseShowManagedWorkflowsSetting.mockReturnValue(true);
    mockUseWorkflows.mockReturnValue({
      ...emptyWorkflowsResult,
      data: { results: [{}], total: 1 },
    } as any);

    renderPage();

    expect(screen.queryByTestId('managed-filter-popover-button')).not.toBeInTheDocument();
    expect(mockUseWorkflowFiltersOptions).toHaveBeenLastCalledWith(
      ['enabled', 'createdBy', 'tags'],
      undefined
    );
  });

  it('shows the workflow type filter when managed workflows are visible and the custom workflow list is empty', () => {
    mockCapabilities(true, true);
    mockUseShowManagedWorkflowsSetting.mockReturnValue(true);

    renderPage();

    expect(screen.getByTestId('managed-filter-popover-button')).toBeInTheDocument();
  });

  it('updates the URL to request all workflows when custom and managed workflow types are selected', () => {
    mockCapabilities(true, true);
    mockUseShowManagedWorkflowsSetting.mockReturnValue(true);
    mockUseWorkflows.mockReturnValue({
      ...emptyWorkflowsResult,
      data: { results: [{}], total: 1 },
    } as any);

    renderPage();

    fireEvent.click(screen.getByTestId('managed-filter-popover-button'));
    fireEvent.click(screen.getByText('Managed'));

    expect(mockNavigateToApp).toHaveBeenCalledWith(PLUGIN_ID, {
      path: '?managed=all',
      replace: true,
    });
  });

  it('loads workflow filter options for all visible workflow types when managed workflows are visible', async () => {
    mockCapabilities(true, true);
    mockUseShowManagedWorkflowsSetting.mockReturnValue(true);
    mockUseWorkflows.mockReturnValue({
      ...emptyWorkflowsResult,
      data: { results: [{}], total: 1 },
    } as any);

    renderPage();

    expect(mockUseWorkflowFiltersOptions).toHaveBeenLastCalledWith(
      ['enabled', 'createdBy', 'tags'],
      'all'
    );

    fireEvent.click(screen.getByTestId('managed-filter-popover-button'));
    fireEvent.click(screen.getByText('Managed'));

    await waitFor(() => {
      expect(mockUseWorkflowFiltersOptions).toHaveBeenLastCalledWith(
        ['enabled', 'createdBy', 'tags'],
        'all'
      );
    });
  });

  it('hides the execution stats bar when the feature flag is disabled', () => {
    mockCapabilities(true, true);
    mockUseWorkflows.mockReturnValue({
      ...emptyWorkflowsResult,
      data: { results: [{}], total: 1 },
    } as any);

    renderPage();

    expect(screen.queryByTestId('mockWorkflowExecutionStatsBar')).not.toBeInTheDocument();
  });

  it('shows the execution stats bar when the feature flag is enabled', () => {
    isExecutionStatsBarEnabled = true;
    mockCapabilities(true, true);
    mockUseWorkflows.mockReturnValue({
      ...emptyWorkflowsResult,
      data: { results: [{}], total: 1 },
    } as any);

    renderPage();

    expect(screen.getByTestId('mockWorkflowExecutionStatsBar')).toBeInTheDocument();
  });
});
