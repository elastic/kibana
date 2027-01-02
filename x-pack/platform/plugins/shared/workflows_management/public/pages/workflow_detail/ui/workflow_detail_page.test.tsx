/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { useHistory } from 'react-router-dom';
import type { MemoryRouter } from 'react-router-dom';
import { mockAuthenticatedUser } from '@kbn/core-security-common/mocks';
import { useWorkflowsCapabilities, type WorkflowsCreateRouteState } from '@kbn/workflows-ui';
import {
  workflowDefaultYaml,
  workflowOwnerYaml,
  workflowYamlEditorSeedYaml,
} from './workflow_default_yml';
import { WorkflowDetailPage } from './workflow_detail_page';
import { PLUGIN_ID } from '../../../../common';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import {
  selectHasChanges,
  selectRemixTemplate,
  selectYamlString,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import {
  setRemixTemplate,
  setWorkflow,
  setYamlString,
} from '../../../entities/workflows/store/workflow_detail/slice';
import { mockWorkflowsManagementCapabilities } from '../../../hooks/__mocks__/use_workflows_capabilities';
import { createStartServicesMock } from '../../../mocks';
import { getTestProvider } from '../../../shared/mocks/test_providers';

const createMockHttpFetchError = (message: string, status: number) =>
  Object.assign(new Error(message), {
    name: 'HttpFetchError',
    request: {} as Request,
    response: { status } as Response,
    body: { message },
  });

interface WorkflowDetailPageProps {
  id?: string;
}

const mockUseWorkflowsBreadcrumbs = jest.fn();
const mockUseWorkflowUrlState = jest.fn();
const mockUseGlobalExecutionsViewEnabled = jest.fn();
const mockUseWorkflowsExperimentalUiSetting = jest.fn();
const mockReportWorkflowCreateOpened = jest.fn();
// One stable object, like the real hook's module-level singleton: the page lists `telemetry` as
// an effect dependency, so a new object per render would re-run the load effect.
const mockTelemetry = {
  reportWorkflowCreateOpened: mockReportWorkflowCreateOpened,
  reportWorkflowDetailViewed: jest.fn(),
};

jest.mock('../../../hooks/use_telemetry', () => ({
  useTelemetry: () => mockTelemetry,
}));

let mockLoadConnectors = jest.fn();
let mockLoadWorkflow = jest.fn();
let mockAsyncThunkState: { isLoading: boolean; error: unknown | null } = {
  isLoading: false,
  error: null,
};

jest.mock('../../../hooks/use_workflow_breadcrumbs/use_workflow_breadcrumbs', () => ({
  useWorkflowsBreadcrumbs: () => mockUseWorkflowsBreadcrumbs(),
}));
jest.mock('../../../hooks/use_workflow_url_state', () => ({
  useWorkflowUrlState: () => mockUseWorkflowUrlState(),
}));
jest.mock('../../../hooks/use_global_executions_view_enabled', () => ({
  useGlobalExecutionsViewEnabled: () => mockUseGlobalExecutionsViewEnabled(),
}));
jest.mock('../../../hooks/use_workflows_experimental_ui_setting', () => ({
  useWorkflowsExperimentalUiSetting: () => mockUseWorkflowsExperimentalUiSetting(),
}));

jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsCapabilities: jest.fn(),
}));

const mockUseWorkflowsCapabilities = useWorkflowsCapabilities as jest.MockedFunction<
  typeof useWorkflowsCapabilities
>;

jest.mock('../../../entities/workflows/store/workflow_detail/thunks/load_connectors_thunk', () => ({
  loadConnectorsThunk: (...args: unknown[]) => mockLoadConnectors(...args),
}));
jest.mock('../../../entities/workflows/store/workflow_detail/thunks/load_workflow_thunk', () => ({
  loadWorkflowThunk: (...args: unknown[]) => mockLoadWorkflow(...args),
}));

jest.mock('./workflow_not_found_page', () => ({
  WorkflowNotFoundPage: ({ onBackToWorkflows }: { onBackToWorkflows: () => void }) => (
    <div data-test-subj="workflow-not-found-page">
      <button
        type="button"
        data-test-subj="workflowDetailBackToWorkflowsButton"
        onClick={onBackToWorkflows}
      >
        {'Back to Workflows'}
      </button>
    </div>
  ),
}));

// The `/create` agentic-first landing renders `AppHeader` directly (not via
// `WorkflowDetailHeader`), and it needs a real ChromeServiceProvider.
jest.mock('@kbn/app-header', () => ({
  __esModule: true,
  AppHeader: () => null,
}));

