/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UpdatedWorkflowResponseDto, WorkflowDetailDto } from '@kbn/workflows/types/latest';
import { createMockWorkflowApi } from '@kbn/workflows-ui/mocks';

import { loadWorkflowThunk } from './load_workflow_thunk';
import { saveYamlThunk } from './save_yaml_thunk';
import { createMockStore, getMockServices } from '../../__mocks__/store.mock';
import type { MockServices, MockStore } from '../../__mocks__/store.mock';
import { selectHasChanges } from '../selectors';
import { setPendingAccess, setRemixTemplate, setWorkflow, setYamlString } from '../slice';

// Need to mock the loading states to avoid import issues with other mocks
jest.mock('../utils/loading_states', () => ({
  addLoadingStateReducers: jest.fn(),
  initialLoadingState: { isSavingYaml: false },
}));
// Mock the loadWorkflowThunk
jest.mock('./load_workflow_thunk');
const mockLoadWorkflowThunk = loadWorkflowThunk as jest.MockedFunction<typeof loadWorkflowThunk>;

const mockWorkflowApi = createMockWorkflowApi();
jest.mock('@kbn/workflows-ui', () => ({
  WorkflowApi: jest.fn().mockImplementation(() => mockWorkflowApi),
}));

// Mock the query client
jest.mock('../../../../../shared/lib/query_client', () => ({
  queryClient: {
    invalidateQueries: jest.fn(),
  },
}));
const { queryClient } = jest.requireMock('../../../../../shared/lib/query_client');

// Mock AI integration side-effects — the thunk resolves pending diff decorations,
// carries the create-time conversation onto the saved workflow's session tag,
// and requests the sidebar to re-open on the destination if it was open at
// save time (since navigateToApp remounts the app).
jest.mock('../../../../../features/ai_integration', () => ({
  acceptAllActiveProposals: jest.fn(),
  carryConversationToWorkflow: jest.fn(),
  isSidebarOpen: jest.fn().mockReturnValue(false),
  requestSidebarRestore: jest.fn(),
}));

type AiIntegrationModule = typeof import('../../../../../features/ai_integration');
const {
  acceptAllActiveProposals: mockAcceptAllActiveProposals,
  carryConversationToWorkflow: mockCarryConversationToWorkflow,
  isSidebarOpen: mockIsSidebarOpen,
  requestSidebarRestore: mockRequestSidebarRestore,
} = jest.requireMock('../../../../../features/ai_integration') as {
  acceptAllActiveProposals: jest.MockedFunction<AiIntegrationModule['acceptAllActiveProposals']>;
  carryConversationToWorkflow: jest.MockedFunction<
    AiIntegrationModule['carryConversationToWorkflow']
  >;
  isSidebarOpen: jest.MockedFunction<AiIntegrationModule['isSidebarOpen']>;
  requestSidebarRestore: jest.MockedFunction<AiIntegrationModule['requestSidebarRestore']>;
};

// Set up initial state with workflow and yaml
const mockWorkflow: WorkflowDetailDto = {
  id: 'test-workflow-1',
  name: 'Test Workflow',
  yaml: 'name: Test Workflow\nsteps: []',
  enabled: true,
  createdAt: '2023-01-01T00:00:00Z',
  createdBy: 'user1',
  lastUpdatedAt: '2023-01-01T00:00:00Z',
  lastUpdatedBy: 'user1',
  definition: null,
  valid: true,
};

const validUpdateResponse: UpdatedWorkflowResponseDto = {
  id: 'test-workflow-1',
  lastUpdatedAt: '2023-01-02T00:00:00Z',
  lastUpdatedBy: 'user1',
  enabled: true,
  valid: true,
  validationErrors: [],
};

