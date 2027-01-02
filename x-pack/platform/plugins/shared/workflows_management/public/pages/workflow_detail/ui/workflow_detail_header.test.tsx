/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { of } from 'rxjs';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { ChangeHistoryModalContext } from '@kbn/change-history-ui';
import { useWorkflowsCapabilities, type WorkflowsManagementCapabilities } from '@kbn/workflows-ui';
import { createMockWorkflowApi, createMockWorkflowsCapabilities } from '@kbn/workflows-ui/mocks';
import { WorkflowDetailHeader, type WorkflowDetailHeaderProps } from './workflow_detail_header';
import { PLUGIN_ID } from '../../../../common';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import { selectHasChanges } from '../../../entities/workflows/store/workflow_detail/selectors';
import {
  _clearComputedData,
  seedCreateYaml,
  setActiveTab,
  setHasYamlSchemaValidationErrors,
  setPendingAccess,
  setWorkflow,
  setYamlString,
} from '../../../entities/workflows/store/workflow_detail/slice';
import { saveYamlThunk } from '../../../entities/workflows/store/workflow_detail/thunks/save_yaml_thunk';
import { useWorkflowsExperimentalUiSetting } from '../../../hooks/use_workflows_experimental_ui_setting';
import { TestWrapper } from '../../../shared/test_utils/test_wrapper';
import { triggerSchemas } from '../../../trigger_schemas';

const mockUseKibana = jest.fn();
const mockUseParams = jest.fn();
const mockUseWorkflowUrlState = jest.fn();
const mockUseSaveYaml = jest.fn();
const mockUseUpdateWorkflow = jest.fn();
const mockUseMemoCss = jest.fn();
const mockWorkflowApi = createMockWorkflowApi();
let mockNavigateToApp: jest.Mock;

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => mockUseKibana(),
}));
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => mockUseParams(),
}));

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  useCurrentEuiBreakpoint: () => 'xl',
  // Keep app menu breakpoint checks on xl so its items render inline in tests.
  useIsWithinBreakpoints: (breakpoints: string[]) => breakpoints.includes('xl'),
}));
jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsApi: () => mockWorkflowApi,
  useWorkflowsCapabilities: jest.fn(),
}));

const mockUseWorkflowsCapabilities = useWorkflowsCapabilities as jest.MockedFunction<
  typeof useWorkflowsCapabilities
>;
const defaultWorkflowsCapabilities = createMockWorkflowsCapabilities();

jest.mock('../../../hooks/use_workflow_url_state', () => ({
  useWorkflowUrlState: () => mockUseWorkflowUrlState(),
}));
jest.mock('../../../entities/workflows/model/use_save_yaml', () => ({
  useSaveYaml: () => mockUseSaveYaml(),
}));
jest.mock('../../../entities/workflows/model/use_update_workflow', () => ({
  useUpdateWorkflow: () => mockUseUpdateWorkflow(),
}));
jest.mock('@kbn/css-utils/public/use_memo_css', () => ({
  useMemoCss: (styles: any) => mockUseMemoCss(styles),
}));
jest.mock('../../../hooks/use_workflows_experimental_ui_setting', () => ({
  useWorkflowsExperimentalUiSetting: jest.fn().mockReturnValue(false),
}));
jest.mock('../../../entities/workflows/model/use_workflow_stats', () => ({
  useWorkflowFiltersOptions: () => ({ data: { tags: [] } }),
  useWorkflowStats: () => ({ data: undefined }),
}));