jest.mock('./workflow_detail_header', () => ({
  WorkflowDetailHeader: ({ onOpenExecutionList }: { onOpenExecutionList?: () => void }) => (
    <div data-test-subj="workflow-detail-header">
      <button
        type="button"
        data-test-subj="workflowDetailExecutionsButton"
        onClick={onOpenExecutionList}
      >
        {'Executions'}
      </button>
    </div>
  ),
}));
jest.mock('./workflow_detail_editor', () => ({
  WorkflowDetailEditor: ({ autoOpenAgentChat }: { autoOpenAgentChat?: boolean }) => (
    <div
      data-test-subj="workflow-detail-editor"
      data-auto-open-agent-chat={`${!!autoOpenAgentChat}`}
    >
      {'Editor'}
    </div>
  ),
}));
jest.mock('./workflow_detail_layout', () => ({
  WorkflowEditorLayout: ({ editor, executionList, executionDetail }: any) => (
    <div data-test-subj="workflow-editor-layout">
      {editor}
      {executionList}
      {executionDetail}
    </div>
  ),
}));
jest.mock('./workflow_detail_test_modal', () => ({
  WorkflowDetailTestModal: () => (
    <div data-test-subj="workflow-detail-test-modal">{'Test Modal'}</div>
  ),
}));
jest.mock('./workflow_detail_test_step_modal', () => ({
  WorkflowDetailTestStepModal: () => (
    <div data-test-subj="workflow-detail-test-step-modal">{'Test Step Modal'}</div>
  ),
}));
jest.mock('../../../features/workflow_execution_detail', () => ({
  WorkflowExecutionFlyout: ({
    executionId,
    onClose,
  }: {
    executionId: string;
    onClose: () => void;
  }) => (
    <div data-test-subj="workflow-execution-flyout">
      {executionId}
      <button type="button" data-test-subj="closeExecutionFlyout" onClick={onClose}>
        {'Close'}
      </button>
    </div>
  ),
}));
jest.mock('../../../features/workflow_execution_detail_old', () => ({
  WorkflowExecutionDetail: ({ executionId }: { executionId: string }) => (
    <div data-test-subj="workflow-execution-detail">{executionId}</div>
  ),
}));
jest.mock('../../../features/workflow_execution_list_old', () => ({
  WorkflowExecutionList: ({ workflowId }: { workflowId: string }) => (
    <div data-test-subj="workflow-execution-list">{workflowId}</div>
  ),
}));
jest.mock('../../../features/workflow_execution_list/ui/workflow_execution_list_flyout', () => ({
  WorkflowExecutionListFlyout: ({ workflowId }: { workflowId: string }) => (
    <div data-test-subj="workflow-execution-list-flyout">{workflowId}</div>
  ),
}));

jest.mock('../../../hooks/use_async_thunk', () => ({
  useAsyncThunkState: (mockedThunk: Function) => [mockedThunk, mockAsyncThunkState],
}));

