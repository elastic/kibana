/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowDetailDto } from '@kbn/workflows/types/latest';
import { createMockWorkflowApi } from '@kbn/workflows-ui/mocks';

import { selectEditedEditorType } from './selectors';
import {
  markGraphEdited,
  markYamlEdited,
  resetEditorEdits,
  seedCreateYaml,
  setWorkflow,
  setYamlString,
} from './slice';
import { loadWorkflowThunk } from './thunks/load_workflow_thunk';
import { saveYamlThunk } from './thunks/save_yaml_thunk';
import {
  workflowEventNames,
  WorkflowLifecycleEventTypes,
} from '../../../../common/lib/telemetry/events/workflows';
import { createStartServicesMock } from '../../../../mocks';
import { createMockStore } from '../__mocks__/store.mock';

jest.mock('./utils/loading_states', () => ({
  addLoadingStateReducers: jest.fn(),
  initialLoadingState: { isSavingYaml: false },
}));
jest.mock('./thunks/load_workflow_thunk');
const mockLoadWorkflowThunk = loadWorkflowThunk as jest.MockedFunction<typeof loadWorkflowThunk>;

const mockWorkflowApi = createMockWorkflowApi();
jest.mock('@kbn/workflows-ui', () => ({
  WorkflowApi: jest.fn().mockImplementation(() => mockWorkflowApi),
}));
jest.mock('../../../../shared/lib/query_client', () => ({
  queryClient: { invalidateQueries: jest.fn() },
}));
jest.mock('../../../../features/ai_integration', () => ({
  acceptAllActiveProposals: jest.fn(),
  carryConversationToWorkflow: jest.fn(),
  isSidebarOpen: jest.fn().mockReturnValue(false),
  requestSidebarRestore: jest.fn(),
}));

