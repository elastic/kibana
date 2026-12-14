/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowDetailDto } from '@kbn/workflows';
import {
  selectBreakpoints,
  selectConnectorFlyoutRequestId,
  selectLastCreatedConnector,
  selectTestModalStayInEditor,
  selectTestStepModalOpenStepId,
  selectTestStepModalStayInEditor,
  selectTreeRuns,
} from './selectors';
import {
  addTreeRun,
  clearCreatedConnector,
  closeConnectorFlyout,
  connectorCreated,
  openCreateConnectorFlyout,
  openTestModalInEditor,
  openTestStepModalInEditor,
  seedCreateYaml,
  setIsTestModalOpen,
  setTestStepModalOpenStepId,
  setWorkflow,
  toggleBreakpoint,
} from './slice';
import { createMockStore } from '../__mocks__/store.mock';

const workflowWithId = (id: string) => ({ id, yaml: 'name: x\nsteps: []\n' }) as WorkflowDetailDto;

describe('reference tree runs', () => {
  it('records runs newest last and dedupes by execution id', () => {
    const store = createMockStore();
    store.dispatch(addTreeRun({ executionId: 'a', stepId: 'step_1' }));
    store.dispatch(addTreeRun({ executionId: 'b' }));
    store.dispatch(addTreeRun({ executionId: 'a', stepId: 'step_1' }));

    expect(selectTreeRuns(store.getState())).toEqual([
      { executionId: 'b' },
      { executionId: 'a', stepId: 'step_1' },
    ]);
  });

  it('keeps only the 10 newest runs', () => {
    const store = createMockStore();
    for (let index = 0; index < 12; index++) {
      store.dispatch(addTreeRun({ executionId: `run-${index}` }));
    }

    const runs = selectTreeRuns(store.getState());
    expect(runs).toHaveLength(10);
    expect(runs[0].executionId).toBe('run-2');
    expect(runs[9].executionId).toBe('run-11');
  });

  it('forgets the runs when a different workflow is loaded, not when the same one reloads', () => {
    const store = createMockStore();
    store.dispatch(setWorkflow(workflowWithId('wf-1')));
    store.dispatch(addTreeRun({ executionId: 'a' }));

    store.dispatch(setWorkflow(workflowWithId('wf-1')));
    expect(selectTreeRuns(store.getState())).toHaveLength(1);

    store.dispatch(setWorkflow(workflowWithId('wf-2')));
    expect(selectTreeRuns(store.getState())).toEqual([]);
  });

  it('forgets the runs and the breakpoints of a saved workflow when a new one is created', () => {
    const store = createMockStore();
    store.dispatch(setWorkflow(workflowWithId('wf-1')));
    store.dispatch(addTreeRun({ executionId: 'a', stepId: 'step_1' }));
    store.dispatch(toggleBreakpoint('step_1'));

    store.dispatch(seedCreateYaml('name: new\nsteps: []\n'));

    expect(selectTreeRuns(store.getState())).toEqual([]);
    expect(selectBreakpoints(store.getState())).toEqual([]);
  });
});

describe('stay-in-editor modal flags', () => {
  it('opens the Test step modal in-editor and resets the flag when it is opened or closed normally', () => {
    const store = createMockStore();

    store.dispatch(openTestStepModalInEditor('step_1'));
    expect(selectTestStepModalOpenStepId(store.getState())).toBe('step_1');
    expect(selectTestStepModalStayInEditor(store.getState())).toBe(true);

    store.dispatch(setTestStepModalOpenStepId(undefined));
    expect(selectTestStepModalStayInEditor(store.getState())).toBe(false);

    store.dispatch(openTestStepModalInEditor('step_1'));
    store.dispatch(setTestStepModalOpenStepId('step_2'));
    expect(selectTestStepModalStayInEditor(store.getState())).toBe(false);
  });

  it('opens the Test workflow modal in-editor and resets the flag when it is opened or closed normally', () => {
    const store = createMockStore();

    store.dispatch(openTestModalInEditor());
    expect(store.getState().detail.isTestModalOpen).toBe(true);
    expect(selectTestModalStayInEditor(store.getState())).toBe(true);

    store.dispatch(setIsTestModalOpen(false));
    expect(selectTestModalStayInEditor(store.getState())).toBe(false);

    store.dispatch(openTestModalInEditor());
    store.dispatch(setIsTestModalOpen(true));
    expect(selectTestModalStayInEditor(store.getState())).toBe(false);
  });
});

describe('connector created for a form field', () => {
  it('keeps the request id while the flyout is open and drops it when it closes', () => {
    const store = createMockStore();
    store.dispatch(openCreateConnectorFlyout({ connectorType: '.slack', requestId: 'field-1' }));
    expect(selectConnectorFlyoutRequestId(store.getState())).toBe('field-1');

    store.dispatch(closeConnectorFlyout());
    expect(selectConnectorFlyoutRequestId(store.getState())).toBeUndefined();
  });

  it('keeps the created connector after the flyout closes, until it is cleared', () => {
    const store = createMockStore();
    store.dispatch(openCreateConnectorFlyout({ connectorType: '.slack', requestId: 'field-1' }));
    store.dispatch(connectorCreated({ requestId: 'field-1', id: 'abc' }));
    store.dispatch(closeConnectorFlyout());

    expect(selectLastCreatedConnector(store.getState())).toEqual({
      requestId: 'field-1',
      id: 'abc',
    });

    store.dispatch(clearCreatedConnector());
    expect(selectLastCreatedConnector(store.getState())).toBeUndefined();
  });
});
