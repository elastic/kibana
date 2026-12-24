/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, useHistory } from 'react-router-dom';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { ExecutionStatus, ExecutionType } from '@kbn/workflows';
import { WORKFLOW_RUN_NAME_FILTER_MAX_LENGTH } from '@kbn/workflows/common/constants';
import { useWorkflowUrlState } from './use_workflow_url_state';
import { getStoredEditorView, getStoredGraphDirection } from '../lib/workflow_editor_preferences';

type InitialEntries = React.ComponentProps<typeof MemoryRouter>['initialEntries'];

const createWrapper = (
  initialEntries: InitialEntries = ['/'],
  { experimentalFeatures = false }: { experimentalFeatures?: boolean } = {}
) => {
  // The setting says whether the visual editor is the default view.
  const services = { settings: { client: { get: () => experimentalFeatures } } };
  const Wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(
      KibanaContextProvider,
      { services },
      React.createElement(MemoryRouter, { initialEntries }, children)
    );
  return Wrapper;
};

describe('useWorkflowUrlState', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('should return default state when no query params are present', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(),
    });

    expect(result.current.activeTab).toBe('workflow');
    expect(result.current.editorView).toBe('yaml');
    expect(result.current.graphDirection).toBe('TB');
    expect(result.current.selectedExecutionId).toBeUndefined();
    expect(result.current.selectedStepExecutionId).toBeUndefined();
    expect(result.current.selectedStepId).toBeUndefined();
    expect(result.current.shouldAutoResume).toBe(false);
    expect(result.current.executionListFilters).toEqual({
      statuses: [],
      executionTypes: [],
      executedBy: [],
    });
    expect(result.current.lastViewedExecutionId).toBeUndefined();
  });

  it('defaults to the visual editor when the experimental features are on', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/'], { experimentalFeatures: true }),
    });

    expect(result.current.editorView).toBe('graph');
  });

  it('opens the graph for view=graph even with the experimental features off', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?view=graph']),
    });

    expect(result.current.editorView).toBe('graph');
  });

  it('should parse view=yaml and direction=LR from URL', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?view=yaml&direction=LR']),
    });

    expect(result.current.editorView).toBe('yaml');
    expect(result.current.graphDirection).toBe('LR');
  });

  it('should update URL when setEditorView is called', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?stepId=my-step']),
    });

    act(() => {
      result.current.setEditorView('yaml');
    });

    expect(result.current.editorView).toBe('yaml');
    expect(result.current.selectedStepId).toBeUndefined();
  });

  it('should omit view from URL when setEditorView is graph', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?view=yaml']),
    });

    act(() => {
      result.current.setEditorView('graph');
    });

    expect(result.current.editorView).toBe('graph');
  });

  it('should update URL when setGraphDirection is called', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?view=yaml']),
    });

    act(() => {
      result.current.setGraphDirection('LR');
    });

    expect(result.current.graphDirection).toBe('LR');
  });

  it('should omit direction from URL when setGraphDirection is TB', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?direction=LR']),
    });

    act(() => {
      result.current.setGraphDirection('TB');
    });

    expect(result.current.graphDirection).toBe('TB');
  });

  it('should parse tab from URL', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?tab=executions']),
    });

    expect(result.current.activeTab).toBe('executions');
  });

  it('parses execution list filters and the last viewed row from the URL', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper([
        '/?executionStatuses=completed&executionStatuses=not-a-status&executionTypes=production&executedBy=user-1&ranAsProfileUid=u_alice&runAsMode=owner&lastViewedExecutionId=exec-1',
      ]),
    });

    expect(result.current.executionListFilters).toEqual({
      statuses: [ExecutionStatus.COMPLETED],
      executionTypes: [ExecutionType.PRODUCTION],
      executedBy: ['user-1'],
      ranAsProfileUid: 'u_alice',
      runAsMode: 'owner',
    });
    expect(result.current.lastViewedExecutionId).toBe('exec-1');
  });

  it('ignores invalid run modes and unbounded identity filters', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper([`/?runAsMode=invalid&ranAsServiceAccountId=${'x'.repeat(1025)}`]),
    });
    expect(result.current.executionListFilters.runAsMode).toBeUndefined();
    expect(result.current.executionListFilters.ranAsServiceAccountId).toBeUndefined();
  });

  it('omits empty execution list filters from the URL', () => {
    const { result } = renderHook(
      () => ({ urlState: useWorkflowUrlState(), history: useHistory() }),
      {
        wrapper: createWrapper([
          '/?executionStatuses=completed&executionTypes=test&executedBy=user-1&lastViewedExecutionId=exec-1',
        ]),
      }
    );

    act(() => {
      result.current.urlState.updateUrlState({
        executionStatuses: [],
        executionTypes: [],
        executedBy: [],
        lastViewedExecutionId: undefined,
      });
    });

    expect(result.current.urlState.executionListFilters).toEqual({
      statuses: [],
      executionTypes: [],
      executedBy: [],
    });
    expect(result.current.urlState.lastViewedExecutionId).toBeUndefined();
    expect(result.current.history.location.search).not.toContain('executionStatuses');
    expect(result.current.history.location.search).not.toContain('lastViewedExecutionId');
  });

  it('preserves execution name characters in the URL and removes the cleared filter', () => {
    const { result } = renderHook(
      () => ({ urlState: useWorkflowUrlState(), history: useHistory() }),
      { wrapper: createWrapper() }
    );
    const runName = 'Deploy A & B + #1 ';

    act(() => result.current.urlState.updateUrlState({ runName }));

    expect(result.current.urlState.executionListFilters.runName).toBe(runName);
    expect(new URLSearchParams(result.current.history.location.search).get('runName')).toBe(
      runName
    );

    act(() => result.current.urlState.updateUrlState({ runName: undefined }));

    expect(result.current.urlState.executionListFilters.runName).toBeUndefined();
    expect(result.current.history.location.search).not.toContain('runName');
  });

  it('ignores execution name filters over the length limit', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper([`/?runName=${'a'.repeat(WORKFLOW_RUN_NAME_FILTER_MAX_LENGTH + 1)}`]),
    });

    expect(result.current.executionListFilters.runName).toBeUndefined();
  });

  it('keeps the last viewed execution when the selected execution is cleared', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?executionId=exec-1&lastViewedExecutionId=exec-1']),
    });

    act(() => {
      result.current.setSelectedExecution(null);
    });

    expect(result.current.selectedExecutionId).toBeUndefined();
    expect(result.current.lastViewedExecutionId).toBe('exec-1');
  });

  it('should parse executionId from URL', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?executionId=exec-1']),
    });

    expect(result.current.selectedExecutionId).toBe('exec-1');
  });

  it('should parse stepExecutionId and stepId from URL', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?stepExecutionId=step-exec-1&stepId=my-step']),
    });

    expect(result.current.selectedStepExecutionId).toBe('step-exec-1');
    expect(result.current.selectedStepId).toBe('my-step');
  });

  it('should parse resume=true from URL', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?resume=true']),
    });

    expect(result.current.shouldAutoResume).toBe(true);
  });

  it('should treat resume as false when not "true"', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?resume=false']),
    });

    expect(result.current.shouldAutoResume).toBe(false);
  });

  it('should parse replayExecutionId from URL', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?replayExecutionId=exec-1']),
    });

    expect(result.current.replayExecutionId).toBe('exec-1');
    expect(result.current.replayIsTestRun).toBe(false);
  });

  it('should parse replayIsTestRun from URL', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?replayExecutionId=exec-1&replayIsTestRun=true']),
    });

    expect(result.current.replayExecutionId).toBe('exec-1');
    expect(result.current.replayIsTestRun).toBe(true);
  });

  it('should update URL when setActiveTab is called', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper([
        '/?tab=workflow&executionId=exec-1&stepExecutionId=step-1&stepId=s1',
      ]),
    });

    act(() => {
      result.current.setActiveTab('executions');
    });

    expect(result.current.activeTab).toBe('executions');
    // setActiveTab clears execution-related params
    expect(result.current.selectedExecutionId).toBeUndefined();
    expect(result.current.selectedStepExecutionId).toBeUndefined();
    expect(result.current.selectedStepId).toBeUndefined();
  });

  it('should update URL when setSelectedExecution is called', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?tab=executions']),
    });

    act(() => {
      result.current.setSelectedExecution('exec-42');
    });

    expect(result.current.selectedExecutionId).toBe('exec-42');
  });

  it('should clear execution when setSelectedExecution is called with null', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?executionId=exec-1']),
    });

    act(() => {
      result.current.setSelectedExecution(null);
    });

    expect(result.current.selectedExecutionId).toBeUndefined();
  });

  it('should update URL when setSelectedStepExecution is called', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?tab=executions']),
    });

    act(() => {
      result.current.setSelectedStepExecution('step-exec-7');
    });

    expect(result.current.selectedStepExecutionId).toBe('step-exec-7');
  });

  it('should update URL when setSelectedStep is called', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?tab=executions']),
    });

    act(() => {
      result.current.setSelectedStep('my-step');
    });

    expect(result.current.selectedStepId).toBe('my-step');
  });

  it('should clear resume param when clearResumeParam is called', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?resume=true&tab=workflow']),
    });

    expect(result.current.shouldAutoResume).toBe(true);

    act(() => {
      result.current.clearResumeParam();
    });

    expect(result.current.shouldAutoResume).toBe(false);
  });

  it('should clear replayExecutionId when clearReplayExecutionId is called', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?replayExecutionId=exec-1&replayIsTestRun=true']),
    });

    act(() => {
      result.current.clearReplayExecutionId();
    });

    expect(result.current.replayExecutionId).toBeUndefined();
    expect(result.current.replayIsTestRun).toBe(false);
  });

  it('should support updateUrlState for arbitrary updates', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(),
    });

    act(() => {
      result.current.updateUrlState({
        tab: 'executions',
        executionId: 'exec-99',
      });
    });

    expect(result.current.activeTab).toBe('executions');
    expect(result.current.selectedExecutionId).toBe('exec-99');
  });

  it('should apply sequential URL updates in one tick without stale search', () => {
    const { result } = renderHook(() => useWorkflowUrlState(), {
      wrapper: createWrapper(['/?tab=executions&executionId=exec-1']),
    });

    act(() => {
      result.current.setActiveTab('workflow');
      result.current.setSelectedExecution(null);
    });

    expect(result.current.activeTab).toBe('workflow');
    expect(result.current.selectedExecutionId).toBeUndefined();
  });

  describe('localStorage persistence', () => {
    it('falls back to stored editorView when no URL param is present', () => {
      localStorage.setItem('workflowsUi.editor.view', '"graph"');

      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(),
      });

      expect(result.current.editorView).toBe('graph');
    });

    it('falls back to stored graphDirection when no URL param is present', () => {
      localStorage.setItem('workflowsUi.graph.direction', '"LR"');

      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(),
      });

      expect(result.current.graphDirection).toBe('LR');
    });

    it('stored editorView takes priority over URL param', () => {
      localStorage.setItem('workflowsUi.editor.view', '"graph"');

      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(['/?view=yaml']),
      });

      expect(result.current.editorView).toBe('graph');
    });

    it('stored graphDirection takes priority over URL param', () => {
      localStorage.setItem('workflowsUi.graph.direction', '"LR"');

      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(['/?direction=TB']),
      });

      expect(result.current.graphDirection).toBe('LR');
    });

    it('falls back to URL param for editorView when localStorage is not set', () => {
      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(['/?view=graph']),
      });

      expect(result.current.editorView).toBe('graph');
    });

    it('falls back to URL param for graphDirection when localStorage is not set', () => {
      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(['/?direction=LR']),
      });

      expect(result.current.graphDirection).toBe('LR');
    });

    it('setEditorView persists to localStorage', () => {
      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(),
      });

      act(() => {
        result.current.setEditorView('graph');
      });

      expect(getStoredEditorView()).toBe('graph');
    });

    it('setEditorView persists default yaml to localStorage', () => {
      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(['/?view=graph']),
      });

      act(() => {
        result.current.setEditorView('yaml');
      });

      expect(getStoredEditorView()).toBe('yaml');
    });

    it('setGraphDirection persists to localStorage', () => {
      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(),
      });

      act(() => {
        result.current.setGraphDirection('LR');
      });

      expect(getStoredGraphDirection()).toBe('LR');
    });

    it('setGraphDirection persists default TB to localStorage', () => {
      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(['/?direction=LR']),
      });

      act(() => {
        result.current.setGraphDirection('TB');
      });

      expect(getStoredGraphDirection()).toBe('TB');
    });

    it('ignores a garbage stored editorView and falls back to default', () => {
      localStorage.setItem('workflowsUi.editor.view', '"invalid"');

      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(),
      });

      expect(result.current.editorView).toBe('yaml');
    });

    it('ignores a garbage stored graphDirection and falls back to default', () => {
      localStorage.setItem('workflowsUi.graph.direction', '"XY"');

      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(),
      });

      expect(result.current.graphDirection).toBe('TB');
    });
  });
  describe('switching to the default view while another one is stored', () => {
    // The default view is never written to the URL, so these switches leave the URL as it was:
    // the shown view must follow the stored preference, not only a change of the URL.
    it('shows the graph again after YAML was left stored (default view: graph)', () => {
      localStorage.setItem('workflowsUi.editor.view', '"yaml"');
      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(['/'], { experimentalFeatures: true }),
      });
      expect(result.current.editorView).toBe('yaml');

      act(() => {
        result.current.setEditorView('graph');
      });

      expect(result.current.editorView).toBe('graph');
    });

    it('shows YAML again after the graph was left stored (default view: YAML)', () => {
      localStorage.setItem('workflowsUi.editor.view', '"graph"');
      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(['/'], { experimentalFeatures: false }),
      });
      expect(result.current.editorView).toBe('graph');

      act(() => {
        result.current.setEditorView('yaml');
      });

      expect(result.current.editorView).toBe('yaml');
    });

    it('switches when the URL already names the requested view', () => {
      // The stored graph wins over `?view=yaml`; asking for YAML leaves the URL as it was.
      localStorage.setItem('workflowsUi.editor.view', '"graph"');
      const { result } = renderHook(() => useWorkflowUrlState(), {
        wrapper: createWrapper(['/?view=yaml'], { experimentalFeatures: true }),
      });
      expect(result.current.editorView).toBe('graph');

      act(() => {
        result.current.setEditorView('yaml');
      });

      expect(result.current.editorView).toBe('yaml');
    });

    it('updates every consumer of the hook, not only the one that switched', () => {
      localStorage.setItem('workflowsUi.editor.view', '"yaml"');
      const { result } = renderHook(
        () => ({ switcher: useWorkflowUrlState(), reader: useWorkflowUrlState() }),
        { wrapper: createWrapper(['/'], { experimentalFeatures: true }) }
      );

      act(() => {
        result.current.switcher.setEditorView('graph');
      });

      expect(result.current.reader.editorView).toBe('graph');
    });
  });

  describe('the view in the URL', () => {
    const renderWithSearch = (experimentalFeatures: boolean) =>
      renderHook(() => ({ urlState: useWorkflowUrlState(), history: useHistory() }), {
        wrapper: createWrapper(['/'], { experimentalFeatures }),
      });

    it.each(['yaml', 'graph'] as const)(
      'writes the %s view with the experimental features off, as it always did',
      (view) => {
        const { result } = renderWithSearch(false);

        act(() => {
          result.current.urlState.setEditorView(view);
        });

        expect(result.current.history.location.search).toBe(`?view=${view}`);
      }
    );

    it('leaves the default view out with the experimental features on', () => {
      const { result } = renderWithSearch(true);

      act(() => {
        result.current.urlState.setEditorView('yaml');
      });
      expect(result.current.history.location.search).toBe('?view=yaml');

      act(() => {
        result.current.urlState.setEditorView('graph');
      });
      expect(result.current.history.location.search).toBe('');
    });
  });

  describe('browser history', () => {
    const renderWithHistory = (initialEntries: InitialEntries) =>
      renderHook(() => ({ urlState: useWorkflowUrlState(), history: useHistory() }), {
        wrapper: createWrapper(initialEntries),
      });

    it('pushes an entry per explicit step selection so Back returns to the previous step', () => {
      const { result } = renderWithHistory(['/?executionId=exec-1']);

      act(() => {
        result.current.urlState.setSelectedStepExecution('step-a');
      });
      act(() => {
        result.current.urlState.setSelectedStepExecution('step-b');
      });

      expect(result.current.urlState.selectedStepExecutionId).toBe('step-b');

      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.urlState.selectedStepExecutionId).toBe('step-a');

      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.urlState.selectedStepExecutionId).toBeUndefined();
    });

    it('pushes an entry when the step selection is cleared', () => {
      const { result } = renderWithHistory(['/?executionId=exec-1&stepExecutionId=step-a']);

      act(() => {
        result.current.urlState.setSelectedStepExecution(null);
      });

      expect(result.current.urlState.selectedStepExecutionId).toBeUndefined();

      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.urlState.selectedStepExecutionId).toBe('step-a');
    });

    it('pushes an entry when an execution is selected', () => {
      const { result } = renderWithHistory(['/?tab=executions']);

      act(() => {
        result.current.urlState.setSelectedExecution('exec-1');
      });
      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.urlState.selectedExecutionId).toBeUndefined();
    });

    it('replaces the entry when a graph step is selected so Back leaves the page', () => {
      const { result } = renderWithHistory(['/?view=graph']);

      act(() => {
        result.current.urlState.setSelectedStep('step-a');
      });
      act(() => {
        result.current.urlState.setSelectedStep('step-b');
      });

      expect(result.current.urlState.selectedStepId).toBe('step-b');
      expect(result.current.history.length).toBe(1);
    });

    it('drops every entry a run added when a filter change closes it after step selections', () => {
      const { result } = renderWithHistory(['/?tab=executions']);

      act(() => {
        result.current.urlState.setSelectedExecution('exec-1');
      });
      act(() => {
        result.current.urlState.setSelectedStepExecution('step-a');
      });
      act(() => {
        result.current.urlState.setSelectedStepExecution('step-b');
      });
      act(() => {
        result.current.urlState.setSelectedExecution(null, { replace: true });
      });

      expect(result.current.urlState.selectedExecutionId).toBeUndefined();
      // The entry before the run, then the closed state: no run entry left, none ahead.
      expect(result.current.history.length).toBe(2);

      act(() => {
        result.current.history.goForward();
      });

      expect(result.current.urlState.selectedExecutionId).toBeUndefined();

      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.urlState.selectedExecutionId).toBeUndefined();
      expect(result.current.urlState.selectedStepExecutionId).toBeUndefined();
    });

    it('drops the step entries of a deep-linked run when it is closed with replace', () => {
      const { result } = renderWithHistory(['/?executionId=exec-1']);

      act(() => {
        result.current.urlState.setSelectedStepExecution('step-a');
      });
      act(() => {
        result.current.urlState.setSelectedExecution(null, { replace: true });
      });
      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.urlState.selectedExecutionId).toBeUndefined();
    });

    it('keeps the same history state object when a URL update does not change the run entry', () => {
      const entryState = { fromList: true };
      const { result } = renderWithHistory([{ pathname: '/', search: '', state: entryState }]);

      act(() => {
        result.current.urlState.setGraphDirection('LR');
      });

      expect(result.current.history.location.state).toBe(entryState);
    });

    it('does not add history state to entries outside a run', () => {
      const { result } = renderWithHistory(['/']);

      act(() => {
        result.current.urlState.setActiveTab('executions');
      });

      expect(result.current.history.location.state).toBeUndefined();
    });

    it('keeps other history state on entries it pushes', () => {
      const { result } = renderWithHistory([
        { pathname: '/', search: '?tab=executions', state: { fromList: true } },
      ]);

      act(() => {
        result.current.urlState.setSelectedExecution('exec-1');
      });

      expect(result.current.history.location.state).toEqual(
        expect.objectContaining({ fromList: true })
      );
    });

    // Iteration and case-branch ids embed author-controlled step names and case matches.
    it.each([
      ['a foreach iteration of a step named with &', 'foreach-iteration:loop&x:0'],
      ['a switch case matching R&D', 'enter-case-branch:case_R&D:0:completed'],
      ['#', 'foreach-iteration:a#b:0'],
      ['%', 'foreach-iteration:100%:0'],
      ['+', 'foreach-iteration:a+b:0'],
      ['=', 'foreach-iteration:k=v:0'],
      ['a space', 'foreach-iteration:with space:0'],
    ])('keeps the step selection intact for %s, including after a reload', (_label, id) => {
      const { result } = renderWithHistory(['/?executionId=exec-1']);

      act(() => {
        result.current.urlState.setSelectedStepExecution(id);
      });

      expect(result.current.urlState.selectedStepExecutionId).toBe(id);
      const params = new URLSearchParams(result.current.history.location.search);
      expect(params.get('stepExecutionId')).toBe(id);
      expect([...params.keys()].sort()).toEqual(['executionId', 'stepExecutionId']);

      // A reload or a shared link starts from the written URL alone.
      const { result: reloaded } = renderWithHistory([result.current.history.location.search]);
      expect(reloaded.current.urlState.selectedStepExecutionId).toBe(id);
    });

    it('replaces the entry when a selection is normalised with replace', () => {
      const { result } = renderWithHistory(['/?executionId=exec-1']);

      act(() => {
        result.current.urlState.setSelectedStepExecution('trigger', { replace: true });
      });

      expect(result.current.urlState.selectedStepExecutionId).toBe('trigger');

      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.urlState.selectedStepExecutionId).toBe('trigger');
    });

    it('replaces the entry when clearing replayExecutionId so Back does not restore it', () => {
      const { result } = renderWithHistory(['/?replayExecutionId=exec-1']);

      act(() => {
        result.current.urlState.clearReplayExecutionId();
      });
      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.urlState.replayExecutionId).toBeUndefined();
    });

    it('replaces the entry when clearing the resume param so Back does not restore it', () => {
      const { result } = renderWithHistory(['/?resume=true']);

      act(() => {
        result.current.urlState.clearResumeParam();
      });
      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.urlState.shouldAutoResume).toBe(false);
    });

    it('replaces the entry when the editor view changes', () => {
      const { result } = renderWithHistory(['/?view=yaml']);

      act(() => {
        result.current.urlState.setEditorView('graph');
      });
      act(() => {
        result.current.history.goBack();
      });

      expect(result.current.history.length).toBe(1);
    });
  });
});