const workflow: WorkflowDetailDto = {
  id: 'wf-1',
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

const createStoreWithTelemetry = () => {
  const reportEvent = jest.fn();
  const services = createStartServicesMock();
  services.workflowsManagement = { ...services.workflowsManagement, telemetry: { reportEvent } };
  return { store: createMockStore(services), reportEvent };
};

describe('editor type of the edits', () => {
  describe('selectEditedEditorType', () => {
    it('is undefined while nothing was edited', () => {
      const { store } = createStoreWithTelemetry();
      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });

    it('is visual after a canvas edit only', () => {
      const { store } = createStoreWithTelemetry();
      store.dispatch(markGraphEdited());
      expect(selectEditedEditorType(store.getState())).toBe('visual');
    });

    it('is yaml after a YAML editor edit only', () => {
      const { store } = createStoreWithTelemetry();
      store.dispatch(markYamlEdited());
      expect(selectEditedEditorType(store.getState())).toBe('yaml');
    });

    it('is both after edits in each editor', () => {
      const { store } = createStoreWithTelemetry();
      store.dispatch(markGraphEdited());
      store.dispatch(markYamlEdited());
      expect(selectEditedEditorType(store.getState())).toBe('both');
    });

    it('is cleared by resetEditorEdits', () => {
      const { store } = createStoreWithTelemetry();
      store.dispatch(markGraphEdited());
      store.dispatch(markYamlEdited());
      store.dispatch(resetEditorEdits());
      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });

    it('is not touched by setting the YAML string, which the loader and the graph also do', () => {
      const { store } = createStoreWithTelemetry();
      store.dispatch(setYamlString('name: x\nsteps: []'));
      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });

    it('is cleared when another workflow is opened', () => {
      const { store } = createStoreWithTelemetry();
      store.dispatch(setWorkflow(workflow));
      store.dispatch(markGraphEdited());
      store.dispatch(setWorkflow({ ...workflow, id: 'wf-2' }));
      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });

    it('is kept when the same workflow is set again', () => {
      const { store } = createStoreWithTelemetry();
      store.dispatch(setWorkflow(workflow));
      store.dispatch(markGraphEdited());
      store.dispatch(setWorkflow({ ...workflow, name: 'Renamed' }));
      expect(selectEditedEditorType(store.getState())).toBe('visual');
    });

    it('is cleared when a create draft is seeded', () => {
      const { store } = createStoreWithTelemetry();
      store.dispatch(markYamlEdited());
      store.dispatch(seedCreateYaml('name: x\nsteps: []'));
      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });
  });

  describe('saveYamlThunk', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockLoadWorkflowThunk.mockImplementation((() => async () => undefined) as never);
    });

    const updatedEvent = (reportEvent: jest.Mock) =>
      reportEvent.mock.calls.find(
        ([type]) => type === WorkflowLifecycleEventTypes.WorkflowUpdated
      )?.[1];

    it('reports editorType visual on an update after canvas edits, then starts a new session', async () => {
      const { store, reportEvent } = createStoreWithTelemetry();
      mockWorkflowApi.updateWorkflow.mockResolvedValue(undefined as never);
      store.dispatch(setWorkflow(workflow));
      store.dispatch(setYamlString('name: Updated\nsteps: []'));
      store.dispatch(markGraphEdited());

      await store.dispatch(saveYamlThunk());

      expect(updatedEvent(reportEvent)).toEqual(
        expect.objectContaining({
          eventName: workflowEventNames[WorkflowLifecycleEventTypes.WorkflowUpdated],
          editorType: 'visual',
        })
      );
      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });

    it('reports editorType both after edits in each editor', async () => {
      const { store, reportEvent } = createStoreWithTelemetry();
      mockWorkflowApi.updateWorkflow.mockResolvedValue(undefined as never);
      store.dispatch(setWorkflow(workflow));
      store.dispatch(setYamlString('name: Updated\nsteps: []'));
      store.dispatch(markGraphEdited());
      store.dispatch(markYamlEdited());

      await store.dispatch(saveYamlThunk());

      expect(updatedEvent(reportEvent)).toEqual(expect.objectContaining({ editorType: 'both' }));
    });

    it('reports editorType yaml when no editor edited the workflow', async () => {
      const { store, reportEvent } = createStoreWithTelemetry();
      mockWorkflowApi.updateWorkflow.mockResolvedValue(undefined as never);
      store.dispatch(setWorkflow(workflow));
      store.dispatch(setYamlString('name: Updated\nsteps: []'));

      await store.dispatch(saveYamlThunk());

      expect(updatedEvent(reportEvent)).toEqual(expect.objectContaining({ editorType: 'yaml' }));
    });

    it('reports editorType on a create', async () => {
      const { store, reportEvent } = createStoreWithTelemetry();
      mockWorkflowApi.createWorkflow.mockResolvedValue(workflow);
      store.dispatch(setYamlString('name: New\nsteps: []'));
      store.dispatch(markGraphEdited());

      await store.dispatch(saveYamlThunk());

      const created = reportEvent.mock.calls.find(
        ([type]) => type === WorkflowLifecycleEventTypes.WorkflowCreated
      )?.[1];
      expect(created).toEqual(expect.objectContaining({ editorType: 'visual' }));
      expect(selectEditedEditorType(store.getState())).toBeUndefined();
    });

    it('keeps the edits when the save fails, and still reports them', async () => {
      const { store, reportEvent } = createStoreWithTelemetry();
      mockWorkflowApi.updateWorkflow.mockRejectedValue(new Error('boom'));
      store.dispatch(setWorkflow(workflow));
      store.dispatch(setYamlString('name: Updated\nsteps: []'));
      store.dispatch(markYamlEdited());

      await store.dispatch(saveYamlThunk());

      expect(updatedEvent(reportEvent)).toEqual(
        expect.objectContaining({ editorType: 'yaml', result: 'failed' })
      );
      expect(selectEditedEditorType(store.getState())).toBe('yaml');
    });

    it('keeps an edit made while the save is in flight for the next save', async () => {
      const { store, reportEvent } = createStoreWithTelemetry();
      mockWorkflowApi.updateWorkflow.mockImplementation((async () => {
        store.dispatch(markGraphEdited());
      }) as never);
      store.dispatch(setWorkflow(workflow));
      store.dispatch(setYamlString('name: Updated\nsteps: []'));
      store.dispatch(markYamlEdited());

      await store.dispatch(saveYamlThunk());

      expect(updatedEvent(reportEvent)).toEqual(expect.objectContaining({ editorType: 'yaml' }));
      expect(selectEditedEditorType(store.getState())).toBe('visual');
    });

    it('gives back the edits of a failed save without losing the ones made meanwhile', async () => {
      const { store } = createStoreWithTelemetry();
      mockWorkflowApi.updateWorkflow.mockImplementation((async () => {
        store.dispatch(markGraphEdited());
        throw new Error('boom');
      }) as never);
      store.dispatch(setWorkflow(workflow));
      store.dispatch(setYamlString('name: Updated\nsteps: []'));
      store.dispatch(markYamlEdited());

      await store.dispatch(saveYamlThunk());

      expect(selectEditedEditorType(store.getState())).toBe('both');
    });
  });
});