describe('WorkflowDetailPage', () => {
  const mockWorkflow = {
    id: 'test-workflow-123',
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
    props: WorkflowDetailPageProps,
    storeSetup?: (
      store: ReturnType<typeof createMockStore>
    ) => void | ReturnType<typeof createMockStore>,
    initialEntries?: React.ComponentProps<typeof MemoryRouter>['initialEntries'],
    services = createStartServicesMock()
  ) => {
    let store = createMockStore();

    if (storeSetup) {
      const result = storeSetup(store);
      if (result) {
        store = result;
      }
    }

    const navigateToApp = jest.spyOn(services.application, 'navigateToApp');

    // Captures the MemoryRouter history so tests can mutate the URL query the
    // way `useWorkflowUrlState` does (e.g. `?view=graph` on view toggle).
    const historyRef: { current?: ReturnType<typeof useHistory> } = {};
    const CaptureHistory = () => {
      historyRef.current = useHistory();
      return null;
    };

    const view = render(
      <>
        <CaptureHistory />
        <WorkflowDetailPage {...props} />
      </>,
      {
        wrapper: getTestProvider({ store, services, initialEntries }),
      }
    );

    return { ...view, navigateToApp, historyRef, store, services };
  };

  beforeEach(() => {
    jest.clearAllMocks();

    mockAsyncThunkState = {
      isLoading: false,
      error: null,
    };
    mockLoadConnectors = jest.fn().mockReturnValue(Promise.resolve());
    mockLoadWorkflow = jest.fn().mockReturnValue(Promise.resolve());

    mockUseWorkflowsBreadcrumbs.mockImplementation(() => undefined);
    mockUseGlobalExecutionsViewEnabled.mockReturnValue(false);
    mockUseWorkflowsExperimentalUiSetting.mockReturnValue(false);
    mockUseWorkflowsCapabilities.mockReturnValue(mockWorkflowsManagementCapabilities);
    mockUseWorkflowUrlState.mockReturnValue({
      activeTab: 'workflow' as const,
      selectedExecutionId: undefined,
      setSelectedExecution: jest.fn(),
      setActiveTab: jest.fn(),
    });
  });

  describe('when loading existing workflow', () => {
    it('should load workflow when id is provided', () => {
      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(mockLoadConnectors).toHaveBeenCalled();
      expect(mockLoadWorkflow).toHaveBeenCalledWith({ id: 'test-workflow-123' });
    });

    it('records the loaded workflow as recently viewed', () => {
      const { services } = renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(services.workflowsManagement.recentlyViewed.add).toHaveBeenCalledWith(
        '/app/workflows/test-workflow-123',
        'Test Workflow',
        'test-workflow-123'
      );
    });

    it('does not record the previous workflow while another one loads', () => {
      const { services } = renderWithProviders({ id: 'other-workflow' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(services.workflowsManagement.recentlyViewed.add).not.toHaveBeenCalled();
    });

    it('stores the replay run mode before opening the modal', () => {
      const clearReplayExecutionId = jest.fn();
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: 'exec-1',
        replayExecutionId: 'exec-1',
        replayIsTestRun: true,
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
        clearReplayExecutionId,
      });

      const { store } = renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
        s.dispatch(setYamlString(mockWorkflow.yaml));
      });

      expect(store.getState().detail.replay).toEqual(
        expect.objectContaining({ executionId: 'exec-1', isTestRun: true })
      );
      expect(store.getState().detail.isTestModalOpen).toBe(true);
      expect(clearReplayExecutionId).toHaveBeenCalled();
    });

    it('should set default yaml when no id is provided', () => {
      const store = createMockStore();
      const dispatchSpy = jest.spyOn(store, 'dispatch');

      renderWithProviders({ id: undefined }, () => store);

      expect(mockLoadConnectors).toHaveBeenCalled();
      expect(dispatchSpy).toHaveBeenCalled();
    });
  });

  describe('when creating with initial content (history state)', () => {
    const initialYaml = 'name: My template workflow\nsteps:\n  - name: hello\n    type: console\n';

    const getSeededYaml = (store: ReturnType<typeof createMockStore>) =>
      selectYamlString(store.getState());

    it('seeds the editor with `initialYaml` from the history state (e.g. library "Remix with AI")', () => {
      const store = createMockStore();

      renderWithProviders({ id: undefined }, () => store, [
        { pathname: '/create', state: { initialYaml } },
      ]);

      expect(getSeededYaml(store)).toBe(initialYaml);
    });

    it('does not reset the yaml when URL-state churn drops the history state (e.g. switching to the graph view)', () => {
      const store = createMockStore();

      const { historyRef } = renderWithProviders({ id: undefined }, () => store, [
        { pathname: '/create', state: { initialYaml } },
      ]);
      expect(getSeededYaml(store)).toBe(initialYaml);

      // Simulate `useWorkflowUrlState` mutating the query on view toggle —
      // `history.replace` without state discards `location.state`.
      act(() => {
        historyRef.current?.replace('/create?view=graph');
      });

      expect(getSeededYaml(store)).toBe(initialYaml);
    });

    it('skips the landing and auto-opens the agent chat for a remix', () => {
      const store = createMockStore();

      const { historyRef } = renderWithProviders({ id: undefined }, () => store, [
        { pathname: '/create', state: { initialYaml } },
      ]);

      expect(screen.queryByTestId('newWorkflowPage')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflow-detail-editor')).toHaveAttribute(
        'data-auto-open-agent-chat',
        'true'
      );

      // URL churn drops the history state; the landing must not come back.
      act(() => {
        historyRef.current?.replace('/create?view=graph');
      });

      expect(screen.queryByTestId('newWorkflowPage')).not.toBeInTheDocument();
    });

    it.each([true, false])(
      'shows the landing on a plain /create with the visual editor enabled=%s',
      (enabled) => {
        mockUseWorkflowsExperimentalUiSetting.mockReturnValue(enabled);

        renderWithProviders({ id: undefined }, () => createMockStore(), ['/create']);

        expect(screen.getByTestId('newWorkflowPage')).toBeInTheDocument();
        expect(screen.queryByTestId('workflow-detail-editor')).not.toBeInTheDocument();
      }
    );

    it('skips the landing with ?startBlank=true, with the visual editor on', () => {
      mockUseWorkflowsExperimentalUiSetting.mockReturnValue(true);

      renderWithProviders({ id: undefined }, () => createMockStore(), ['/create?startBlank=true']);

      expect(screen.queryByTestId('newWorkflowPage')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflow-detail-editor')).toBeInTheDocument();
    });

    it('opens the editor without the agent chat on "Start manually"', () => {
      renderWithProviders({ id: undefined }, () => createMockStore(), ['/create']);

      fireEvent.click(screen.getByTestId('agenticFirstStartManuallyButton'));

      expect(screen.queryByTestId('newWorkflowPage')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflow-detail-editor')).toHaveAttribute(
        'data-auto-open-agent-chat',
        'false'
      );
    });

    it('falls back to the default yaml on a plain `/create` without state', () => {
      const store = createMockStore();

      renderWithProviders({ id: undefined }, () => store, ['/create']);

      expect(getSeededYaml(store)).toContain('name: New workflow');
    });

    it('seeds the runnable hello-world sample when the visual editor is off', () => {
      mockUseWorkflowsExperimentalUiSetting.mockReturnValue(false);
      const store = createMockStore();

      renderWithProviders({ id: undefined }, () => store, ['/create']);

      expect(getSeededYaml(store)).toContain('hello_world_step');
    });

    it('counts the seeded create page as changed when the visual editor is off, as before', () => {
      mockUseWorkflowsExperimentalUiSetting.mockReturnValue(false);
      const store = createMockStore();

      renderWithProviders({ id: undefined }, () => store, ['/create']);

      expect(selectHasChanges(store.getState())).toBe(true);
    });

    it('counts the seeded create page as unchanged when the visual editor is on', () => {
      mockUseWorkflowsExperimentalUiSetting.mockReturnValue(true);
      const store = createMockStore();

      renderWithProviders({ id: undefined }, () => store, ['/create']);

      expect(selectHasChanges(store.getState())).toBe(false);
    });

    it('seeds the empty structure the canvas starts from when the visual editor is on', () => {
      mockUseWorkflowsExperimentalUiSetting.mockReturnValue(true);
      const store = createMockStore();

      renderWithProviders({ id: undefined }, () => store, ['/create']);

      expect(getSeededYaml(store)).toContain('steps: []');
      expect(getSeededYaml(store)).not.toContain('hello_world_step');
    });

    describe('create-opened telemetry', () => {
      const withEditorView = (editorView: 'graph' | 'yaml') =>
        mockUseWorkflowUrlState.mockReturnValue({
          activeTab: 'workflow' as const,
          selectedExecutionId: undefined,
          setSelectedExecution: jest.fn(),
          setActiveTab: jest.fn(),
          editorView,
        });

      it.each([
        { enabled: false, editorView: 'graph' as const, expected: 'yaml' },
        { enabled: false, editorView: 'yaml' as const, expected: 'yaml' },
        { enabled: true, editorView: 'graph' as const, expected: 'visual' },
        { enabled: true, editorView: 'yaml' as const, expected: 'yaml' },
      ])(
        'reports $expected with the visual editor enabled=$enabled and view=$editorView',
        ({ enabled, editorView, expected }) => {
          mockUseWorkflowsExperimentalUiSetting.mockReturnValue(enabled);
          withEditorView(editorView);

          renderWithProviders({ id: undefined }, undefined, ['/create']);

          expect(mockReportWorkflowCreateOpened).toHaveBeenCalledWith({ editorType: expected });
        }
      );
    });

    describe('remix template', () => {
      const template = { slug: 'triage-alerts', version: '1.2.0' };

      it('stores the template a remix started from, so the save records its origin', () => {
        const store = createMockStore();

        renderWithProviders({ id: undefined }, () => store, [
          { pathname: '/create', state: { initialYaml, template } },
        ]);

        expect(selectRemixTemplate(store.getState())).toEqual(template);
      });

      it('ignores a template without `initialYaml`', () => {
        const store = createMockStore();

        renderWithProviders({ id: undefined }, () => store, [
          { pathname: '/create', state: { template } },
        ]);

        expect(selectRemixTemplate(store.getState())).toBeUndefined();
      });

      it('clears an earlier remix on a plain `/create`', () => {
        const store = createMockStore();
        store.dispatch(setRemixTemplate(template));

        renderWithProviders({ id: undefined }, () => store, ['/create']);

        expect(selectRemixTemplate(store.getState())).toBeUndefined();
      });
    });
  });

  describe('blank workflow template', () => {
    const blank = ['/create?startBlank=true'];
    const ownerNotice = 'Runs as: you (Owner)';
    const createServices = () => {
      const services = createStartServicesMock();
      services.workflowsManagement.runAsModesEnabled = true;
      services.security.authc.getCurrentUser.mockResolvedValue(mockAuthenticatedUser());
      return services;
    };

    it('keeps the original template and skips creator checks with the flag off', () => {
      const { services, store } = renderWithProviders({}, undefined, blank);

      expect(services.security.authc.getCurrentUser).not.toHaveBeenCalled();
      expect(selectYamlString(store.getState())).toBe(workflowYamlEditorSeedYaml);
      expect(workflowYamlEditorSeedYaml).not.toContain('run_as');
      expect(screen.queryByText(ownerNotice)).not.toBeInTheDocument();
    });

    it('shows Owner before first save and never reapplies it after edits or URL changes', async () => {
      const { store, services, historyRef } = renderWithProviders(
        {},
        undefined,
        blank,
        createServices()
      );

      expect(screen.queryByTestId('workflow-detail-header')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflow-detail-editor')).not.toBeInTheDocument();
      expect(await screen.findByText(ownerNotice)).toBeInTheDocument();
      expect(selectYamlString(store.getState())).toBe(workflowOwnerYaml);
      expect(store.getState().detail.pendingAccess).toBeUndefined();

      act(() => {
        store.dispatch(setYamlString(workflowYamlEditorSeedYaml));
        historyRef.current?.replace('/create?view=graph');
      });
      await waitFor(() => expect(screen.queryByText(ownerNotice)).not.toBeInTheDocument());
      expect(selectYamlString(store.getState())).toBe(workflowYamlEditorSeedYaml);
      expect(services.security.authc.getCurrentUser).toHaveBeenCalledTimes(1);
    });

    it('waits for Start manually on the landing page', async () => {
      const { services } = renderWithProviders({}, undefined, ['/create'], createServices());
      expect(services.security.authc.getCurrentUser).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('agenticFirstStartManuallyButton'));
      expect(await screen.findByText(ownerNotice)).toBeInTheDocument();
    });

    it.each<WorkflowsCreateRouteState>([
      { initialYaml: workflowDefaultYaml },
      { initialYaml: 'name: Imported\nsettings:\n  run_as: my-service-account\n' },
      { initialAgentMessage: 'Create a workflow' },
    ])('leaves supplied content alone (case %#)', (state) => {
      const { services, store, historyRef } = renderWithProviders(
        {},
        undefined,
        [{ pathname: '/create', state }],
        createServices()
      );
      act(() => {
        historyRef.current?.replace('/create?view=graph');
      });
      expect(services.security.authc.getCurrentUser).not.toHaveBeenCalled();
      expect(selectYamlString(store.getState())).toBe(
        state.initialYaml ?? workflowYamlEditorSeedYaml
      );
      expect(screen.queryByText(ownerNotice)).not.toBeInTheDocument();
    });

    it('never templates an existing workflow', () => {
      const { services, store } = renderWithProviders(
        { id: mockWorkflow.id },
        (s) => {
          s.dispatch(setWorkflow(mockWorkflow));
          s.dispatch(setYamlString(mockWorkflow.yaml));
        },
        undefined,
        createServices()
      );
      expect(services.security.authc.getCurrentUser).not.toHaveBeenCalled();
      expect(selectYamlString(store.getState())).toBe(mockWorkflow.yaml);
    });

    it('ignores a pending creator lookup after navigating to an existing workflow', async () => {
      const services = createServices();
      const store = createMockStore();
      const wrapper = getTestProvider({ store, services, initialEntries: blank });
      const { rerender } = render(<WorkflowDetailPage />, { wrapper });
      expect(services.security.authc.getCurrentUser).toHaveBeenCalledTimes(1);
      rerender(<WorkflowDetailPage id={mockWorkflow.id} />);
      await act(async () => {
        store.dispatch(setYamlString(mockWorkflow.yaml));
      });
      expect(selectYamlString(store.getState())).toBe(mockWorkflow.yaml);
      expect(screen.queryByText(ownerNotice)).not.toBeInTheDocument();
    });

    it.each(['canCreateWorkflow', 'canExecuteWorkflow'])(
      'does not propose Owner without %s',
      (capability) => {
        mockUseWorkflowsCapabilities.mockReturnValue({
          ...mockWorkflowsManagementCapabilities,
          [capability]: false,
        });
        const { store } = renderWithProviders({}, undefined, blank, createServices());
        expect(selectYamlString(store.getState())).toBe(workflowYamlEditorSeedYaml);
      }
    );

    it.each([
      mockAuthenticatedUser({ authentication_provider: { type: 'anonymous', name: 'anonymous' } }),
      mockAuthenticatedUser({
        authentication_provider: { type: 'http', name: 'http' },
        authentication_realm: { type: '_service_account', name: '_service_account' },
      }),
    ])(
      'explains public access for a confirmed profile-less principal: $authentication_provider.type',
      async (user) => {
        const services = createServices();
        services.security.authc.getCurrentUser.mockResolvedValue(user);
        const { store } = renderWithProviders({}, undefined, blank, services);
        expect(await screen.findByText(/This workflow will be public/)).toBeInTheDocument();
        expect(selectYamlString(store.getState())).toBe(workflowYamlEditorSeedYaml);
        expect(screen.queryByText(ownerNotice)).not.toBeInTheDocument();
      }
    );

    it('does not infer a creator from an API key or fall back to public after a lookup failure', async () => {
      const services = createServices();
      services.security.authc.getCurrentUser
        .mockRejectedValueOnce(new Error('unavailable'))
        .mockResolvedValueOnce(mockAuthenticatedUser({ profile_uid: undefined }))
        .mockResolvedValueOnce(
          mockAuthenticatedUser({
            authentication_provider: { type: 'http', name: 'http' },
            api_key: { id: 'key', name: 'key', managed_by: 'cloud' },
          })
        );
      const { store } = renderWithProviders({}, undefined, blank, services);
      for (let attempt = 0; attempt < 3; attempt++) {
        const retry = await screen.findByRole('button', { name: 'Try again' });
        expect(screen.queryByText(/This workflow will be public/)).not.toBeInTheDocument();
        expect(screen.queryByTestId('workflow-detail-header')).not.toBeInTheDocument();
        expect(selectYamlString(store.getState())).not.toContain('name: New workflow');
        fireEvent.click(retry);
      }
      expect(await screen.findByText(ownerNotice)).toBeInTheDocument();
    });
  });

  describe('when error occurs', () => {
    it('should render the not found page for 404 workflow load errors', () => {
      mockAsyncThunkState = {
        isLoading: false,
        error: createMockHttpFetchError('Workflow not found', 404),
      };

      renderWithProviders({ id: 'test-workflow-123' });

      expect(screen.getByTestId('workflow-not-found-page')).toBeInTheDocument();
    });

    it('should navigate to workflows list when back button is clicked', () => {
      mockAsyncThunkState = {
        isLoading: false,
        error: createMockHttpFetchError('Workflow not found', 404),
      };

      const { navigateToApp } = renderWithProviders({ id: 'test-workflow-123' });

      fireEvent.click(screen.getByTestId('workflowDetailBackToWorkflowsButton'));

      expect(navigateToApp).toHaveBeenCalledWith(PLUGIN_ID, undefined);
    });

    it('should display generic error message for non-not-found failures', () => {
      mockAsyncThunkState = {
        isLoading: false,
        error: createMockHttpFetchError('Internal server error', 500),
      };

      renderWithProviders({ id: 'test-workflow-123' });

      expect(screen.getByText('Unable to load workflow')).toBeInTheDocument();
      expect(screen.getByText(/Internal server error/)).toBeInTheDocument();
      expect(screen.queryByTestId('workflow-not-found-page')).not.toBeInTheDocument();
    });
  });

  describe('when loading state', () => {
    it('should pass loading state to header', () => {
      mockAsyncThunkState = { isLoading: true, error: null };

      renderWithProviders({ id: 'test-workflow-123' });

      expect(screen.getByTestId('workflow-detail-header')).toBeInTheDocument();
    });
  });

  describe('when rendering different tabs', () => {
    it('should render editor layout with execution list when activeTab is executions', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.getByTestId('workflow-execution-list')).toHaveTextContent('test-workflow-123');
    });

    it('keeps the editable draft in the sidebar on the executions tab with no run selected', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        isViewingExecution: false,
        selectedExecutionId: undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      const { store } = renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.getByTestId('workflow-execution-list')).toBeInTheDocument();
      expect(store.getState().detail.activeTab).toBe('workflow');
    });

    it('should render editor layout with execution detail when selectedExecutionId is set', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: 'execution-123',
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.getByTestId('workflow-execution-detail')).toHaveTextContent('execution-123');
    });
  });

  describe('when rendering standard layout', () => {
    it('should render editor and header without sidebar when no execution selected', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'workflow' as const,
        selectedExecutionId: undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.getByTestId('workflow-detail-header')).toBeInTheDocument();
      expect(screen.getByTestId('workflow-detail-editor')).toBeInTheDocument();
      expect(screen.getByTestId('workflow-editor-layout')).toBeInTheDocument();
      expect(screen.queryByTestId('workflow-execution-list')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflow-execution-detail')).not.toBeInTheDocument();
    });
  });

  describe('when executions view flag is enabled', () => {
    beforeEach(() => {
      mockUseGlobalExecutionsViewEnabled.mockReturnValue(true);
    });

    it('does not mount the sidebar execution list on the executions tab', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.queryByTestId('workflow-execution-list')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflow-execution-detail')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflow-execution-flyout')).not.toBeInTheDocument();
    });

    it('opens the list flyout and keeps the editable draft on the executions tab', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        isViewingExecution: false,
        selectedExecutionId: undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      const { store } = renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.getByTestId('workflow-execution-list-flyout')).toBeInTheDocument();
      expect(store.getState().detail.activeTab).toBe('workflow');
    });

    it('shows the run snapshot when an execution is selected on the executions tab', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        isViewingExecution: true,
        selectedExecutionId: 'execution-123',
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      const { store } = renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(store.getState().detail.activeTab).toBe('executions');
    });

    it('mounts the detail flyout without the list flyout when an execution is selected', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: 'execution-123',
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.queryByTestId('workflow-execution-list-flyout')).not.toBeInTheDocument();
      expect(screen.getByTestId('workflow-execution-flyout')).toHaveTextContent('execution-123');
      expect(screen.queryByTestId('workflow-execution-list')).not.toBeInTheDocument();
      expect(screen.queryByTestId('workflow-execution-detail')).not.toBeInTheDocument();
    });

    it('mounts the execution flyout for a draft run before the workflow is saved', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'workflow' as const,
        selectedExecutionId: 'execution-123',
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      renderWithProviders({}, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.getByTestId('workflow-execution-flyout')).toHaveTextContent('execution-123');
      expect(screen.queryByTestId('workflow-execution-list-flyout')).not.toBeInTheDocument();
    });

    it('opens the executions tab on Executions click', () => {
      const setActiveTab = jest.fn();
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'workflow' as const,
        selectedExecutionId: undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab,
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.queryByTestId('workflow-execution-list-flyout')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('workflowDetailExecutionsButton'));
      expect(setActiveTab).toHaveBeenCalledWith('executions');
    });

    it('returns to the workflow tab on Executions click while the list is open', () => {
      const setActiveTab = jest.fn();
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab,
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      fireEvent.click(screen.getByTestId('workflowDetailExecutionsButton'));
      // Push, so Back reopens the list.
      expect(setActiveTab).toHaveBeenCalledWith('workflow', { replace: false });
    });

    it('keeps the executions tab when the execution detail closes', () => {
      const setSelectedExecution = jest.fn();
      const setActiveTab = jest.fn();
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: 'execution-123',
        setSelectedExecution,
        setActiveTab,
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      fireEvent.click(screen.getByTestId('closeExecutionFlyout'));
      expect(setSelectedExecution).toHaveBeenCalledWith(null);
      expect(setActiveTab).not.toHaveBeenCalled();
    });

    it('opens the detail flyout for an unsaved workflow run', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'workflow' as const,
        selectedExecutionId: 'exec-1',
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      renderWithProviders({ id: undefined });

      expect(screen.getByTestId('workflow-execution-flyout')).toHaveTextContent('exec-1');
      expect(screen.queryByTestId('workflow-execution-list-flyout')).not.toBeInTheDocument();
    });

    it('closes the detail and list flyouts when Executions is clicked while a run is selected', () => {
      const setActiveTab = jest.fn();
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'workflow' as const,
        selectedExecutionId: 'execution-123',
        setSelectedExecution: jest.fn(),
        setActiveTab,
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.getByTestId('workflow-execution-flyout')).toBeInTheDocument();
      expect(screen.queryByTestId('workflow-execution-list-flyout')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('workflowDetailExecutionsButton'));
      expect(setActiveTab).toHaveBeenCalledWith('workflow', { replace: true });
    });
  });

  describe('breadcrumbs', () => {
    it('should call useWorkflowsBreadcrumbs hook with workflow name', () => {
      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow({ ...mockWorkflow, name: 'My Workflow' }));
      });

      expect(mockUseWorkflowsBreadcrumbs).toHaveBeenCalled();
    });
  });

  describe('useEffect dependencies', () => {
    it('should call loadConnectors on mount', () => {
      renderWithProviders({ id: 'test-workflow-123' });
      expect(mockLoadConnectors).toHaveBeenCalledTimes(1);
    });

    it('does not reload the workflow when a URL update writes new history state', () => {
      const { historyRef } = renderWithProviders({ id: 'test-workflow-123' }, undefined, [
        '/test-workflow-123',
      ]);
      expect(mockLoadWorkflow).toHaveBeenCalledTimes(1);

      // `useWorkflowUrlState` writes its own keys to the entry state when it updates the URL.
      act(() => {
        historyRef.current?.push({
          pathname: '/test-workflow-123',
          search: '?executionId=exec-1',
          state: { workflowsRunEntry: { depth: 1, openedInApp: true } },
        });
      });
      act(() => {
        historyRef.current?.push({
          pathname: '/test-workflow-123',
          search: '?executionId=exec-1&stepExecutionId=step-a',
          state: { workflowsRunEntry: { depth: 2, openedInApp: true } },
        });
      });

      expect(mockLoadWorkflow).toHaveBeenCalledTimes(1);
    });

    it('should call loadWorkflow when id changes', () => {
      const store = createMockStore();
      const services = createStartServicesMock();
      const wrapper = getTestProvider({ store, services });

      const { rerender } = render(<WorkflowDetailPage id="test-workflow-123" />, { wrapper });

      expect(mockLoadWorkflow).toHaveBeenCalledTimes(1);
      expect(mockLoadWorkflow).toHaveBeenLastCalledWith({ id: 'test-workflow-123' });

      rerender(<WorkflowDetailPage id="different-workflow-456" />);

      expect(mockLoadWorkflow).toHaveBeenCalledWith({ id: 'different-workflow-456' });
    });

    it('does not reload the workflow when only the editor view toggles', () => {
      const urlState = {
        activeTab: 'workflow' as const,
        selectedExecutionId: undefined as string | undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
        editorView: 'yaml' as 'yaml' | 'graph',
        setEditorView: jest.fn(),
      };
      mockUseWorkflowUrlState.mockImplementation(() => urlState);

      const store = createMockStore();
      const services = createStartServicesMock();
      const wrapper = getTestProvider({ store, services });

      const Harness = ({ view }: { view: 'yaml' | 'graph' }) => {
        urlState.editorView = view;
        return <WorkflowDetailPage id="test-workflow-123" />;
      };

      const { rerender } = render(<Harness view="yaml" />, { wrapper });
      expect(mockLoadWorkflow).toHaveBeenCalledTimes(1);

      rerender(<Harness view="graph" />);
      expect(mockLoadWorkflow).toHaveBeenCalledTimes(1);
    });
  });

  describe('workflow test modal', () => {
    it('should render workflow detail test modal', () => {
      renderWithProviders({ id: 'test-workflow-123' });
      expect(screen.getByTestId('workflow-detail-test-modal')).toBeInTheDocument();
    });
  });

  describe('workflow test step modal', () => {
    it('should render workflow detail test step modal', () => {
      renderWithProviders({ id: 'test-workflow-123' });
      expect(screen.getByTestId('workflow-detail-test-step-modal')).toBeInTheDocument();
    });
  });

  describe('workflow execution detail close handler', () => {
    it('should handle closing execution detail', () => {
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: 'execution-123',
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.getByTestId('workflow-execution-detail')).toBeInTheDocument();
    });
  });

  describe('readWorkflowExecution gate', () => {
    it('switches to workflow tab when executions tab is not allowed', () => {
      const setActiveTab = jest.fn();
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...mockWorkflowsManagementCapabilities,
        canReadWorkflowExecution: false,
      });
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab,
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(setActiveTab).toHaveBeenCalledWith('workflow', { replace: true });
    });

    it('clears selected execution on workflow tab when execution read is not allowed', () => {
      const setSelectedExecution = jest.fn();
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...mockWorkflowsManagementCapabilities,
        canReadWorkflowExecution: false,
      });
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'workflow' as const,
        selectedExecutionId: 'execution-123',
        setSelectedExecution,
        setActiveTab: jest.fn(),
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(setSelectedExecution).toHaveBeenCalledWith(null, { replace: true });
    });

    it('does not mount execution list when execution read is not allowed', () => {
      mockUseWorkflowsCapabilities.mockReturnValue({
        ...mockWorkflowsManagementCapabilities,
        canReadWorkflowExecution: false,
      });
      mockUseWorkflowUrlState.mockReturnValue({
        activeTab: 'executions' as const,
        selectedExecutionId: undefined,
        setSelectedExecution: jest.fn(),
        setActiveTab: jest.fn(),
      });

      renderWithProviders({ id: 'test-workflow-123' }, (s) => {
        s.dispatch(setWorkflow(mockWorkflow));
      });

      expect(screen.queryByTestId('workflow-execution-list')).not.toBeInTheDocument();
    });
  });
});
