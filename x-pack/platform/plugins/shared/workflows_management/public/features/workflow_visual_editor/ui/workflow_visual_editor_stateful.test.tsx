/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { WorkflowGraphEditActions } from '@kbn/workflows-ui';
import { WorkflowVisualEditorStateful } from './workflow_visual_editor_stateful';
import {
  workflowEventNames,
  WorkflowVisualEditorEventTypes,
} from '../../../common/lib/telemetry/events/workflows';
import { WorkflowsBaseTelemetry } from '../../../common/service/telemetry';
import { createMockStore } from '../../../entities/workflows/store/__mocks__/store.mock';
import {
  selectEditedEditorType,
  selectYamlString,
} from '../../../entities/workflows/store/workflow_detail/selectors';
import {
  applyYamlEdit,
  setHasYamlSchemaValidationErrors,
  setYamlString,
} from '../../../entities/workflows/store/workflow_detail/slice';
import { createStartServicesMock } from '../../../mocks';
import { TestProvider } from '../../../shared/mocks/test_providers';
import type { ActionOption } from '../../actions_menu_popover/types';

/** What the mocked canvas was last rendered with: the props the shell hands the real one. */
const mockCanvas: {
  props:
    | {
        edit?: WorkflowGraphEditActions;
        flashNodeId?: string;
        canRunSteps?: boolean;
        transformed?: { nodeRefs: Record<string, { kind: string; triggerIndex?: number }> };
        onStepSelect?: (id: string | undefined) => void;
      }
    | undefined;
  renders: number;
} = { props: undefined, renders: 0 };