describe('WorkflowDetailHeader', () => {
  const defaultProps: WorkflowDetailHeaderProps = {
    isLoading: false,
    highlightDiff: false,
    setHighlightDiff: jest.fn(),
  };

  const mockWorkflow = {
    id: 'test-123',
    name: 'Test Workflow',
    enabled: true,
    yaml: 'version: "1"\nname: Test Workflow\ntriggers:\n  - type: manual\nsteps:\n  - type: log\n    with:\n      message: hello',
    lastUpdatedAt: '2024-01-01T00:00:00Z',
    createdAt: '2024-01-01T00:00:00Z',
    createdBy: 'test-user',
    lastUpdatedBy: 'test-user',
    definition: null,
    valid: true,
  };

  const renderWithProviders = (
    component: React.ReactElement,
    {
      isValid = true,
      hasChanges = false,
      hasYamlSchemaValidationErrors = false,
      serverValid = true,
      isSaving = false,
      isManaged = false,
      enabled = true,
      routerHistory,
    }: {
      isValid?: boolean;
      hasChanges?: boolean;
      hasYamlSchemaValidationErrors?: boolean;
      serverValid?: boolean;
      isSaving?: boolean;
      isManaged?: boolean;
      enabled?: boolean;
      routerHistory?: React.ComponentProps<typeof TestWrapper>['routerHistory'];
    } = {}
  ) => {
    const store = createMockStore();

    // Set up the workflow in the store (with server-side valid flag)
    store.dispatch(
      setWorkflow({ ...mockWorkflow, managed: isManaged, valid: serverValid, enabled })
    );
    store.dispatch(setYamlString(hasChanges ? 'modified yaml' : mockWorkflow.yaml));

    if (!isValid) {
      // Clear the computed data that the middleware auto-generated from the yaml,
      // so that selectIsYamlSyntaxValid returns false
      store.dispatch(_clearComputedData());
    }

    // Simulate strict validation errors from Monaco
    if (hasYamlSchemaValidationErrors) {
      store.dispatch(setHasYamlSchemaValidationErrors(true));
    }
    if (isSaving) {
      store.dispatch(saveYamlThunk.pending('', undefined));
    }

    const wrapper = ({ children }: { children: React.ReactNode }) => {
      return (
        <TestWrapper store={store} routerHistory={routerHistory}>
          {children}
        </TestWrapper>
      );
    };

    return { ...render(component, { wrapper }), store };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(false);
    localStorage.clear();
    mockNavigateToApp = jest.fn();
    mockUseKibana.mockReturnValue({
      services: {
        application: {
          capabilities: {
            management: {
              insightsAndAlerting: {
                triggersActionsConnectors: true,
              },
            },
          },
          navigateToApp: mockNavigateToApp,
          getUrlForApp: jest.fn(
            (appId: string, options?: { deepLinkId?: string; path?: string }) => {
              const deepLinkPath = options?.deepLinkId
                ? `/insightsAndAlerting/${options.deepLinkId}`
                : '';
              return `/app/${appId}${deepLinkPath}${options?.path ?? ''}`;
            }
          ),
          applications$: of(
            new Map([['context_engine', { id: 'context_engine', title: 'Context Engine' }]])
          ),
        },
        settings: {
          client: {
            get: jest.fn((key: string) => {
              if (key === 'dateFormat') return 'MMM D, YYYY @ HH:mm:ss.SSS';
              if (key === 'dateFormat:tz') return 'Browser';
              return '';
            }),
          },
        },
      },
    });
    mockUseParams.mockReturnValue({ id: 'test-123' });
    mockUseWorkflowsCapabilities.mockReturnValue(createMockWorkflowsCapabilities());
    mockUseWorkflowUrlState.mockReturnValue({
      activeTab: 'workflow',
      setActiveTab: jest.fn(),
    });
    mockUseSaveYaml.mockReturnValue([
      jest.fn(),
      { isLoading: false, error: null, result: undefined },
    ]);
    mockUseUpdateWorkflow.mockReturnValue(jest.fn());
    mockUseMemoCss.mockReturnValue(jest.fn());
  });

  // The app menu is rendered through a React.lazy boundary. Warm it up once so the
  // synchronous tests below render the menu items without triggering an unwrapped
  // Suspense resolution (which React reports as an act(...) warning).
  beforeAll(async () => {
    mockUseKibana.mockReturnValue({
      services: {
        application: {
          capabilities: {},
          navigateToApp: jest.fn(),
          getUrlForApp: jest.fn(),
          applications$: of(new Map()),
        },
        settings: { client: { get: () => '' } },
      },
    });
    mockUseParams.mockReturnValue({ id: 'test-123' });
    mockUseWorkflowsCapabilities.mockReturnValue(createMockWorkflowsCapabilities());
    mockUseWorkflowUrlState.mockReturnValue({ activeTab: 'workflow', setActiveTab: jest.fn() });
    mockUseSaveYaml.mockReturnValue([
      jest.fn(),
      { isLoading: false, error: null, result: undefined },
    ]);
    mockUseUpdateWorkflow.mockReturnValue(jest.fn());
    mockUseMemoCss.mockReturnValue(jest.fn());
    const { findByTestId, unmount } = renderWithProviders(
      <WorkflowDetailHeader {...defaultProps} />
    );
    await findByTestId('saveWorkflowHeaderButton');
    unmount();
  });

  describe('Trigger quotas', () => {
    const quota = { key: 'manual', max: 5, window: '1d' };
    const usage = { ...quota, used: 3, resetsAt: '2026-12-18T00:00:00.000Z' };
    const savedWorkflow = {
      ...mockWorkflow,
      definition: {
        version: '1' as const,
        name: mockWorkflow.name,
        enabled: true,
        triggers: [{ type: 'manual' as const, quota }],
        steps: [],
      },
    };
    const { getTriggerQuotaUsage } = mockWorkflowApi;

    afterEach(() => {
      jest.useRealTimers();
    });

    it.each([
      { managed: false, canReadWorkflowExecution: false },
      { managed: true, canReadWorkflowExecution: true },
    ])(
      'does not load or show quotas without execution access (managed: $managed)',
      ({ managed, canReadWorkflowExecution }) => {
        mockUseWorkflowsCapabilities.mockReturnValue({
          ...defaultWorkflowsCapabilities,
          canReadWorkflowExecution,
          canReadManagedWorkflowExecution: false,
        });
        const { store } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
        act(() => {
          store.dispatch(setWorkflow({ ...savedWorkflow, managed }));
        });
        expect(getTriggerQuotaUsage).not.toHaveBeenCalled();
        expect(screen.queryByTestId('workflowTriggerQuotaUsage')).not.toBeInTheDocument();
        expect(screen.queryByText('Quota usage unavailable')).not.toBeInTheDocument();
      }
    );

    it('refreshes usage when the quota window resets', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-17T23:58:00.000Z') });
      mockUseWorkflowsCapabilities.mockReturnValue(defaultWorkflowsCapabilities);
      getTriggerQuotaUsage
        .mockResolvedValueOnce({ 'test-123': [{ ...usage, used: 5 }] })
        .mockResolvedValueOnce({
          'test-123': [{ ...usage, used: 0, resetsAt: '2026-12-19T00:00:00.000Z' }],
        });
      const { store } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
      act(() => {
        store.dispatch(setWorkflow(savedWorkflow));
      });
      expect(await screen.findByText('Quota: 5 / 5 (manual)')).toBeInTheDocument();
      const calls = getTriggerQuotaUsage.mock.calls.length;

      act(() => {
        jest.advanceTimersByTime(121_000);
      });
      expect(await screen.findByText('Quota: 0 / 5 (manual)')).toBeInTheDocument();
      act(() => {
        jest.advanceTimersByTime(60 * 60_000);
      });
      expect(getTriggerQuotaUsage).toHaveBeenCalledTimes(calls + 1);
    });

    it('loads usage for the saved trigger quotas and refreshes it on focus instead of polling', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-17T12:00:00.000Z') });
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...defaultWorkflowsCapabilities,
        canReadManagedWorkflowExecution: false,
      });
      getTriggerQuotaUsage
        .mockResolvedValueOnce({ 'test-123': [usage] })
        .mockResolvedValueOnce({ 'test-123': [{ ...usage, used: 5 }] });
      const { store } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
      act(() => {
        store.dispatch(
          setYamlString(
            mockWorkflow.yaml.replace(
              'type: manual',
              'type: manual\n    quota: {max: 5, window: 1d}'
            )
          )
        );
      });
      expect(getTriggerQuotaUsage).not.toHaveBeenCalled();
      expect(screen.queryByTestId('workflowTriggerQuotaUsage')).not.toBeInTheDocument();

      act(() => {
        store.dispatch(setWorkflow(savedWorkflow));
      });
      expect(await screen.findByText('Quota: 3 / 5 (manual)')).toBeInTheDocument();
      expect(getTriggerQuotaUsage).toHaveBeenCalledWith({
        ids: ['test-123'],
        signal: expect.any(AbortSignal),
      });
      fireEvent.mouseOver(screen.getByTestId('workflowTriggerQuotaUsage'));
      expect(
        await screen.findByText(/manual: 3 \/ 5 runs per 1d\. Resets at .*UTC/)
      ).toBeInTheDocument();

      act(() => {
        jest.advanceTimersByTime(60_000);
      });
      expect(getTriggerQuotaUsage).toHaveBeenCalledTimes(1);
      fireEvent.focus(window);
      expect(await screen.findByText('Quota: 5 / 5 (manual)')).toBeInTheDocument();

      act(() => {
        store.dispatch(setWorkflow(mockWorkflow));
      });
      expect(screen.queryByTestId('workflowTriggerQuotaUsage')).not.toBeInTheDocument();
      fireEvent.focus(window);
      expect(getTriggerQuotaUsage).toHaveBeenCalledTimes(2);
    });

    it('shows seconds when a window resets in the middle of a minute', async () => {
      getTriggerQuotaUsage.mockResolvedValueOnce({
        'test-123': [{ ...usage, window: '90s', resetsAt: '2026-12-18T00:01:30.000Z' }],
      });
      const { store } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
      act(() => {
        store.dispatch(setWorkflow(savedWorkflow));
      });
      fireEvent.mouseOver(await screen.findByTestId('workflowTriggerQuotaUsage'));
      expect(await screen.findByText(/Resets at .*01:30.*UTC/)).toBeInTheDocument();
    });

    it('shows when usage is unavailable instead of reporting zero', async () => {
      getTriggerQuotaUsage.mockRejectedValueOnce(new Error('Usage request failed'));
      const { store } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
      act(() => {
        store.dispatch(setWorkflow(savedWorkflow));
      });
      expect(await screen.findByText('Quota usage unavailable')).toBeInTheDocument();
    });
  });

  describe('Share form', () => {
    const renderWithForm = (permissions: { execute: boolean }, withHistory = false) => {
      jest.spyOn(triggerSchemas, 'getTriggerSchemaOptions').mockReturnValue({
        includeFormTrigger: true,
      });
      const { services } = mockUseKibana();
      mockUseKibana.mockReturnValue({
        services: { ...services, http: { get: jest.fn().mockReturnValue(new Promise(() => {})) } },
      });
      const store = createMockStore();
      store.dispatch(
        setWorkflow({
          ...mockWorkflow,
          permissions: { read: true, execute: permissions.execute, edit: false, manage: false },
          definition: { triggers: [{ type: 'form', id: 'default', title: 'Form' }] },
        } as unknown as Parameters<typeof setWorkflow>[0])
      );
      const header = <WorkflowDetailHeader {...defaultProps} />;
      return render(
        withHistory ? (
          <ChangeHistoryModalContext.Provider
            value={{ isOpen: false, openModal: jest.fn(), closeModal: jest.fn() }}
          >
            {header}
          </ChangeHistoryModalContext.Provider>
        ) : (
          header
        ),
        { wrapper: ({ children }) => <TestWrapper store={store}>{children}</TestWrapper> }
      );
    };

    afterEach(() => jest.restoreAllMocks());

    it('keeps Executions and Share form inline, with History in the overflow, as before the visual editor', async () => {
      const result = renderWithForm({ execute: true }, true);

      // The header fits two items: a workflow with a form shows Share form next to Executions.
      expect(result.getByTestId('workflowDetailExecutionsButton')).toBeInTheDocument();
      expect(result.getByTestId('workflowDetailShareFormButton')).toBeInTheDocument();
      expect(result.queryByTestId('workflowDetailHistoryButton')).not.toBeInTheDocument();

      await openAppMenuOverflow();
      expect(result.getByTestId('workflowDetailHistoryButton')).toBeInTheDocument();
    });

    it('shows Share form when the user can run this workflow', async () => {
      const result = renderWithForm({ execute: true });
      await openAppMenuOverflow();
      expect(result.queryAllByText('Share form').length).toBeGreaterThan(0);
    });

    it('hides Share form when the workflow ACL denies execute', async () => {
      const result = renderWithForm({ execute: false });
      await openAppMenuOverflow();
      expect(result.queryByText('Share form')).not.toBeInTheDocument();
    });
  });

  it('should render', () => {
    const { getAllByText } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
    expect(getAllByText('Test Workflow').length).toBeGreaterThan(0);
  });

  describe('workflow settings flyout', () => {
    it('opens from the header gear and is editable with the visual editor on', () => {
      (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(true);
      const { getByTestId } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);

      expect(screen.queryByTestId('workflowSettingsFlyout')).not.toBeInTheDocument();
      fireEvent.click(getByTestId('workflowSettingsButton'));
      expect(getByTestId('workflowSettingsFlyout')).toBeInTheDocument();
      expect(getByTestId('workflowSettingsNameInput')).toBeEnabled();
    });

    it('is still reachable, but read-only, with the visual editor off', () => {
      (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(false);
      const { getByTestId } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);

      fireEvent.click(getByTestId('workflowSettingsButton'));

      expect(getByTestId('workflowSettingsFlyout')).toBeInTheDocument();
      expect(getByTestId('workflowSettingsNameInput')).toBeDisabled();
      expect(screen.queryByTestId('workflowSettingsFlyoutDone')).not.toBeInTheDocument();
    });

    it('is read-only for a workflow the user cannot edit, even with the visual editor on', () => {
      (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(true);
      const { getByTestId } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
        isManaged: true,
      });

      fireEvent.click(getByTestId('workflowSettingsButton'));

      expect(getByTestId('workflowSettingsNameInput')).toBeDisabled();
    });
  });

  it('links to connector management from the overflow menu', async () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);

    await openAppMenuOverflow();

    expect(await result.findByTestId('workflowAddConnectorsLink')).toHaveAttribute(
      'href',
      '/app/management/insightsAndAlerting/triggersActionsConnectors/connectors'
    );
    expect(result.queryByText('Add integrations')).not.toBeInTheDocument();
  });

  it('navigates back to the workflows list with the stored list search params', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      routerHistory: [
        {
          pathname: '/test-123',
          state: { workflowsListSearch: '?tags=prod&enabled=true' },
        },
      ],
    });

    fireEvent.click(result.getByTestId('appHeaderBack'));

    expect(mockNavigateToApp).toHaveBeenCalledWith(PLUGIN_ID, {
      path: '?tags=prod&enabled=true',
    });
  });

  it('navigates back to the originating app when returnApp/returnPath query params are present', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      routerHistory: [
        {
          pathname: '/test-123',
          search: '?returnApp=context_engine&returnPath=%2Fai_index%2F1',
        },
      ],
    });

    expect(result.getByTestId('appHeaderBack')).toHaveAttribute(
      'aria-label',
      'Back to Context Engine'
    );

    fireEvent.click(result.getByTestId('appHeaderBack'));

    expect(mockNavigateToApp).toHaveBeenCalledWith('context_engine', {
      path: '/ai_index/1',
    });
  });

  it('falls back to the workflows list when returnApp is not a known app', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      routerHistory: [
        {
          pathname: '/test-123',
          search: '?returnApp=unknown_app&returnPath=%2Fsomewhere',
        },
      ],
    });

    fireEvent.click(result.getByTestId('appHeaderBack'));

    expect(mockNavigateToApp).toHaveBeenCalledWith(PLUGIN_ID, undefined);
  });

  it('shows saved status when no changes', () => {
    const { getByTestId } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
    expect(getByTestId('saveWorkflowHeaderButton')).toBeDisabled();
  });

  it('says there is nothing to save for a saved workflow without changes', async () => {
    const { getByTestId, findByText } = renderWithProviders(
      <WorkflowDetailHeader {...defaultProps} />
    );

    fireEvent.mouseOver(getByTestId('saveWorkflowHeaderButton'));

    expect(await findByText('No changes to save')).toBeInTheDocument();
  });

  it('offers Access and Run as when creating, without changing the template', () => {
    mockUseParams.mockReturnValue({});
    mockUseKibana.mockReturnValue({
      services: { ...mockUseKibana().services, workflowsManagement: { runAsModesEnabled: true } },
    });
    const result = render(<WorkflowDetailHeader {...defaultProps} />, {
      wrapper: ({ children }) => <TestWrapper>{children}</TestWrapper>,
    });
    expect(result.getByRole('button', { name: 'Access and Run as' })).toBeEnabled();
  });

  it('explains why Access and Run as is disabled during execution inspection', async () => {
    mockUseKibana.mockReturnValue({
      services: { ...mockUseKibana().services, workflowsManagement: { runAsModesEnabled: true } },
    });
    mockUseWorkflowUrlState.mockReturnValue({
      activeTab: 'executions',
      isViewingExecution: true,
      setActiveTab: jest.fn(),
    });
    const { getByRole, findByText } = renderWithProviders(
      <WorkflowDetailHeader {...defaultProps} />
    );
    const button = getByRole('button', { name: 'Access and Run as' });
    expect(button).toBeDisabled();
    fireEvent.mouseOver(button);
    expect(
      await findByText('Return to the editor to change access and Run as.')
    ).toBeInTheDocument();
  });

  it('enables Save for access-only changes', () => {
    mockUseKibana.mockReturnValue({
      services: { ...mockUseKibana().services, workflowsManagement: { runAsModesEnabled: true } },
    });
    const { store, getByTestId } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
    expect(getByTestId('saveWorkflowHeaderButton')).toBeDisabled();
    act(() => {
      store.dispatch(
        setWorkflow({
          ...mockWorkflow,
          permissions: { edit: true, read: true, execute: true, manage: true },
        })
      );
      store.dispatch(
        setPendingAccess({ ownerMode: false, value: { access_mode: 'private', entries: [] } })
      );
    });
    expect(getByTestId('saveWorkflowHeaderButton')).toBeEnabled();
  });

  it('keeps the old access control action when modes are off', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
    expect(result.getByRole('button', { name: 'Access control' })).toBeDisabled();
    expect(result.queryByTestId('workflowRunAsBadge')).not.toBeInTheDocument();
  });

  it('shows unsaved changes when there are changes', () => {
    const { getByTestId } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      isValid: true,
      hasChanges: true,
    });
    expect(getByTestId('saveWorkflowHeaderButton')).not.toBeDisabled();
  });

  it.each([true, false])(
    'has no Run action in the header (it lives on the bottom bar), with the experimental flag %s',
    (enabled) => {
      (useWorkflowsExperimentalUiSetting as jest.Mock).mockReturnValue(enabled);
      renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);

      expect(screen.queryByTestId('runWorkflowHeaderButton')).not.toBeInTheDocument();
    }
  );

  it('disables enabled toggle for a disabled workflow when yaml has validation errors', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      isValid: true,
      hasYamlSchemaValidationErrors: true,
      enabled: false,
    });
    const toggle = result.getByRole('switch');
    expect(toggle).toBeDisabled();
  });

  it('disables enabled toggle for a disabled workflow when server reports workflow as invalid (e.g. initial page load)', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      isValid: true,
      serverValid: false,
      enabled: false,
    });
    const toggle = result.getByRole('switch');
    expect(toggle).toBeDisabled();
  });

  it.each([
    ['yaml has validation errors', { hasYamlSchemaValidationErrors: true }],
    ['server reports workflow as invalid', { serverValid: false }],
  ])(
    'keeps enabled toggle editable for an enabled workflow when %s, so it can be turned off',
    (_, options) => {
      const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
        isValid: true,
        enabled: true,
        ...options,
      });
      const toggle = result.getByRole('switch');
      expect(toggle).toBeChecked();
      expect(toggle).not.toBeDisabled();
    }
  );

  it('shows the managed badge for managed workflows', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      isManaged: true,
    });

    expect(result.getByTestId('workflowDetailManagedBadge')).toHaveTextContent('Managed');
  });

  it('toggles diff highlighting when the unsaved changes badge is clicked', () => {
    const setHighlightDiff = jest.fn();
    const result = renderWithProviders(
      <WorkflowDetailHeader {...defaultProps} setHighlightDiff={setHighlightDiff} />,
      { hasChanges: true }
    );

    fireEvent.click(result.getByTestId('workflowUnsavedChangesBadge'));

    expect(setHighlightDiff).toHaveBeenCalledTimes(1);
  });

  it('includes the visible badge text in the unsaved changes badge accessible name', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      hasChanges: true,
    });

    expect(result.getByTestId('workflowUnsavedChangesBadge')).toHaveAccessibleName(
      'Unsaved changes, show diff highlighting'
    );
  });

  it('does not make the unsaved changes badge a toggle for a new workflow', () => {
    mockUseParams.mockReturnValue({});
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      hasChanges: true,
    });

    const badge = result.getByTestId('workflowUnsavedChangesBadge');
    expect(badge).toHaveTextContent('Unsaved changes');
    expect(badge.tagName).not.toBe('BUTTON');
  });

  it('keeps the enabled toggle editable for managed workflows', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      isManaged: true,
    });

    expect(result.getByRole('switch')).not.toBeDisabled();
  });

  it('disables saving managed workflow YAML', () => {
    const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      hasChanges: true,
      isManaged: true,
    });

    expect(result.getByTestId('saveWorkflowHeaderButton')).toBeDisabled();
  });

  it('disables executions tab when user cannot read workflow executions', () => {
    mockUseWorkflowsCapabilities.mockReturnValue({
      ...defaultWorkflowsCapabilities,
      canReadWorkflowExecution: false,
    });
    const { getByRole } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
    const executionsTab = getByRole('button', { name: 'Executions' });
    expect(executionsTab).toBeDisabled();
  });

  it('disables executions tab for managed workflows when user cannot read managed workflow executions', () => {
    mockUseWorkflowsCapabilities.mockReturnValue({
      ...defaultWorkflowsCapabilities,
      canReadWorkflowExecution: true,
      canReadManagedWorkflowExecution: false,
    });
    const { getByRole } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
      isManaged: true,
    });
    const executionsTab = getByRole('button', { name: 'Executions' });
    expect(executionsTab).toBeDisabled();
  });

  it('keeps executions tab enabled for custom workflows when only managed workflow execution read is missing', () => {
    mockUseWorkflowsCapabilities.mockReturnValue({
      ...defaultWorkflowsCapabilities,
      canReadWorkflowExecution: true,
      canReadManagedWorkflowExecution: false,
    });
    const { getByRole } = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
    const executionsTab = getByRole('button', { name: 'Executions' });
    expect(executionsTab).not.toBeDisabled();
  });

  describe('Authorization matrix', () => {
    interface MatrixRow {
      roleLabel: string;
      capabilities: Partial<WorkflowsManagementCapabilities>;
      expectSaveDisabled: boolean;
      expectEnabledSwitchDisabled: boolean;
      expectExecutionsTabDisabled: boolean;
    }

    const matrix: MatrixRow[] = [
      {
        roleLabel: 'Read-only',
        capabilities: {
          canReadWorkflow: true,
          canReadWorkflowExecution: true,
          canCreateWorkflow: false,
          canUpdateWorkflow: false,
          canDeleteWorkflow: false,
          canExecuteWorkflow: false,
          canCancelWorkflowExecution: false,
        },
        expectSaveDisabled: true,
        expectEnabledSwitchDisabled: true,
        expectExecutionsTabDisabled: false,
      },
      {
        roleLabel: 'Operator (run, no CRUD)',
        capabilities: {
          canReadWorkflow: true,
          canReadWorkflowExecution: true,
          canCreateWorkflow: false,
          canUpdateWorkflow: false,
          canDeleteWorkflow: false,
          canExecuteWorkflow: true,
          canCancelWorkflowExecution: false,
        },
        expectSaveDisabled: true,
        expectEnabledSwitchDisabled: true,
        expectExecutionsTabDisabled: false,
      },
      {
        roleLabel: 'Editor (no delete)',
        capabilities: {
          canReadWorkflow: true,
          canReadWorkflowExecution: true,
          canCreateWorkflow: true,
          canUpdateWorkflow: true,
          canDeleteWorkflow: false,
          canExecuteWorkflow: true,
          canCancelWorkflowExecution: false,
        },
        expectSaveDisabled: true,
        expectEnabledSwitchDisabled: false,
        expectExecutionsTabDisabled: false,
      },
      {
        roleLabel: 'No execution read',
        capabilities: {
          canReadWorkflow: true,
          canReadWorkflowExecution: false,
          canCreateWorkflow: true,
          canUpdateWorkflow: true,
          canDeleteWorkflow: false,
          canExecuteWorkflow: true,
          canCancelWorkflowExecution: false,
        },
        expectSaveDisabled: true,
        expectEnabledSwitchDisabled: false,
        expectExecutionsTabDisabled: true,
      },
    ];

    it.each(matrix)(
      '$roleLabel: save=$expectSaveDisabled, enabled switch=$expectEnabledSwitchDisabled, executions tab=$expectExecutionsTabDisabled',
      async ({
        capabilities,
        expectSaveDisabled,
        expectEnabledSwitchDisabled,
        expectExecutionsTabDisabled,
      }) => {
        mockUseWorkflowsCapabilities.mockReturnValue({
          ...defaultWorkflowsCapabilities,
          ...capabilities,
        });

        const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />);
        const saveBtn = await result.findByTestId('saveWorkflowHeaderButton');

        if (expectSaveDisabled) {
          expect(saveBtn).toBeDisabled();
        } else {
          expect(saveBtn).not.toBeDisabled();
        }

        const enabledSwitch = result.getByRole('switch');
        if (expectEnabledSwitchDisabled) {
          expect(enabledSwitch).toBeDisabled();
        } else {
          expect(enabledSwitch).not.toBeDisabled();
        }

        const executionsTab = result.getByRole('button', { name: 'Executions' });
        if (expectExecutionsTabDisabled) {
          expect(executionsTab).toBeDisabled();
        } else {
          expect(executionsTab).not.toBeDisabled();
        }
      }
    );

    it('New workflow URL: save requires createWorkflow, not updateWorkflow', async () => {
      mockUseParams.mockReturnValue({});
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...defaultWorkflowsCapabilities,
        canReadWorkflow: true,
        canReadWorkflowExecution: true,
        canCreateWorkflow: true,
        canUpdateWorkflow: false,
        canDeleteWorkflow: false,
        canExecuteWorkflow: false,
        canCancelWorkflowExecution: false,
      });

      const result = renderWithProviders(<WorkflowDetailHeader {...defaultProps} />, {
        hasChanges: true,
      });
      expect(await result.findByTestId('saveWorkflowHeaderButton')).not.toBeDisabled();
    });
  });

  describe('a new workflow that was prefilled', () => {
    const remix = 'name: From library\nsteps:\n  - name: a\n    type: console\n';

    it('can be saved before any edit: it was never saved, whatever it was seeded with', async () => {
      mockUseParams.mockReturnValue({});
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...defaultWorkflowsCapabilities,
        canCreateWorkflow: true,
      });
      const { store, findByTestId } = renderWithProviders(
        <WorkflowDetailHeader {...defaultProps} />
      );

      act(() => {
        store.dispatch(seedCreateYaml(remix));
      });

      // Untouched, it still leaves without a prompt (the seed is the page's baseline)...
      expect(selectHasChanges(store.getState())).toBe(false);
      // ...but there is nothing saved to compare it with, so Save stays available.
      expect(await findByTestId('saveWorkflowHeaderButton')).not.toBeDisabled();
    });

    it('does not say there is nothing to save on the Save button it enabled', async () => {
      mockUseParams.mockReturnValue({});
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...defaultWorkflowsCapabilities,
        canCreateWorkflow: true,
      });
      const { store, findByTestId, queryByText } = renderWithProviders(
        <WorkflowDetailHeader {...defaultProps} />
      );
      act(() => {
        store.dispatch(seedCreateYaml(remix));
      });

      fireEvent.mouseOver(await findByTestId('saveWorkflowHeaderButton'));
      // The same hover shows "No changes to save" for a saved workflow without changes (above).
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 500));
      });

      expect(queryByText('No changes to save')).not.toBeInTheDocument();
    });
  });

  it('exposes the change history entry point on the workflow tab when a workflow id is present', async () => {
    const changeHistoryModal = {
      isOpen: false,
      openModal: jest.fn(),
      closeModal: jest.fn(),
    };
    const { getByTestId } = renderWithProviders(
      <ChangeHistoryModalContext.Provider value={changeHistoryModal}>
        <WorkflowDetailHeader {...defaultProps} />
      </ChangeHistoryModalContext.Provider>
    );

    // History lives in the overflow ("More") menu, so open it before locating the entry point.
    await openAppMenuOverflow();

    const historyItem = getByTestId('workflowDetailHistoryButton');
    expect(historyItem).toBeInTheDocument();

    fireEvent.click(historyItem);
    expect(changeHistoryModal.openModal).toHaveBeenCalledTimes(1);
  });

  it('does not expose the change history entry point while an execution is shown', () => {
    mockUseWorkflowUrlState.mockReturnValue({
      activeTab: 'executions',
      isViewingExecution: true,
      setActiveTab: jest.fn(),
    });

    const store = createMockStore();
    store.dispatch(setWorkflow(mockWorkflow));
    store.dispatch(setYamlString(mockWorkflow.yaml));
    store.dispatch(setActiveTab('executions'));

    const changeHistoryModal = {
      isOpen: false,
      openModal: jest.fn(),
      closeModal: jest.fn(),
    };
    const { queryByTestId } = render(
      <ChangeHistoryModalContext.Provider value={changeHistoryModal}>
        <WorkflowDetailHeader {...defaultProps} />
      </ChangeHistoryModalContext.Provider>,
      {
        wrapper: ({ children }) => <TestWrapper store={store}>{children}</TestWrapper>,
      }
    );

    expect(queryByTestId('workflowDetailHistoryButton')).not.toBeInTheDocument();
  });

  it('selects Executions and keeps the history entry point while only the list is open', () => {
    mockUseWorkflowUrlState.mockReturnValue({
      activeTab: 'executions',
      isViewingExecution: false,
      setActiveTab: jest.fn(),
    });

    const store = createMockStore();
    store.dispatch(setWorkflow(mockWorkflow));
    store.dispatch(setYamlString(mockWorkflow.yaml));

    const changeHistoryModal = {
      isOpen: false,
      openModal: jest.fn(),
      closeModal: jest.fn(),
    };
    const { getByRole, getByTestId } = render(
      <ChangeHistoryModalContext.Provider value={changeHistoryModal}>
        <WorkflowDetailHeader {...defaultProps} onOpenExecutionList={jest.fn()} />
      </ChangeHistoryModalContext.Provider>,
      {
        wrapper: ({ children }) => <TestWrapper store={store}>{children}</TestWrapper>,
      }
    );

    expect(getByRole('button', { name: 'Executions' })).toHaveAttribute('aria-pressed', 'true');
    expect(getByTestId('workflowDetailHistoryButton')).toBeInTheDocument();
  });
});