describe('saveYamlThunk', () => {
  let store: MockStore;
  let mockServices: MockServices;

  beforeEach(() => {
    jest.clearAllMocks();

    store = createMockStore();
    mockServices = getMockServices(store);
  });

  describe('Access and Run as', () => {
    const ownerYaml = 'settings:\n  run_as: owner # consent\nsteps: [{ name: unsaved }]';
    const shared = { access_mode: 'public' as const, entries: [] };
    const pending = { value: shared, ownerMode: true };
    const original = {
      ...mockWorkflow,
      permissions: { edit: true, execute: true, read: true, manage: true },
      version: 3,
      access_control: shared,
    };
    const expectedVersion = { version: 3, if_last_updated_at: original.lastUpdatedAt };
    beforeEach(() => {
      mockServices.workflowsManagement.runAsModesEnabled = true;
      mockWorkflowApi.updateWorkflow.mockResolvedValue({ ...original, validationErrors: [] });
      mockWorkflowApi.getWorkflow.mockResolvedValue({ ...original, yaml: ownerYaml });
      mockWorkflowApi.getWorkflows.mockResolvedValue({
        results: [],
        total: 0,
        page: 1,
        size: 1000,
      });
    });

    it.each(['unavailable', 'newer'])(
      'warns without a success toast when refresh is %s',
      async (reason) => {
        store.dispatch(setWorkflow(original));
        store.dispatch(setYamlString(ownerYaml));
        if (reason === 'newer') {
          mockWorkflowApi.getWorkflow.mockResolvedValueOnce({
            ...original,
            lastUpdatedAt: '2030-01-01T00:00:00Z',
          });
        } else {
          mockWorkflowApi.getWorkflow.mockRejectedValueOnce(new Error('offline'));
        }
        const result = await store.dispatch(saveYamlThunk());
        expect(result.payload).toBe(true);
        expect(mockServices.notifications.toasts.addWarning).toHaveBeenCalledWith(
          expect.stringContaining('Reload before saving again')
        );
        expect(mockServices.notifications.toasts.addSuccess).not.toHaveBeenCalled();
      }
    );

    it('passes explicit sharing to the library when saving a remixed workflow', async () => {
      const template = { slug: 'triage-alerts', version: '1.2.0' };
      mockWorkflowApi.createWorkflowFromTemplateRemix.mockResolvedValue({
        ...original,
        yaml: ownerYaml,
      });
      store.dispatch(setRemixTemplate(template));
      store.dispatch(setYamlString(ownerYaml));
      store.dispatch(setPendingAccess(pending));
      await store.dispatch(saveYamlThunk());
      expect(mockWorkflowApi.createWorkflowFromTemplateRemix).toHaveBeenCalledWith({
        yaml: ownerYaml,
        access_control: shared,
        template,
      });
      expect(mockWorkflowApi.createWorkflow).not.toHaveBeenCalled();
      expect(mockWorkflowApi.updateWorkflow).not.toHaveBeenCalled();
    });

    it('creates a public Owner workflow in one write and clears consent after saving', async () => {
      mockWorkflowApi.createWorkflow.mockResolvedValue({ ...original, yaml: ownerYaml });
      store.dispatch(setYamlString(ownerYaml));
      store.dispatch(setPendingAccess(pending));
      await store.dispatch(saveYamlThunk());
      expect(mockWorkflowApi.createWorkflow).toHaveBeenCalledTimes(1);
      expect(mockWorkflowApi.createWorkflow).toHaveBeenCalledWith({
        yaml: ownerYaml,
        access_control: shared,
      });
      expect(mockWorkflowApi.updateWorkflow).not.toHaveBeenCalled();
      expect(store.getState().detail.pendingAccess).toBeUndefined();
    });

    it('includes named grants in the first create request without a follow-up write', async () => {
      const access = {
        access_mode: 'private' as const,
        entries: [{ type: 'user' as const, id: 'bob-uid', role: 'executor' as const }],
      };
      mockWorkflowApi.createWorkflow.mockResolvedValue({ ...original, yaml: ownerYaml });
      store.dispatch(setYamlString(ownerYaml));
      store.dispatch(setPendingAccess({ ownerMode: true, value: access }));
      await store.dispatch(saveYamlThunk());
      expect(mockWorkflowApi.createWorkflow).toHaveBeenCalledTimes(1);
      expect(mockWorkflowApi.createWorkflow).toHaveBeenCalledWith({
        yaml: ownerYaml,
        access_control: access,
      });
      expect(mockWorkflowApi.updateWorkflow).not.toHaveBeenCalled();
      expect(mockServices.http.put).not.toHaveBeenCalled();
      expect(store.getState().detail.pendingAccess).toBeUndefined();
    });

    it('never copies public access into Owner unless explicitly selected for this entry', async () => {
      store.dispatch(setWorkflow(original));
      store.dispatch(setYamlString(ownerYaml));
      await store.dispatch(saveYamlThunk());
      expect(mockWorkflowApi.updateWorkflow).toHaveBeenCalledTimes(1);
      expect(mockWorkflowApi.updateWorkflow).toHaveBeenCalledWith(original.id, {
        yaml: ownerYaml,
        ...expectedVersion,
      });
      expect(mockLoadWorkflowThunk).not.toHaveBeenCalled();
    });

    it('saves the unsaved steps, comment and explicit public access together', async () => {
      store.dispatch(setWorkflow(original));
      store.dispatch(setYamlString(ownerYaml));
      store.dispatch(setPendingAccess(pending));
      await store.dispatch(saveYamlThunk({ id: original.id, yamlString: ownerYaml }));
      expect(mockWorkflowApi.updateWorkflow).toHaveBeenCalledTimes(1);
      expect(mockWorkflowApi.updateWorkflow).toHaveBeenCalledWith(original.id, {
        yaml: ownerYaml,
        access_control: shared,
        ...expectedVersion,
      });
      expect(selectHasChanges(store.getState())).toBe(false);
      expect(mockServices.http.put).not.toHaveBeenCalled();
    });

    it('enables an access-only save, then omits access on subsequent Owner edits', async () => {
      store.dispatch(
        setWorkflow({
          ...original,
          yaml: ownerYaml,
          access_control: { access_mode: 'private', entries: [] },
        })
      );
      store.dispatch(setYamlString(ownerYaml));
      expect(selectHasChanges(store.getState())).toBe(false);
      store.dispatch(setPendingAccess(pending));
      expect(selectHasChanges(store.getState())).toBe(true);
      await store.dispatch(saveYamlThunk());
      expect(mockWorkflowApi.updateWorkflow).toHaveBeenCalledWith(original.id, {
        yaml: ownerYaml,
        access_control: shared,
        ...expectedVersion,
      });
      expect(selectHasChanges(store.getState())).toBe(false);
      const edited = `${ownerYaml}\n# changed`;
      store.dispatch(setYamlString(edited));
      await store.dispatch(saveYamlThunk());
      expect(mockWorkflowApi.updateWorkflow).toHaveBeenLastCalledWith(original.id, {
        yaml: edited,
        ...expectedVersion,
      });
    });

    it('keeps both drafts on conflict, without fetching another writer’s version', async () => {
      mockWorkflowApi.updateWorkflow.mockRejectedValueOnce({ response: { status: 409 } });
      store.dispatch(setWorkflow(original));
      store.dispatch(setYamlString(ownerYaml));
      store.dispatch(setPendingAccess(pending));
      const result = await store.dispatch(saveYamlThunk());
      expect(result.type).toBe('detail/saveYamlThunk/rejected');
      expect(result.payload).toContain('Your draft is still here');
      expect(mockWorkflowApi.getWorkflow).not.toHaveBeenCalled();
      expect(store.getState().detail).toMatchObject({
        workflow: original,
        yamlString: ownerYaml,
        pendingAccess: pending,
      });
    });

    it('does not reuse an override after leaving Owner in YAML and undoing', () => {
      store.dispatch(setWorkflow(original));
      store.dispatch(setYamlString(ownerYaml));
      store.dispatch(setPendingAccess(pending));
      store.dispatch(setYamlString(original.yaml));
      store.dispatch(setYamlString(ownerYaml));
      expect(store.getState().detail.pendingAccess).toBeUndefined();
    });

    it('omits any stale access changes if manage is no longer granted', async () => {
      store.dispatch(
        setWorkflow({ ...original, permissions: { ...original.permissions, manage: false } })
      );
      store.dispatch(setYamlString(ownerYaml));
      store.dispatch(setPendingAccess(pending));
      await store.dispatch(saveYamlThunk());
      expect(mockWorkflowApi.updateWorkflow).toHaveBeenCalledWith(original.id, {
        yaml: ownerYaml,
        ...expectedVersion,
      });
    });
  });

  describe('when updating existing workflow', () => {
    beforeEach(() => {
      store.dispatch(setWorkflow(mockWorkflow));
      store.dispatch(setYamlString('name: Updated Workflow\nsteps: []'));
    });

    it('should save updated workflow successfully', async () => {
      mockWorkflowApi.updateWorkflow.mockResolvedValue(validUpdateResponse);
      mockLoadWorkflowThunk.mockImplementation(((arg: any) => {
        return async (dispatch: any) => {
          dispatch(setWorkflow(mockWorkflow));
          dispatch(setYamlString(mockWorkflow.yaml));
        };
      }) as any);

      const result = await store.dispatch(saveYamlThunk());

      expect(mockWorkflowApi.updateWorkflow).toHaveBeenCalledWith('test-workflow-1', {
        yaml: 'name: Updated Workflow\nsteps: []',
      });
      expect(mockLoadWorkflowThunk).toHaveBeenCalled();
      expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ['workflows', 'test-workflow-1'],
      });
      expect(mockServices.notifications.toasts.addSuccess).toHaveBeenCalled();
      expect(result.type).toBe('detail/saveYamlThunk/fulfilled');
    });

    it('should handle HTTP error when updating', async () => {
      const error = {
        body: { message: 'Update failed' },
        message: 'Bad Request',
      };

      mockWorkflowApi.updateWorkflow.mockRejectedValue(error);

      const result = await store.dispatch(saveYamlThunk());

      expect(mockServices.notifications.toasts.addError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          title: expect.stringContaining('Failed to save workflow'),
        })
      );
      expect(result.type).toBe('detail/saveYamlThunk/rejected');
      expect(result.payload).toBe('Update failed');
    });

    it('warns with the validation errors when the workflow is saved as not valid', async () => {
      mockWorkflowApi.updateWorkflow.mockResolvedValue({
        ...validUpdateResponse,
        enabled: false,
        valid: false,
        validationErrors: ['Set exactly one of agent_ids or agent_policy_ids at steps.0.with'],
      });
      mockLoadWorkflowThunk.mockImplementation((() => async () => {}) as any);

      const result = await store.dispatch(saveYamlThunk());

      expect(mockServices.notifications.toasts.addSuccess).not.toHaveBeenCalled();
      expect(mockServices.notifications.toasts.addWarning).toHaveBeenCalledWith({
        title: 'Workflow saved with validation errors',
        text: '1 validation error. Fix it to run the workflow.',
      });
      expect(mockServices.workflowsManagement.telemetry.reportEvent).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ hasValidationErrors: true, validationErrorCount: 1 })
      );
      expect(result.type).toBe('detail/saveYamlThunk/fulfilled');
    });

    it('counts several validation errors in the warning', async () => {
      mockWorkflowApi.updateWorkflow.mockResolvedValue({
        ...validUpdateResponse,
        valid: false,
        validationErrors: ['First error', 'Second error'],
      });
      mockLoadWorkflowThunk.mockImplementation((() => async () => {}) as any);

      await store.dispatch(saveYamlThunk());

      expect(mockServices.notifications.toasts.addWarning).toHaveBeenCalledWith({
        title: 'Workflow saved with validation errors',
        text: '2 validation errors. Fix them to run the workflow.',
      });
    });

    it('saves the given YAML to the given workflow', async () => {
      mockWorkflowApi.updateWorkflow.mockResolvedValue(validUpdateResponse);
      mockLoadWorkflowThunk.mockImplementation((() => async () => {}) as any);

      await store.dispatch(
        saveYamlThunk({ id: 'test-workflow-1', yamlString: 'name: Checked\nsteps: []' })
      );

      expect(mockWorkflowApi.updateWorkflow).toHaveBeenCalledWith('test-workflow-1', {
        yaml: 'name: Checked\nsteps: []',
      });
    });

    it('saves nothing when another workflow is open', async () => {
      const result = await store.dispatch(
        saveYamlThunk({ id: 'test-workflow-a', yamlString: 'name: Checked\nsteps: []' })
      );

      expect(mockWorkflowApi.updateWorkflow).not.toHaveBeenCalled();
      expect(result.type).toBe('detail/saveYamlThunk/rejected');
    });
  });

  describe('when creating new workflow', () => {
    beforeEach(() => {
      // Set up initial state with yaml but no workflow
      store.dispatch(setYamlString('name: New Workflow\nsteps: []'));
    });

    it('should create new workflow successfully', async () => {
      mockWorkflowApi.createWorkflow.mockResolvedValue(mockWorkflow);

      const result = await store.dispatch(saveYamlThunk());

      expect(mockWorkflowApi.createWorkflow).toHaveBeenCalledWith({
        yaml: 'name: New Workflow\nsteps: []',
      });
      // On successful create, hand off the /workflows/create chat conversation
      // onto the newly-saved workflow so its detail view opens with history.
      expect(mockCarryConversationToWorkflow).toHaveBeenCalledWith('test-workflow-1');
      // Regression guard: the carry must run BEFORE navigateToApp. Dispatching
      // setWorkflow re-fires the agent-builder integration effect, and any
      // clear of the module-level create attachmentId there would race the
      // carry call and no-op the handoff.
      const carryOrder = mockCarryConversationToWorkflow.mock.invocationCallOrder[0];
      const navOrder = mockServices.application.navigateToApp.mock.invocationCallOrder[0];
      expect(carryOrder).toBeLessThan(navOrder);
      expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['workflows'] });
      expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ['workflows', undefined],
      });
      expect(mockServices.application.navigateToApp).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          path: 'test-workflow-1',
        })
      );
      expect(mockServices.notifications.toasts.addSuccess).toHaveBeenCalled();
      expect(result.type).toBe('detail/saveYamlThunk/fulfilled');
    });

    it('warns when the new workflow is saved as not valid', async () => {
      mockWorkflowApi.createWorkflow.mockResolvedValue({ ...mockWorkflow, valid: false });

      await store.dispatch(saveYamlThunk());

      expect(mockServices.notifications.toasts.addSuccess).not.toHaveBeenCalled();
      expect(mockServices.notifications.toasts.addWarning).toHaveBeenCalledWith({
        title: 'Workflow saved with validation errors',
        text: undefined,
      });
    });

    it('should handle HTTP error when creating', async () => {
      const error = {
        body: { message: 'Creation failed' },
        message: 'Bad Request',
      };

      mockWorkflowApi.createWorkflow.mockRejectedValue(error);

      const result = await store.dispatch(saveYamlThunk());

      expect(mockServices.notifications.toasts.addError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          title: expect.stringContaining('Failed to save workflow'),
        })
      );
      expect(result.type).toBe('detail/saveYamlThunk/rejected');
      expect(result.payload).toBe('Creation failed');
    });

    it('should save a remixed draft through the library and record its template origin', async () => {
      const remixedWorkflow: WorkflowDetailDto = {
        ...mockWorkflow,
        templateSlug: 'triage-alerts',
        templateVersion: '1.2.0',
        templateOrigin: 'remix',
      };
      mockWorkflowApi.createWorkflowFromTemplateRemix.mockResolvedValue(remixedWorkflow);
      store.dispatch(setRemixTemplate({ slug: 'triage-alerts', version: '1.2.0' }));

      const result = await store.dispatch(saveYamlThunk());

      expect(mockWorkflowApi.createWorkflowFromTemplateRemix).toHaveBeenCalledWith({
        yaml: 'name: New Workflow\nsteps: []',
        template: { slug: 'triage-alerts', version: '1.2.0' },
      });
      expect(mockWorkflowApi.createWorkflow).not.toHaveBeenCalled();
      expect(mockServices.workflowsManagement.telemetry.reportEvent).toHaveBeenCalledWith(
        'workflows_workflow_created',
        expect.objectContaining({
          workflowId: 'test-workflow-1',
          templateSlug: 'triage-alerts',
          templateVersion: '1.2.0',
          templateOrigin: 'remix',
        })
      );
      // The remix is consumed by the save: a later create starts from scratch.
      expect(store.getState().detail.remixTemplate).toBeUndefined();
      expect(result.type).toBe('detail/saveYamlThunk/fulfilled');
    });

    it('should not record a template origin for a plain create', async () => {
      mockWorkflowApi.createWorkflow.mockResolvedValue(mockWorkflow);

      await store.dispatch(saveYamlThunk());

      expect(mockWorkflowApi.createWorkflowFromTemplateRemix).not.toHaveBeenCalled();
      const [, createdEvent] =
        mockServices.workflowsManagement.telemetry.reportEvent.mock.calls.find(
          ([eventType]: [string]) => eventType === 'workflows_workflow_created'
        );
      expect(createdEvent).not.toHaveProperty('templateSlug');
      expect(createdEvent).not.toHaveProperty('templateOrigin');
    });
  });

  describe('sidebar restore-on-mount request', () => {
    it('requests sidebar restore when the sidebar was open at save time', async () => {
      mockIsSidebarOpen.mockReturnValue(true);
      store.dispatch(setYamlString('name: With Open Sidebar\nsteps: []'));
      mockWorkflowApi.createWorkflow.mockResolvedValue(mockWorkflow);

      await store.dispatch(saveYamlThunk());

      expect(mockRequestSidebarRestore).toHaveBeenCalledWith('test-workflow-1');
    });

    it('does NOT request restore when the sidebar was closed at save time', async () => {
      mockIsSidebarOpen.mockReturnValue(false);
      store.dispatch(setYamlString('name: Closed Sidebar\nsteps: []'));
      mockWorkflowApi.createWorkflow.mockResolvedValue(mockWorkflow);

      await store.dispatch(saveYamlThunk());

      expect(mockRequestSidebarRestore).not.toHaveBeenCalled();
    });

    it('does NOT request restore on plain updates (existing workflow)', async () => {
      // Updates don't navigate — nothing remounts, so there's nothing to restore.
      mockIsSidebarOpen.mockReturnValue(true);
      store.dispatch(setWorkflow(mockWorkflow));
      store.dispatch(setYamlString('name: Updated Workflow\nsteps: []'));
      mockWorkflowApi.updateWorkflow.mockResolvedValue(validUpdateResponse);
      mockLoadWorkflowThunk.mockImplementation(((_arg: any) => async () => {}) as any);

      await store.dispatch(saveYamlThunk());

      expect(mockRequestSidebarRestore).not.toHaveBeenCalled();
    });
  });

  describe('AI proposal handling', () => {
    it('uses the post-accept YAML returned by acceptAllActiveProposals to persist', async () => {
      // Regression: reading yamlString from Redux immediately after accepting
      // can race with the Monaco→Redux sync. The thunk must sync the returned
      // post-accept content into Redux before persisting.
      mockAcceptAllActiveProposals.mockReturnValue('name: Accepted YAML\nsteps: []');
      store.dispatch(setYamlString('name: PRE-accept — stale\nsteps: []'));
      mockWorkflowApi.createWorkflow.mockResolvedValue(mockWorkflow);

      await store.dispatch(saveYamlThunk());

      expect(mockWorkflowApi.createWorkflow).toHaveBeenCalledWith({
        yaml: 'name: Accepted YAML\nsteps: []',
      });
    });

    it('falls back to Redux yamlString when there is nothing to accept', async () => {
      mockAcceptAllActiveProposals.mockReturnValue(undefined);
      store.dispatch(setYamlString('name: From Redux\nsteps: []'));
      mockWorkflowApi.createWorkflow.mockResolvedValue(mockWorkflow);

      await store.dispatch(saveYamlThunk());

      expect(mockWorkflowApi.createWorkflow).toHaveBeenCalledWith({
        yaml: 'name: From Redux\nsteps: []',
      });
    });

    it('accepts pending AI diff decorations before persisting on update', async () => {
      store.dispatch(setWorkflow(mockWorkflow));
      store.dispatch(setYamlString('name: With Pending Diff\nsteps: []'));
      mockWorkflowApi.updateWorkflow.mockResolvedValue(validUpdateResponse);
      mockLoadWorkflowThunk.mockImplementation(((_arg: any) => {
        return async () => {};
      }) as any);

      await store.dispatch(saveYamlThunk());

      expect(mockAcceptAllActiveProposals).toHaveBeenCalled();
    });

    it('accepts pending AI diff decorations before creating a new workflow', async () => {
      store.dispatch(setYamlString('name: Brand New\nsteps: []'));
      mockWorkflowApi.createWorkflow.mockResolvedValue(mockWorkflow);

      await store.dispatch(saveYamlThunk());

      expect(mockAcceptAllActiveProposals).toHaveBeenCalled();
    });
  });

  it('should reject when no YAML content to save', async () => {
    // Set up state with empty yaml
    store.dispatch(setYamlString(''));

    const result = await store.dispatch(saveYamlThunk());

    expect(result.type).toBe('detail/saveYamlThunk/rejected');
    expect(result.payload).toBe('No YAML content to save');
  });

  it('should handle error without message', async () => {
    store.dispatch(setWorkflow(mockWorkflow));
    store.dispatch(setYamlString('name: Test Workflow\nsteps: []'));

    const error = {};
    mockWorkflowApi.updateWorkflow.mockRejectedValue(error);

    const result = await store.dispatch(saveYamlThunk());

    expect(mockServices.notifications.toasts.addError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        title: expect.stringContaining('Failed to save workflow'),
      })
    );
    expect(result.type).toBe('detail/saveYamlThunk/rejected');
    expect(result.payload).toBe('Failed to save workflow');
  });
});