const mockCapabilities = { canUpdateWorkflow: true };
jest.mock('@kbn/workflows-ui', () => ({
  ...jest.requireActual('@kbn/workflows-ui'),
  useWorkflowsCapabilities: () => ({
    canUpdateWorkflow: mockCapabilities.canUpdateWorkflow,
    canExecuteWorkflow: true,
  }),
  WorkflowGraphCanvasWithoutProvider: (props: object) => {
    mockCanvas.props = props;
    mockCanvas.renders += 1;
    return <div data-test-subj="mockCanvas" />;
  },
}));
const mockExperimentalFeatures = { enabled: true };
jest.mock('../../../hooks/use_workflows_experimental_ui_setting', () => ({
  useWorkflowsExperimentalUiSetting: () => mockExperimentalFeatures.enabled,
}));
jest.mock('../../../hooks/use_workflow_editor_read_only', () => ({
  useWorkflowEditorReadOnly: () => false,
}));
/** The selection the URL would hold: tests change it, and the editor re-renders like on a navigation. */
const mockUrlState: {
  selectedStepId: string | undefined;
  editorView: 'graph' | 'yaml';
  listeners: Set<() => void>;
} = {
  selectedStepId: undefined,
  editorView: 'graph',
  listeners: new Set(),
};
jest.mock('../../../hooks/use_workflow_url_state', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  const setSelectedStep = (id: string | null) => {
    mockUrlState.selectedStepId = id ?? undefined;
    mockUrlState.listeners.forEach((listener) => listener());
  };
  const setEditorView = jest.fn();
  const subscribe = (listener: () => void) => {
    mockUrlState.listeners.add(listener);
    return () => mockUrlState.listeners.delete(listener);
  };
  const getSnapshot = () => mockUrlState.selectedStepId;
  return {
    useWorkflowUrlState: () => ({
      selectedStepId: useSyncExternalStore(subscribe, getSnapshot),
      setSelectedStep,
      setEditorView,
      editorView: mockUrlState.editorView,
    }),
  };
});
// A real telemetry service over a client that is a spy, so what the editor reports is read back as the
// events that would be sent.
const mockTelemetryClient = { reportEvent: jest.fn() };
const mockTelemetry = new WorkflowsBaseTelemetry(mockTelemetryClient);
jest.mock('../../../hooks/use_telemetry', () => ({
  useTelemetry: () => mockTelemetry,
}));
jest.mock('./use_step_fragment_yaml_support', () => ({
  useStepFragmentYamlSupport: () => undefined,
}));
jest.mock('@kbn/shared-ux-error-boundary', () => ({
  KibanaSectionErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
/** What the editor last handed the step panel, so a test can type into it the way the form would. */
const mockStepPanel: {
  props:
    | {
        onFragmentChange?: (fragment: string) => void;
        onRevert: () => void;
        syncedFragment?: { fragment: string };
        readOnly?: boolean;
      }
    | undefined;
} = { props: undefined };
jest.mock('./step_config_panel', () => ({
  StepConfigPanel: (props: NonNullable<typeof mockStepPanel.props>) => {
    mockStepPanel.props = props;
    return <div data-test-subj="mockStepConfigPanel" />;
  },
}));
/** Same for the trigger panel. */
const mockTriggerPanel: {
  props:
    | {
        mode: 'insert' | 'edit';
        onFragmentChange: (fragment: string) => void;
        onRevert: () => void;
        onClose: () => void;
      }
    | undefined;
} = { props: undefined };
jest.mock('./trigger_config_panel', () => ({
  TriggerConfigPanel: (props: NonNullable<typeof mockTriggerPanel.props>) => {
    mockTriggerPanel.props = props;
    return <div data-test-subj="mockTriggerConfigPanel" />;
  },
}));
/** The insert menu's props, so a test can pick an action the way a click on a row would. */
const mockMenu: {
  props:
    | { onActionSelected: (action: ActionOption) => void; insertionContext?: unknown }
    | undefined;
} = {
  props: undefined,
};
jest.mock('../../actions_menu_popover', () => ({
  useWarmActionsMenu: jest.fn(),
  ActionsMenuPopover: (props: {
    onActionSelected: (action: ActionOption) => void;
    insertionContext?: unknown;
  }) => {
    mockMenu.props = props;
    return null;
  },
}));

const yamlWithMessage = (message: string) => `version: "1"
name: Test
enabled: false
triggers:
  - type: manual
steps:
  - name: first
    type: console
    with:
      message: ${message}
  - name: second
    type: console
    with:
      message: two
`;

const renderEditor = (
  yaml: string,
  props: React.ComponentProps<typeof WorkflowVisualEditorStateful> = {}
) => {
  const services = createStartServicesMock();
  const store = createMockStore(services);
  // `applyYamlEdit` computes the graph data synchronously, so the editor renders a workflow.
  store.dispatch(applyYamlEdit(yaml));
  render(
    <TestProvider store={store} services={services}>
      <WorkflowVisualEditorStateful {...props} />
    </TestProvider>
  );
  return { store, toasts: services.notifications.toasts };
};

const consoleAction: ActionOption = { id: 'console', label: 'Console', iconType: 'commandLine' };
const anchor = { left: 0, top: 0, width: 10, height: 10 };

/** Clicks the Undo button of the toast the last delete showed. */
const clickUndoOfLastDeleteToast = (toasts: ReturnType<typeof renderEditor>['toasts']) => {
  const [toast] = toasts.addSuccess.mock.calls[toasts.addSuccess.mock.calls.length - 1];
  const undo = typeof toast === 'string' ? undefined : toast.actionProps?.primary?.onClick;
  if (!undo) throw new Error('The delete toast has no Undo action');
  // The handler ignores the click event, so a bare object stands in for it.
  undo({} as React.MouseEvent<HTMLAnchorElement> & React.MouseEvent<HTMLButtonElement>);
};

describe('WorkflowVisualEditorStateful', () => {
  beforeEach(() => {
    mockCanvas.props = undefined;
    mockCanvas.renders = 0;
    mockMenu.props = undefined;
    mockStepPanel.props = undefined;
    mockTriggerPanel.props = undefined;
    mockExperimentalFeatures.enabled = true;
    mockCapabilities.canUpdateWorkflow = true;
    mockUrlState.selectedStepId = undefined;
    mockUrlState.editorView = 'graph';
    mockUrlState.listeners.clear();
    mockTelemetryClient.reportEvent.mockClear();
  });

  it('renders the canvas with edit actions for a user who can edit', () => {
    renderEditor(yamlWithMessage('one'));

    expect(mockCanvas.props?.edit).toBeDefined();
  });

  it('does not ask for the Update capability: whether the workflow can be edited is the read-only hook’s call', () => {
    // A new workflow is created, not updated: a user with Create but not Update can still build it.
    mockCapabilities.canUpdateWorkflow = false;

    renderEditor(yamlWithMessage('one'));

    expect(mockCanvas.props?.edit).toBeDefined();
  });

  describe('with the experimental features off', () => {
    it('is a read-only graph: no insertion, edit or delete actions on the canvas', () => {
      mockExperimentalFeatures.enabled = false;
      renderEditor(yamlWithMessage('one'));

      expect(mockCanvas.props?.edit).toBeUndefined();
    });

    it('still opens a step in its read-only panel', () => {
      mockExperimentalFeatures.enabled = false;
      renderEditor(yamlWithMessage('one'));

      act(() => mockCanvas.props?.onStepSelect?.('first'));

      expect(screen.getByTestId('mockStepConfigPanel')).toBeInTheDocument();
      expect((mockStepPanel.props as { readOnly?: boolean } | undefined)?.readOnly).toBe(true);
    });
  });

  describe('Run controls', () => {
    it('are offered when the parent hands over a run handler', () => {
      renderEditor(yamlWithMessage('one'), { onStepRun: jest.fn() });

      expect(mockCanvas.props?.canRunSteps).toBe(true);
    });

    it('are not offered without one, whatever the global capability says', () => {
      renderEditor(yamlWithMessage('one'));

      expect(mockCanvas.props?.canRunSteps).toBe(false);
    });
  });

  describe('canvas edit actions', () => {
    it('keep their identity while the YAML text changes', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      const initial = mockCanvas.props?.edit;
      expect(initial).toBeDefined();

      // A keystroke in a step field rewrites the YAML on every press.
      act(() => {
        store.dispatch(setYamlString(yamlWithMessage('one two')));
      });
      act(() => {
        store.dispatch(applyYamlEdit(yamlWithMessage('one two three')));
      });

      // The canvas context holds these: a new object re-renders every node, so it must not churn.
      expect(mockCanvas.props?.edit).toBe(initial);
    });

    it('still delete the step the canvas names, after the YAML has changed', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      act(() => {
        store.dispatch(applyYamlEdit(yamlWithMessage('one two')));
      });

      act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'menu'));

      // The deletion must start from the latest YAML, not the one the actions were created with.
      const yaml = selectYamlString(store.getState());
      expect(yaml).not.toContain('name: first');
      expect(yaml).toContain('name: second');
    });
  });

  describe('Undo on the delete toast', () => {
    it('restores a document nothing touched since the delete', () => {
      const original = yamlWithMessage('one');
      const { store, toasts } = renderEditor(original);

      act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'menu'));
      expect(selectYamlString(store.getState())).not.toContain('name: first');
      act(() => clickUndoOfLastDeleteToast(toasts));

      expect(selectYamlString(store.getState())).toBe(original);
      expect(toasts.addWarning).not.toHaveBeenCalled();
    });

    it('does not wipe an edit made after the delete, and says so', () => {
      const { store, toasts } = renderEditor(yamlWithMessage('one'));

      act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'menu'));
      const afterEdit = `${selectYamlString(store.getState())}# edited after the delete\n`;
      act(() => {
        store.dispatch(setYamlString(afterEdit));
      });
      act(() => clickUndoOfLastDeleteToast(toasts));

      expect(selectYamlString(store.getState())).toBe(afterEdit);
      expect(toasts.addWarning).toHaveBeenCalledTimes(1);
    });
  });

  describe('inserting a step', () => {
    it('flashes the inserted node by its graph id, which is the slug of the step name', () => {
      const { store } = renderEditor(yamlWithMessage('one'));

      act(() =>
        mockCanvas.props?.edit?.onInsert({ mode: 'after', stepName: 'first' }, anchor, 'wire')
      );
      act(() => mockMenu.props?.onActionSelected(consoleAction));

      // The default step is named `console_step`; its node id replaces `_` with `-`.
      expect(selectYamlString(store.getState())).toContain('name: console_step');
      expect(mockCanvas.props?.flashNodeId).toBe('console-step');
    });
  });

  describe('the insert menu context', () => {
    const yamlWithLoop = `version: "1"
name: Test
enabled: false
triggers:
  - type: manual
steps:
  - name: first
    type: console
    with:
      message: one
  - name: each
    type: foreach
    foreach: "{{ consts.items }}"
    steps:
      - name: inner
        type: console
        with:
          message: two
`;

    it('offers Break and Continue after a step inside a loop body', () => {
      renderEditor(yamlWithLoop);

      act(() =>
        mockCanvas.props?.edit?.onInsert({ mode: 'after', stepName: 'inner' }, anchor, 'wire')
      );

      expect(mockMenu.props?.insertionContext).toEqual({ mode: 'step', insideLoop: true });
    });

    it('offers them at the start of the loop body itself', () => {
      renderEditor(yamlWithLoop);

      act(() =>
        mockCanvas.props?.edit?.onInsert(
          { mode: 'branch', stepName: 'each', branch: { kind: 'steps' } },
          anchor,
          'group_body'
        )
      );

      expect(mockMenu.props?.insertionContext).toEqual({ mode: 'step', insideLoop: true });
    });

    it('does not offer them after a step outside any loop, or after the loop itself', () => {
      renderEditor(yamlWithLoop);

      act(() =>
        mockCanvas.props?.edit?.onInsert({ mode: 'after', stepName: 'first' }, anchor, 'wire')
      );
      expect(mockMenu.props?.insertionContext).toEqual({ mode: 'step', insideLoop: false });

      act(() =>
        mockCanvas.props?.edit?.onInsert({ mode: 'after', stepName: 'each' }, anchor, 'wire')
      );
      expect(mockMenu.props?.insertionContext).toEqual({ mode: 'step', insideLoop: false });
    });
  });

  describe('a trigger panel', () => {
    const scheduledAction: ActionOption = {
      id: 'scheduled',
      label: 'Scheduled',
      iconType: 'clock',
    };
    const triggerPanel = () => screen.queryByTestId('mockTriggerConfigPanel');
    const manualTriggerNodeId = () =>
      Object.entries(mockCanvas.props?.transformed?.nodeRefs ?? {}).find(
        ([, ref]) => ref.kind === 'trigger' && ref.triggerIndex === 0
      )?.[0];
    const selectNode = (id: string | undefined) => act(() => mockCanvas.props?.onStepSelect?.(id));
    const pickNewScheduledTrigger = () => {
      act(() => mockCanvas.props?.edit?.onInsert({ mode: 'trigger' }, anchor, 'wire'));
      act(() => mockMenu.props?.onActionSelected(scheduledAction));
    };

    it('adds a picked trigger to the YAML at once, with a panel that can only remove it', () => {
      const { store } = renderEditor(yamlWithMessage('one'));

      pickNewScheduledTrigger();

      expect(selectYamlString(store.getState())).toContain('type: scheduled');
      expect(triggerPanel()).toBeInTheDocument();
      expect(mockTriggerPanel.props?.mode).toBe('insert');
    });

    it('writes every valid change of a new trigger to the YAML', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      pickNewScheduledTrigger();

      act(() => mockTriggerPanel.props?.onFragmentChange('type: scheduled\nwith:\n  every: 2h\n'));

      const yaml = selectYamlString(store.getState());
      expect(yaml).toContain('every: 2h');
      expect(yaml.match(/type: scheduled/g)).toHaveLength(1);
    });

    it('is removed with the panel button, leaving the YAML as it was before it', () => {
      const original = yamlWithMessage('one');
      const { store } = renderEditor(original);
      pickNewScheduledTrigger();
      act(() => mockTriggerPanel.props?.onFragmentChange('type: scheduled\nwith:\n  every: 2h\n'));

      act(() => mockTriggerPanel.props?.onRevert());

      expect(selectYamlString(store.getState())).toBe(original);
      expect(triggerPanel()).not.toBeInTheDocument();
    });

    it('keeps a new trigger as it is edited when the panel is closed or the canvas is clicked', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      pickNewScheduledTrigger();
      act(() => mockTriggerPanel.props?.onFragmentChange('type: scheduled\nwith:\n  every: 2h\n'));

      act(() => mockTriggerPanel.props?.onClose());

      expect(selectYamlString(store.getState())).toContain('every: 2h');
      expect(triggerPanel()).not.toBeInTheDocument();
    });

    it('opens for an existing trigger and applies its edits live', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      selectNode(manualTriggerNodeId());

      expect(triggerPanel()).toBeInTheDocument();
      expect(mockTriggerPanel.props?.mode).toBe('edit');
      act(() =>
        mockTriggerPanel.props?.onFragmentChange(
          'type: manual\ninputs:\n  properties:\n    env:\n      type: string\n'
        )
      );

      expect(selectYamlString(store.getState())).toContain('env:');
    });

    it('keeps an existing trigger as edited when the canvas is clicked', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      selectNode(manualTriggerNodeId());
      act(() =>
        mockTriggerPanel.props?.onFragmentChange(
          'type: manual\ninputs:\n  properties:\n    env:\n      type: string\n'
        )
      );

      selectNode(undefined);

      expect(triggerPanel()).not.toBeInTheDocument();
      expect(selectYamlString(store.getState())).toContain('env:');
    });

    it('is put back as it was when Reset trigger is pressed, which also closes the panel', () => {
      const original = yamlWithMessage('one');
      const { store } = renderEditor(original);
      selectNode(manualTriggerNodeId());
      act(() =>
        mockTriggerPanel.props?.onFragmentChange(
          'type: manual\ninputs:\n  properties:\n    env:\n      type: string\n'
        )
      );

      act(() => mockTriggerPanel.props?.onRevert());

      expect(selectYamlString(store.getState())).toBe(original);
      expect(triggerPanel()).not.toBeInTheDocument();
    });

    it('closes when the YAML is changed from somewhere else, as its place in the list may have moved', () => {
      const original = yamlWithMessage('one');
      const { store } = renderEditor(original);
      selectNode(manualTriggerNodeId());
      expect(triggerPanel()).toBeInTheDocument();

      act(() => {
        store.dispatch(setYamlString(`# edited in the YAML tab\n${original}`));
      });

      expect(triggerPanel()).not.toBeInTheDocument();
    });
  });

  describe('a step panel', () => {
    const selectStep = (id: string) => act(() => mockCanvas.props?.onStepSelect?.(id));
    const firstWith = (message: string) =>
      `name: first\ntype: console\nwith:\n  message: ${message}\n`;

    it('writes every valid change of the open step to the YAML', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      selectStep('first');

      act(() => mockStepPanel.props?.onFragmentChange?.(firstWith('changed')));

      expect(selectYamlString(store.getState())).toContain('message: changed');
    });

    it('hands the panel a change made to the step elsewhere, instead of writing the old draft back', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      selectStep('first');

      act(() => {
        store.dispatch(setYamlString(yamlWithMessage('from the YAML tab')));
      });

      expect(mockStepPanel.props?.syncedFragment?.fragment).toContain('message: from the YAML tab');
      expect(selectYamlString(store.getState())).toContain('message: from the YAML tab');
    });

    it('takes a step that was just added out again with Remove node, restoring the YAML', () => {
      const original = yamlWithMessage('one');
      const { store } = renderEditor(original);
      act(() =>
        mockCanvas.props?.edit?.onInsert({ mode: 'after', stepName: 'first' }, anchor, 'wire')
      );
      act(() => mockMenu.props?.onActionSelected(consoleAction));
      expect(selectYamlString(store.getState())).toContain('name: console_step');

      act(() => mockStepPanel.props?.onRevert());

      expect(selectYamlString(store.getState())).toBe(original);
    });

    it('removes only the added step when the YAML was changed elsewhere in the meantime', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      act(() =>
        mockCanvas.props?.edit?.onInsert({ mode: 'after', stepName: 'first' }, anchor, 'wire')
      );
      act(() => mockMenu.props?.onActionSelected(consoleAction));
      act(() => {
        store.dispatch(setYamlString(`${selectYamlString(store.getState())}# written elsewhere\n`));
      });

      act(() => mockStepPanel.props?.onRevert());

      const yaml = selectYamlString(store.getState());
      expect(yaml).not.toContain('name: console_step');
      expect(yaml).toContain('# written elsewhere');
    });

    it('keeps a change made elsewhere while the step was open, even after the step was edited', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      act(() =>
        mockCanvas.props?.edit?.onInsert({ mode: 'after', stepName: 'first' }, anchor, 'wire')
      );
      act(() => mockMenu.props?.onActionSelected(consoleAction));
      // The settings flyout (or the YAML tab) writes while the panel is open...
      act(() => {
        store.dispatch(setYamlString(`${selectYamlString(store.getState())}# written elsewhere\n`));
      });
      // ...and the next edit of the step builds on it, so the YAML is again the one this panel wrote.
      act(() =>
        mockStepPanel.props?.onFragmentChange?.(
          'name: console_step\ntype: console\nwith:\n  message: typed\n'
        )
      );
      expect(selectYamlString(store.getState())).toContain('message: typed');

      act(() => mockStepPanel.props?.onRevert());

      const yaml = selectYamlString(store.getState());
      expect(yaml).not.toContain('name: console_step');
      expect(yaml).toContain('# written elsewhere');
    });

    it('puts an existing step back as it was with Reset node', () => {
      const original = yamlWithMessage('one');
      const { store } = renderEditor(original);
      selectStep('first');
      act(() => mockStepPanel.props?.onFragmentChange?.(firstWith('changed')));

      act(() => mockStepPanel.props?.onRevert());

      expect(selectYamlString(store.getState())).toBe(original);
    });
  });

  describe('a step panel whose step goes away', () => {
    const stepPanel = () => screen.queryByTestId('mockStepConfigPanel');

    it('closes when the insert is undone from outside the panel', () => {
      const original = yamlWithMessage('one');
      const { store } = renderEditor(original);
      act(() =>
        mockCanvas.props?.edit?.onInsert({ mode: 'after', stepName: 'first' }, anchor, 'wire')
      );
      act(() => mockMenu.props?.onActionSelected(consoleAction));
      expect(stepPanel()).toBeInTheDocument();

      act(() => {
        store.dispatch(setYamlString(original));
      });

      expect(stepPanel()).not.toBeInTheDocument();
      expect(mockUrlState.selectedStepId).toBeUndefined();
    });

    it('closes when the step is renamed from outside the panel', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      mockUrlState.selectedStepId = 'first';
      act(() => mockUrlState.listeners.forEach((listener) => listener()));
      expect(stepPanel()).toBeInTheDocument();

      act(() => {
        store.dispatch(
          setYamlString(yamlWithMessage('one').replace('name: first', 'name: elsewhere'))
        );
      });

      expect(stepPanel()).not.toBeInTheDocument();
    });

    it('stays open while the panel itself renames the step', () => {
      const { store } = renderEditor(yamlWithMessage('one'));
      mockUrlState.selectedStepId = 'first';
      act(() => mockUrlState.listeners.forEach((listener) => listener()));

      act(() =>
        mockStepPanel.props?.onFragmentChange?.(
          'name: renamed\ntype: console\nwith:\n  message: one\n'
        )
      );
      expect(stepPanel()).toBeInTheDocument();

      act(() =>
        mockStepPanel.props?.onFragmentChange?.(
          'name: renamed\ntype: console\nwith:\n  message: typed\n'
        )
      );
      expect(stepPanel()).toBeInTheDocument();
      expect(selectYamlString(store.getState())).toContain('message: typed');
    });
  });

  describe('renaming a step', () => {
    const yamlWithReference = `version: "1"
name: Test
enabled: false
triggers:
  - type: manual
steps:
  - name: first
    type: console
    with:
      message: one
  - name: second
    type: console
    if: steps.first.output.ok
    with:
      message: "{{ steps.first.output }}"
`;

    it('rewrites the references to the step in the same write', () => {
      const { store } = renderEditor(yamlWithReference);
      act(() => mockCanvas.props?.onStepSelect?.('first'));

      act(() =>
        mockStepPanel.props?.onFragmentChange?.(
          'name: renamed\ntype: console\nwith:\n  message: one\n'
        )
      );

      const yaml = selectYamlString(store.getState());
      expect(yaml).toContain('name: renamed');
      expect(yaml).toContain('message: "{{ steps.renamed.output }}"');
      expect(yaml).toContain('if: steps.renamed.output.ok');
      expect(yaml).not.toMatch(/steps\.first\b/);
    });

    it('puts the references back with the name when Reset node is pressed', () => {
      const { store } = renderEditor(yamlWithReference);
      act(() => mockCanvas.props?.onStepSelect?.('first'));
      act(() =>
        mockStepPanel.props?.onFragmentChange?.(
          'name: renamed\ntype: console\nwith:\n  message: one\n'
        )
      );
      expect(selectYamlString(store.getState())).toContain('steps.renamed.output');

      act(() => mockStepPanel.props?.onRevert());

      expect(selectYamlString(store.getState())).toBe(yamlWithReference);
    });
  });
  describe('telemetry', () => {
    const loopYaml = `version: "1"
name: Test
enabled: false
triggers:
  - type: manual
steps:
  - name: each
    type: foreach
    foreach: "{{ consts.items }}"
    steps: []
`;
    const scheduledAction: ActionOption = {
      id: 'scheduled',
      label: 'Scheduled',
      iconType: 'clock',
    };
    const connectorAction: ActionOption = {
      id: 'slack.postMessage',
      label: 'Post a Slack message',
      iconType: 'logoSlack',
    };

    const insert = (
      context: Parameters<WorkflowGraphEditActions['onInsert']>[0],
      entryPoint: Parameters<WorkflowGraphEditActions['onInsert']>[2],
      action: ActionOption = consoleAction
    ) => {
      act(() => mockCanvas.props?.edit?.onInsert(context, anchor, entryPoint));
      act(() => mockMenu.props?.onActionSelected(action));
    };
    const triggerNodeId = () =>
      Object.entries(mockCanvas.props?.transformed?.nodeRefs ?? {}).find(
        ([, ref]) => ref.kind === 'trigger'
      )?.[0] ?? '';
    const reportedByAnything = () =>
      mockTelemetryClient.reportEvent.mock.calls.map(([, payload]) => payload);
    const reported = (type: WorkflowVisualEditorEventTypes) =>
      mockTelemetryClient.reportEvent.mock.calls
        .filter(([eventType]) => eventType === type)
        .map(([, payload]) => payload);
    const event = (type: WorkflowVisualEditorEventTypes, fields: object) => ({
      eventName: workflowEventNames[type],
      ...fields,
    });

    describe('opening the editor', () => {
      it('reports it once, however often the editor renders', () => {
        const { store } = renderEditor(yamlWithMessage('one'));
        act(() => {
          store.dispatch(applyYamlEdit(yamlWithMessage('two')));
        });
        act(() => {
          store.dispatch(applyYamlEdit(yamlWithMessage('three')));
        });

        expect(reported(WorkflowVisualEditorEventTypes.GraphEditorOpened)).toHaveLength(1);
        expect(reported(WorkflowVisualEditorEventTypes.GraphEditorOpened)).toContainEqual(
          event(WorkflowVisualEditorEventTypes.GraphEditorOpened, {
            isNewWorkflow: true,
          })
        );
      });

      it('does not report it while the YAML view is showing', () => {
        mockUrlState.editorView = 'yaml';
        renderEditor(yamlWithMessage('one'));

        expect(reported(WorkflowVisualEditorEventTypes.GraphEditorOpened)).toEqual([]);
      });
    });

    describe('inserting', () => {
      it.each([
        ['wire', { mode: 'after', stepName: 'first' }],
        ['terminal', { mode: 'after', stepName: 'second' }],
        ['keyboard', { mode: 'after', stepName: 'second' }],
        ['wire', { mode: 'prepend-step' }],
      ] as const)('reports a step from the %s entry point, once', (entryPoint, context) => {
        renderEditor(yamlWithMessage('one'));

        insert(context, entryPoint);

        expect(reported(WorkflowVisualEditorEventTypes.GraphStepInserted)).toHaveLength(1);
        expect(reported(WorkflowVisualEditorEventTypes.GraphStepInserted)).toContainEqual(
          event(WorkflowVisualEditorEventTypes.GraphStepInserted, {
            insertionMode: context.mode,
            entryPoint,
            stepKind: 'console',
          })
        );
      });

      it('reports a step put in the empty body of a loop as a branch from the group body', () => {
        renderEditor(loopYaml);

        insert({ mode: 'branch', stepName: 'each', branch: { kind: 'steps' } }, 'group_body');

        expect(reported(WorkflowVisualEditorEventTypes.GraphStepInserted)).toHaveLength(1);
        expect(reported(WorkflowVisualEditorEventTypes.GraphStepInserted)).toContainEqual(
          expect.objectContaining({ insertionMode: 'branch', entryPoint: 'group_body' })
        );
      });

      it.each(['empty_state', 'trigger_button'] as const)(
        'reports a trigger from the %s entry point, by its built-in type',
        (entryPoint) => {
          renderEditor(yamlWithMessage('one'));

          insert({ mode: 'trigger' }, entryPoint, scheduledAction);

          expect(reported(WorkflowVisualEditorEventTypes.GraphStepInserted)).toHaveLength(1);
          expect(reported(WorkflowVisualEditorEventTypes.GraphStepInserted)).toContainEqual(
            event(WorkflowVisualEditorEventTypes.GraphStepInserted, {
              insertionMode: 'trigger',
              entryPoint,
              stepKind: 'scheduled',
            })
          );
        }
      );

      it('reports a connector step by its category, never by its id', () => {
        renderEditor(yamlWithMessage('one'));

        insert({ mode: 'after', stepName: 'first' }, 'wire', connectorAction);

        expect(reported(WorkflowVisualEditorEventTypes.GraphStepInserted)).toContainEqual(
          expect.objectContaining({ stepKind: 'connector' })
        );
        expect(JSON.stringify(reportedByAnything())).not.toContain('slack');
      });

      it('reports nothing when the menu is closed without picking an action', () => {
        renderEditor(yamlWithMessage('one'));

        act(() =>
          mockCanvas.props?.edit?.onInsert({ mode: 'after', stepName: 'first' }, anchor, 'wire')
        );

        expect(reported(WorkflowVisualEditorEventTypes.GraphStepInserted)).toEqual([]);
      });

      it('marks the workflow as edited from the graph', () => {
        const { store } = renderEditor(yamlWithMessage('one'));
        expect(selectEditedEditorType(store.getState())).toBeUndefined();

        insert({ mode: 'after', stepName: 'first' }, 'wire');

        expect(selectEditedEditorType(store.getState())).toBe('visual');
      });
    });

    describe('deleting', () => {
      it('reports a step deleted from its menu and one deleted with the keyboard', () => {
        renderEditor(yamlWithMessage('one'));

        act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'menu'));
        act(() => mockCanvas.props?.edit?.onDeleteNode('second', 'keyboard'));

        expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleted)).toHaveLength(2);
        expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleted)[0]).toEqual(
          event(WorkflowVisualEditorEventTypes.GraphStepDeleted, {
            target: 'step',
            via: 'menu',
          })
        );
        expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleted)[1]).toEqual(
          event(WorkflowVisualEditorEventTypes.GraphStepDeleted, {
            target: 'step',
            via: 'keyboard',
          })
        );
      });

      it('reports a deleted trigger as a trigger', () => {
        renderEditor(yamlWithMessage('one'));

        act(() => mockCanvas.props?.edit?.onDeleteNode(triggerNodeId(), 'keyboard'));

        expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleted)).toContainEqual(
          event(WorkflowVisualEditorEventTypes.GraphStepDeleted, {
            target: 'trigger',
            via: 'keyboard',
          })
        );
      });

      it('reports nothing for a node the YAML does not have', () => {
        renderEditor(yamlWithMessage('one'));

        act(() => mockCanvas.props?.edit?.onDeleteNode('no-such-node', 'menu'));

        expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleted)).toEqual([]);
      });

      it('reports the undo on the toast as its own event, once', () => {
        const { toasts } = renderEditor(yamlWithMessage('one'));

        act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'menu'));
        act(() => clickUndoOfLastDeleteToast(toasts));

        expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleted)).toHaveLength(1);
        expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone)).toHaveLength(1);
        expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone)).toContainEqual(
          event(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone, {
            via: 'toast',
          })
        );
      });

      it('does not report an undo that was refused because the workflow changed since', () => {
        const { store, toasts } = renderEditor(yamlWithMessage('one'));

        act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'menu'));
        act(() => {
          store.dispatch(setYamlString(`${selectYamlString(store.getState())}# edited\n`));
        });
        act(() => clickUndoOfLastDeleteToast(toasts));

        expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone)).toEqual([]);
      });

      describe('undoing with the keyboard', () => {
        const editor = { yaml: '' };
        // An undo changes the editor's text; the store follows it a debounce later (`syncStore`).
        const editorRef = {
          current: {
            getModel: () => ({ getValue: () => editor.yaml }),
            trigger: jest.fn(() => {
              editor.yaml = `${editor.yaml}# undone\n`;
            }),
          },
        };
        const renderWithEditor = () => {
          const rendered = renderEditor(yamlWithMessage('one'), { editorRef: editorRef as never });
          const syncEditor = () => {
            editor.yaml = selectYamlString(rendered.store.getState());
          };
          const syncStore = () => {
            act(() => {
              rendered.store.dispatch(setYamlString(editor.yaml));
            });
          };
          syncEditor();
          return { ...rendered, syncEditor, syncStore };
        };
        const pressUndo = () => fireEvent.keyDown(document.body, { key: 'z', metaKey: true });

        beforeEach(() => editorRef.current.trigger.mockClear());

        it('reports the undo of the latest delete, once', () => {
          const { syncEditor, syncStore } = renderWithEditor();
          act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'keyboard'));
          syncEditor();

          pressUndo();
          syncStore();
          pressUndo();

          expect(editorRef.current.trigger).toHaveBeenCalledTimes(2);
          expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone)).toHaveLength(1);
          expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone)).toContainEqual(
            event(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone, {
              via: 'shortcut',
            })
          );
        });

        it('does not report an undo when nothing was deleted', () => {
          renderWithEditor();

          pressUndo();

          expect(editorRef.current.trigger).toHaveBeenCalledTimes(1);
          expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone)).toEqual([]);
        });

        it('does not report an undo of something written after the delete', () => {
          const { store, syncEditor } = renderWithEditor();
          act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'keyboard'));
          act(() => {
            store.dispatch(setYamlString(`${selectYamlString(store.getState())}# edited\n`));
          });
          syncEditor();

          pressUndo();

          expect(reported(WorkflowVisualEditorEventTypes.GraphStepDeleteUndone)).toEqual([]);
        });
      });
    });

    describe('an edit that leaves the workflow invalid', () => {
      it('is reported once, when validation finds the inserted step invalid', () => {
        const { store } = renderEditor(yamlWithMessage('one'));
        insert({ mode: 'after', stepName: 'first' }, 'wire');
        // The result of validation reaches the store after the YAML does.
        expect(reported(WorkflowVisualEditorEventTypes.GraphEditInvalid)).toEqual([]);

        act(() => {
          store.dispatch(setHasYamlSchemaValidationErrors(true));
        });
        act(() => {
          store.dispatch(setHasYamlSchemaValidationErrors(false));
        });
        act(() => {
          store.dispatch(setHasYamlSchemaValidationErrors(true));
        });

        expect(reported(WorkflowVisualEditorEventTypes.GraphEditInvalid)).toHaveLength(1);
        expect(reported(WorkflowVisualEditorEventTypes.GraphEditInvalid)).toContainEqual(
          event(WorkflowVisualEditorEventTypes.GraphEditInvalid, {
            editKind: 'insert',
          })
        );
      });

      it('is not reported when the workflow was already invalid', () => {
        const { store } = renderEditor(yamlWithMessage('one'));
        act(() => {
          store.dispatch(setHasYamlSchemaValidationErrors(true));
        });

        insert({ mode: 'after', stepName: 'first' }, 'wire');

        expect(reported(WorkflowVisualEditorEventTypes.GraphEditInvalid)).toEqual([]);
      });

      it('is not reported for a workflow that stays valid', () => {
        renderEditor(yamlWithMessage('one'));

        insert({ mode: 'after', stepName: 'first' }, 'wire');

        expect(reported(WorkflowVisualEditorEventTypes.GraphEditInvalid)).toEqual([]);
      });

      it('is not blamed on the graph once the YAML was written over', () => {
        const { store } = renderEditor(yamlWithMessage('one'));
        insert({ mode: 'after', stepName: 'first' }, 'wire');

        act(() => {
          store.dispatch(setYamlString(`${selectYamlString(store.getState())}# typed in YAML\n`));
        });
        act(() => {
          store.dispatch(setHasYamlSchemaValidationErrors(true));
        });

        expect(reported(WorkflowVisualEditorEventTypes.GraphEditInvalid)).toEqual([]);
      });

      it('is reported for a delete, and for the undo of one', () => {
        const { store, toasts } = renderEditor(yamlWithMessage('one'));
        act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'menu'));
        act(() => {
          store.dispatch(setHasYamlSchemaValidationErrors(true));
        });
        expect(reported(WorkflowVisualEditorEventTypes.GraphEditInvalid).at(-1)).toEqual(
          event(WorkflowVisualEditorEventTypes.GraphEditInvalid, {
            editKind: 'delete',
          })
        );

        act(() => {
          store.dispatch(setHasYamlSchemaValidationErrors(false));
        });
        act(() => clickUndoOfLastDeleteToast(toasts));
        act(() => {
          store.dispatch(setHasYamlSchemaValidationErrors(true));
        });

        expect(reported(WorkflowVisualEditorEventTypes.GraphEditInvalid)).toHaveLength(2);
        expect(reported(WorkflowVisualEditorEventTypes.GraphEditInvalid).at(-1)).toEqual(
          event(WorkflowVisualEditorEventTypes.GraphEditInvalid, {
            editKind: 'undo_delete',
          })
        );
      });
    });

    describe('when the graph cannot edit', () => {
      it('reports nothing, whatever the user does with what is on the canvas', () => {
        mockExperimentalFeatures.enabled = false;
        const { store } = renderEditor(yamlWithMessage('one'));

        act(() => mockCanvas.props?.onStepSelect?.('first'));
        act(() => {
          store.dispatch(setHasYamlSchemaValidationErrors(true));
        });

        expect(mockCanvas.props?.edit).toBeUndefined();
        expect(reportedByAnything()).toEqual([]);
        expect(selectEditedEditorType(store.getState())).toBeUndefined();
      });
    });

    it('sends nothing from the workflow: no step name, YAML, connector id or expression', () => {
      const { toasts } = renderEditor(yamlWithMessage('one'));

      insert({ mode: 'after', stepName: 'first' }, 'wire');
      insert({ mode: 'after', stepName: 'second' }, 'keyboard', connectorAction);
      insert({ mode: 'trigger' }, 'empty_state', scheduledAction);
      act(() => mockCanvas.props?.edit?.onDeleteNode('first', 'menu'));
      act(() => clickUndoOfLastDeleteToast(toasts));

      const sent = JSON.stringify(reportedByAnything());
      expect(reportedByAnything().length).toBeGreaterThan(0);
      expect(sent).not.toMatch(
        /first|second|console_step|slack|postMessage|message|\{\{|version|triggers|steps:/
      );
    });
  });
});
