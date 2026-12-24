/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiProvider, useEuiTheme } from '@elastic/eui';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Position } from '@xyflow/react';
import React from 'react';
import { ExecutionStatus, type WorkflowStepExecutionDto } from '@kbn/workflows';
import { ERROR_PORT_ALONG } from './port_geometry';
import {
  type WorkflowGraphActions,
  WorkflowGraphActionsContext,
} from './workflow_graph_actions_context';
import {
  resolveNodeColors,
  WorkflowGraphNode,
  type WorkflowGraphNodeData,
} from './workflow_graph_node';

// Stub @xyflow/react's Handle — it requires an internal React Flow context that
// isn't available in unit tests, and we're not testing connection logic here.
// Renders its id/style as a queryable element so geometry (e.g. the fallback
// port's along-edge position) can still be asserted without the real context.
const mockUpdateNodeInternals = jest.fn();
jest.mock('@xyflow/react', () => ({
  ...jest.requireActual('@xyflow/react'),
  Handle: ({ id, style }: { id?: string; style?: React.CSSProperties }) => (
    <div data-testid={`handle-${id ?? 'default'}`} style={style} />
  ),
  Position: { Top: 'top', Bottom: 'bottom' },
  // Real impl needs a ReactFlowProvider the unit test doesn't set up.
  useUpdateNodeInternals: () => mockUpdateNodeInternals,
}));

// Complete NodeProps for `WorkflowGraphNode`, so every field React Flow passes is present.
const makeNodeProps = (
  data: Partial<WorkflowGraphNodeData> = {},
  selected = false
): Parameters<typeof WorkflowGraphNode>[0] => ({
  id: 'node-1',
  type: 'step',
  data: {
    label: 'Test Step',
    stepType: 'http',
    ...data,
  },
  selected,
  dragging: false,
  draggable: false,
  selectable: true,
  deletable: false,
  isConnectable: false,
  zIndex: 0,
  positionAbsoluteX: 0,
  positionAbsoluteY: 0,
  targetPosition: Position.Top,
  sourcePosition: Position.Bottom,
});

const makeStepExecution = (status: ExecutionStatus): WorkflowStepExecutionDto => ({
  id: `execution-${status}`,
  stepId: 'node-1',
  scopeStack: [],
  workflowRunId: 'run-1',
  workflowId: 'workflow-1',
  status,
  startedAt: '2026-01-01T00:00:00.000Z',
  topologicalIndex: 0,
  globalExecutionIndex: 0,
  stepExecutionIndex: 0,
});

const renderNode = (
  data: Partial<WorkflowGraphNodeData> = {},
  selected = false,
  actions: WorkflowGraphActions = {}
) =>
  render(
    <WorkflowGraphActionsContext.Provider value={actions}>
      <WorkflowGraphNode {...makeNodeProps(data, selected)} />
    </WorkflowGraphActionsContext.Provider>
  );

describe('WorkflowGraphNode', () => {
  it('keeps focus on the call disclosure when it opens', async () => {
    const user = userEvent.setup();
    const onStepSelect = jest.fn();
    const ExpandableCall = () => {
      const [expanded, setExpanded] = React.useState(false);
      return (
        <WorkflowGraphActionsContext.Provider
          value={{ onStepSelect, onToggleWorkflowCall: () => setExpanded(!expanded) }}
        >
          <WorkflowGraphNode
            {...makeNodeProps({
              label: 'call-worker',
              stepType: 'workflow.execute',
              workflowCallState: expanded ? 'loading' : undefined,
            })}
          />
        </WorkflowGraphActionsContext.Provider>
      );
    };
    render(<ExpandableCall />);

    const toggle = screen.getByRole('button', { name: 'Expand workflow call Call Worker' });
    act(() => toggle.focus());
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Loading workflow');
    expect(onStepSelect).not.toHaveBeenCalled();
  });

  it('renders the deslugified step label in the accessible name', () => {
    renderNode({ label: 'my-step', stepType: 'http' });
    expect(screen.getByRole('button', { name: /My Step/ })).toBeInTheDocument();
  });

  it('includes the stepType in the accessible name', () => {
    renderNode({ label: 'fetch-data', stepType: 'elasticsearch' });
    expect(screen.getByRole('button', { name: /Fetch Data/ })).toBeInTheDocument();
  });

  it('shows "Completed successfully" status label on success', () => {
    renderNode({
      stepExecution: makeStepExecution(ExecutionStatus.COMPLETED),
    });
    expect(screen.getByLabelText('Completed successfully')).toBeInTheDocument();
  });

  it('shows "Failed" status label on failure', () => {
    renderNode({
      stepExecution: makeStepExecution(ExecutionStatus.FAILED),
    });
    expect(screen.getByLabelText('Failed')).toBeInTheDocument();
  });

  it('shows "Failed" status label on TIMED_OUT', () => {
    renderNode({
      stepExecution: makeStepExecution(ExecutionStatus.TIMED_OUT),
    });
    expect(screen.getByLabelText('Failed')).toBeInTheDocument();
  });

  it('shows "Running" status label for RUNNING', () => {
    renderNode({
      stepExecution: makeStepExecution(ExecutionStatus.RUNNING),
    });
    expect(screen.getByLabelText('Running')).toBeInTheDocument();
  });

  it('shows retry failure badge when step has retry max-attempts', () => {
    renderNode({
      step: { retry: { 'max-attempts': 3 } },
    });
    // Always visible at rest — not gated on node hover.
    expect(screen.getByTestId('workflowGraphNodeFailureBadge')).toBeInTheDocument();
    expect(screen.getByTestId('workflowGraphNodeFailureBadgeAttempts')).toHaveTextContent('3');
  });

  it('shows retry failure badge from on-failure.retry', () => {
    renderNode({
      step: { 'on-failure': { retry: { 'max-attempts': 2 } } },
    });
    expect(screen.getByTestId('workflowGraphNodeFailureBadgeAttempts')).toHaveTextContent('2');
  });

  it('does NOT show failure badge when neither retry nor continue is set', () => {
    renderNode({ step: {} });
    expect(screen.queryByTestId('workflowGraphNodeFailureBadge')).toBeNull();
  });

  it('shows continue failure badge when on-failure.continue is true', () => {
    renderNode({
      step: { 'on-failure': { continue: true } },
    });
    expect(screen.getByTestId('workflowGraphNodeFailureBadge')).toHaveAttribute(
      'aria-label',
      'The workflow continues if this step fails'
    );
  });

  it('shows combined failure badge when retry and continue are both configured', () => {
    renderNode({
      step: { 'on-failure': { retry: { 'max-attempts': 10 }, continue: true } },
    });
    expect(screen.getByTestId('workflowGraphNodeFailureBadgeAttempts')).toHaveTextContent('10');
    expect(screen.getByTestId('workflowGraphNodeFailureBadge').getAttribute('aria-label')).toMatch(
      /continues if it still fails/
    );
  });

  it('shows retry-only failure badge when continue is false', () => {
    renderNode({
      step: { 'on-failure': { continue: false, retry: { 'max-attempts': 2 } } },
    });
    expect(screen.getByTestId('workflowGraphNodeFailureBadgeAttempts')).toHaveTextContent('2');
    // No outcome is promised after the last attempt (a fallback route can still run), and no
    // delay is shown because none is configured.
    expect(screen.getByTestId('workflowGraphNodeFailureBadge').getAttribute('aria-label')).toBe(
      'Retries 2×'
    );
  });

  it('does not show run action in read-only mode', () => {
    renderNode({}, false, { onStepRun: jest.fn(), canRunSteps: false });

    fireEvent.mouseEnter(screen.getByRole('button', { name: /Test Step/ }));

    expect(screen.queryByTestId('workflowGraphNodeRunStep')).toBeNull();
  });

  it('shows run action when step runs are enabled', () => {
    renderNode({}, false, { onStepRun: jest.fn(), canRunSteps: true });

    fireEvent.mouseEnter(screen.getByRole('button', { name: /Test Step/ }));

    expect(screen.getByTestId('workflowGraphNodeRunStep')).toBeInTheDocument();
  });

  it('calls onStepSelect with the node id when Enter is pressed', () => {
    const onStepSelect = jest.fn();
    renderNode({}, false, { onStepSelect });

    const node = screen.getByRole('button', { name: /Test Step/ });
    fireEvent.keyDown(node, { key: 'Enter' });
    expect(onStepSelect).toHaveBeenCalledWith('node-1');
  });

  it('lets a card click bubble to the React Flow node wrapper instead of selecting itself', () => {
    const onStepSelect = jest.fn();
    const onWrapperClick = jest.fn();
    render(
      <div role="presentation" onClick={onWrapperClick}>
        <WorkflowGraphActionsContext.Provider value={{ onStepSelect }}>
          <WorkflowGraphNode {...makeNodeProps()} />
        </WorkflowGraphActionsContext.Provider>
      </div>
    );

    fireEvent.click(screen.getByRole('button', { name: /Test Step/ }));

    // Selection is driven by React Flow's onNodeClick, so the card must neither
    // swallow the click nor select on its own (that would double-select).
    expect(onWrapperClick).toHaveBeenCalledTimes(1);
    expect(onStepSelect).not.toHaveBeenCalled();
  });

  it('calls onStepSelect with the node id when Space is pressed', () => {
    const onStepSelect = jest.fn();
    renderNode({}, false, { onStepSelect });

    const node = screen.getByRole('button', { name: /Test Step/ });
    fireEvent.keyDown(node, { key: ' ' });
    expect(onStepSelect).toHaveBeenCalledWith('node-1');
  });

  it('does not call onStepSelect on other key presses', () => {
    const onStepSelect = jest.fn();
    renderNode({}, false, { onStepSelect });

    const node = screen.getByRole('button', { name: /Test Step/ });
    fireEvent.keyDown(node, { key: 'Escape' });
    expect(onStepSelect).not.toHaveBeenCalled();
  });

  it('includes execution status in the accessible name when an execution exists', () => {
    renderNode({
      label: 'step-x',
      stepExecution: makeStepExecution(ExecutionStatus.FAILED),
    });
    const node = screen.getByRole('button');
    expect(node.getAttribute('aria-label')).toContain(ExecutionStatus.FAILED);
  });

  it('reads the accessible name as "<type> step: <label>, status: <status>" with an execution', () => {
    renderNode({
      label: 'Fetch Data',
      stepType: 'http',
      stepExecution: makeStepExecution(ExecutionStatus.COMPLETED),
    });
    expect(
      screen.getByRole('button', { name: 'http step: Fetch Data, status: completed' })
    ).toBeInTheDocument();
  });

  it('exposes the execution status of the step, and none without an execution', () => {
    renderNode({
      label: 'Fetch Data',
      stepType: 'http',
      stepExecution: makeStepExecution(ExecutionStatus.COMPLETED),
    });
    expect(screen.getByRole('button')).toHaveAttribute('data-execution-status', 'completed');
    cleanup();
    renderNode({ label: 'Fetch Data', stepType: 'http' });
    expect(screen.getByRole('button')).not.toHaveAttribute('data-execution-status');
  });

  it('hints that a step was skipped by its guard, with a tooltip, and no hint otherwise', () => {
    renderNode({ skippedByGuard: true });
    expect(screen.getByLabelText('Skipped: its condition was false')).toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveAttribute('data-skipped', 'true');
    cleanup();

    renderNode({});
    expect(screen.queryByLabelText('Skipped: its condition was false')).not.toBeInTheDocument();
    expect(screen.getByRole('button')).not.toHaveAttribute('data-skipped');
  });

  it('reads the accessible name as "<type> step: <label>" without an execution', () => {
    renderNode({ label: 'Fetch Data', stepType: 'http' });
    expect(screen.getByRole('button', { name: 'http step: Fetch Data' })).toBeInTheDocument();
  });

  it('renders a compact preview without the step label text', () => {
    const { queryByTitle } = renderNode({ label: 'hidden-label', preview: true });
    // In preview mode the outer div is an aria-label'd div, not a role=button,
    // and there is no label text rendered as a <span>.
    expect(queryByTitle('hidden-label')).toBeNull();
  });

  it('labels the compact preview card as "<type>: <label>"', () => {
    const { container } = renderNode({ label: 'My Label', stepType: 'http', preview: true });
    expect(container.querySelector('[aria-label="http: My Label"]')).not.toBeNull();
  });
});

describe('resolveNodeColors', () => {
  // Real EUI theme tokens: the assertions compare against what the theme actually provides.
  const {
    result: {
      current: { euiTheme: theme },
    },
  } = renderHook(() => useEuiTheme(), { wrapper: EuiProvider });
  const { colors } = theme;

  const idle = { isRunning: false, isSuccess: false, isFailed: false };
  const running = { isRunning: true, isSuccess: false, isFailed: false };
  const success = { isRunning: false, isSuccess: true, isFailed: false };
  const failed = { isRunning: false, isSuccess: false, isFailed: true };

  it('uses a plain panel border when idle', () => {
    expect(resolveNodeColors(theme, 'http', false, idle).panelBorder).toBe(colors.borderBasePlain);
    expect(resolveNodeColors(theme, 'manual', true, idle).panelBorder).toBe(colors.borderBasePlain);
  });

  it('uses the success color token for the panel border on success', () => {
    expect(resolveNodeColors(theme, 'http', false, success).panelBorder).toBe(colors.success);
    expect(resolveNodeColors(theme, 'elasticsearch.search', false, success).panelBorder).toBe(
      colors.success
    );
  });

  it('uses the danger color token for the panel border on failure', () => {
    expect(resolveNodeColors(theme, 'if', false, failed).panelBorder).toBe(colors.danger);
  });

  it('recolors category chips on success and failure', () => {
    const completed = resolveNodeColors(theme, 'if', false, success);
    expect(completed.chipBackground).toBe(colors.backgroundBaseSuccess);
    expect(completed.chipBorder).toBe(colors.success);
    expect(completed.chipIconColor).toBe(colors.success);

    const errored = resolveNodeColors(theme, 'console', false, failed);
    expect(errored.chipBackground).toBe(colors.backgroundBaseDanger);
    expect(errored.chipBorder).toBe(colors.danger);
    expect(errored.chipIconColor).toBe(colors.danger);
  });

  it('recolors brand tiles on execution outcome but leaves the logo untinted', () => {
    const completed = resolveNodeColors(theme, 'elasticsearch.search', false, success);
    expect(completed.isBrandChip).toBe(true);
    expect(completed.chipBackground).toBe(colors.backgroundBaseSuccess);
    expect(completed.chipBorder).toBe(colors.success);
    expect(completed.chipIconColor).toBeUndefined();
  });

  it('uses trigger chip tokens when idle', () => {
    const { chipBackground, chipIconColor, isBrandChip } = resolveNodeColors(
      theme,
      'manual',
      true,
      idle
    );
    expect(chipBackground).toBe(colors.backgroundBaseAccent);
    expect(chipIconColor).toBe(colors.textAccent);
    expect(isBrandChip).toBe(false);
  });

  describe('hasStatusIcon', () => {
    it('is true when running, completed, or failed', () => {
      expect(resolveNodeColors(theme, 'http', false, running).hasStatusIcon).toBe(true);
      expect(resolveNodeColors(theme, 'http', false, success).hasStatusIcon).toBe(true);
      expect(resolveNodeColors(theme, 'http', false, failed).hasStatusIcon).toBe(true);
    });

    it('is false when idle', () => {
      expect(resolveNodeColors(theme, 'http', false, idle).hasStatusIcon).toBe(false);
    });
  });
});

describe('WorkflowGraphNode — edit mode', () => {
  const makeEdit = () => ({
    onInsert: jest.fn(),
    onEditStep: jest.fn(),
    onDeleteNode: jest.fn(),
  });

  it('renders no action cluster in read-only mode', () => {
    renderNode();
    expect(screen.queryByTestId('workflowGraphNodeActionCluster')).not.toBeInTheDocument();
  });

  it('renders the node action cluster in edit mode', () => {
    renderNode({}, false, { edit: makeEdit() });
    expect(screen.getByTestId('workflowGraphNodeActionCluster')).toBeInTheDocument();
  });

  it('closes the step actions menu when clicking away', () => {
    renderNode({}, false, { edit: makeEdit() });
    const menuButton = screen.getByTestId('workflowGraphNodeMenuButton');
    fireEvent.click(menuButton);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('workflowGraphNodeMenuPanel')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens the step actions menu on right-click in edit mode', () => {
    renderNode({}, false, { edit: makeEdit() });
    const card = screen.getByRole('button', { name: /Test Step/ });
    fireEvent.contextMenu(card, { clientX: 140, clientY: 90 });
    expect(screen.getByTestId('workflowGraphNodeMenuButton')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.getByTestId('workflowGraphNodeMenuPanel')).toBeInTheDocument();
    const anchor = screen.getByTestId('workflowGraphNodeContextMenuAnchor');
    expect(anchor).toHaveStyle({ left: '140px', top: '90px' });
  });

  it('does not open a menu on right-click in read-only mode', () => {
    renderNode();
    fireEvent.contextMenu(screen.getByRole('button', { name: /Test Step/ }), {
      clientX: 10,
      clientY: 10,
    });
    expect(screen.queryByTestId('workflowGraphNodeMenuPanel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowGraphNodeContextMenuAnchor')).not.toBeInTheDocument();
  });

  it('does not bubble clicks from the action cluster to the node wrapper', () => {
    const onWrapperClick = jest.fn();
    render(
      <div role="presentation" onClick={onWrapperClick}>
        <WorkflowGraphActionsContext.Provider value={{ edit: makeEdit() }}>
          <WorkflowGraphNode {...makeNodeProps()} />
        </WorkflowGraphActionsContext.Provider>
      </div>
    );

    fireEvent.click(screen.getByTestId('workflowGraphNodeMenuButton'));

    expect(onWrapperClick).not.toHaveBeenCalled();
  });

  it('does not bubble clicks from the run button to the node wrapper', () => {
    const onWrapperClick = jest.fn();
    const onStepRun = jest.fn();
    render(
      <div role="presentation" onClick={onWrapperClick}>
        <WorkflowGraphActionsContext.Provider value={{ canRunSteps: true, onStepRun }}>
          <WorkflowGraphNode {...makeNodeProps()} />
        </WorkflowGraphActionsContext.Provider>
      </div>
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: /Test Step/ }));
    fireEvent.click(screen.getByTestId('workflowGraphNodeRunStep'));

    expect(onStepRun).toHaveBeenCalledTimes(1);
    expect(onWrapperClick).not.toHaveBeenCalled();
  });

  it('anchors the ⋯ menu to the button, not a cursor position', () => {
    renderNode({}, false, { edit: makeEdit() });
    fireEvent.click(screen.getByTestId('workflowGraphNodeMenuButton'));
    expect(screen.getByTestId('workflowGraphNodeMenuPanel')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowGraphNodeContextMenuAnchor')).not.toBeInTheDocument();
  });

  it('positions the fallback source handle at ERROR_PORT_ALONG, matching the red anchor', () => {
    const { container } = renderNode({
      step: { 'on-failure': { fallback: [{ name: 'fb', type: 'console' }] } },
    });
    // `data-testid` here (not Kibana's `data-test-subj`) — see the Handle mock above.
    const handle = container.querySelector('[data-testid="handle-fallback"]') as HTMLElement;
    expect(handle).toBeInTheDocument();
    expect(handle).toHaveStyle({ left: ERROR_PORT_ALONG });
    expect(handle.style.right).toBe('');
  });

  it('tells React Flow to re-measure the node when a fallback is added', () => {
    // The `fallback` Handle only mounts once `hasFallback` is true. React Flow
    // measures a node's handles once and won't notice one added later without
    // a resize — so a freshly-added fallback edge fails to resolve its source
    // handle until something calls `updateNodeInternals` for this node.
    mockUpdateNodeInternals.mockClear();
    const { rerender } = renderNode({});
    // React Flow measures a freshly mounted node itself — no redundant call.
    expect(mockUpdateNodeInternals).not.toHaveBeenCalled();

    rerender(
      <WorkflowGraphActionsContext.Provider value={{}}>
        <WorkflowGraphNode
          {...makeNodeProps({
            step: { 'on-failure': { fallback: [{ name: 'fb', type: 'console' }] } },
          })}
        />
      </WorkflowGraphActionsContext.Provider>
    );
    expect(mockUpdateNodeInternals).toHaveBeenCalledWith('node-1');
  });

  it('tells React Flow to re-measure the node when it turns into an if step, and back', () => {
    // An `if` mounts `then` / `else` handles instead of the default one. The node id comes from the
    // step name, so changing the type in the YAML keeps the id: without a re-measure the branch
    // edges would lose their source handle.
    mockUpdateNodeInternals.mockClear();
    const { rerender } = renderNode({ stepType: 'http' });
    expect(mockUpdateNodeInternals).not.toHaveBeenCalled();

    const rerenderAs = (stepType: string) =>
      rerender(
        <WorkflowGraphActionsContext.Provider value={{}}>
          <WorkflowGraphNode {...makeNodeProps({ stepType })} />
        </WorkflowGraphActionsContext.Provider>
      );
    rerenderAs('if');
    expect(mockUpdateNodeInternals).toHaveBeenCalledTimes(1);
    expect(mockUpdateNodeInternals).toHaveBeenLastCalledWith('node-1');

    rerenderAs('http');
    expect(mockUpdateNodeInternals).toHaveBeenCalledTimes(2);
  });

  // `useWorkflowLayout` routes edges to these ids; an edge whose source handle is not mounted is
  // dropped by React Flow.
  it.each<[string, Partial<WorkflowGraphNodeData>, string[], string[]]>([
    ['a regular step', {}, [], ['then', 'else', 'step', 'fallback']],
    [
      'a step with an error route',
      { step: { 'on-failure': { fallback: [{ name: 'fb', type: 'console' }] } } },
      ['step', 'fallback'],
      ['then', 'else'],
    ],
    ['an if step', { stepType: 'if' }, ['then', 'else'], ['step', 'fallback']],
    [
      'an if step with an error route',
      { stepType: 'if', step: { 'on-failure': { fallback: [{ name: 'fb', type: 'console' }] } } },
      ['then', 'else', 'fallback'],
      ['step'],
    ],
  ])('mounts the source handles of %s', (_name, data, mounted, absent) => {
    const { container } = renderNode(data);
    // The `Handle` stub above renders `data-testid`, which is not the attribute `getByTestId` reads.
    const handle = (id: string) => container.querySelector(`[data-testid="handle-${id}"]`);

    for (const id of mounted) expect(handle(id)).not.toBeNull();
    for (const id of absent) expect(handle(id)).toBeNull();
  });

  it('re-measures on mount when the fallback handle is already present', () => {
    mockUpdateNodeInternals.mockClear();
    renderNode({ step: { 'on-failure': { fallback: [{ name: 'fb', type: 'console' }] } } });
    expect(mockUpdateNodeInternals).toHaveBeenCalledWith('node-1');
  });

  it('draws a solid border for fallback nodes (no dashed styling)', () => {
    renderNode({ fallbackOf: 'fetch' }, false, { edit: makeEdit() });
    const card = screen.getByRole('button', { name: /Test Step/ });
    expect(getComputedStyle(card).borderStyle).toBe('solid');
  });

  it('keeps a thin border and draws an outer primary ring when selected', () => {
    renderNode({}, true, { edit: makeEdit() });
    const card = screen.getByRole('button', { name: /Test Step/ });
    // Selection uses an outer ::after ring, so the card border stays thin.
    expect(getComputedStyle(card).borderStyle).toBe('solid');
    expect(getComputedStyle(card).borderWidth).not.toBe('2px');
  });

  it('deletes on Delete / Backspace and selects on Enter', () => {
    const edit = makeEdit();
    const onStepSelect = jest.fn();
    renderNode({}, false, { edit, onStepSelect });
    const card = screen.getByRole('button', { name: /Test Step/ });
    fireEvent.keyDown(card, { key: 'Delete' });
    expect(edit.onDeleteNode).toHaveBeenCalledWith('node-1');
    fireEvent.keyDown(card, { key: 'Enter' });
    expect(onStepSelect).toHaveBeenCalledWith('node-1');
  });

  it('leaves Enter, Space and Delete on a nested button to that button', () => {
    const edit = makeEdit();
    const onStepSelect = jest.fn();
    render(
      <WorkflowGraphActionsContext.Provider
        value={{ edit, onStepSelect, canRunSteps: true, onStepRun: jest.fn() }}
      >
        <WorkflowGraphNode
          {...makeNodeProps({
            portTargets: { fallbackTarget: { stepName: 'a', nodeId: 'node-1' } },
          })}
        />
      </WorkflowGraphActionsContext.Provider>
    );

    for (const testId of ['workflowGraphNodeRunStep', 'workflowGraphPort-error']) {
      const button = screen.getByTestId(testId);
      for (const key of ['Enter', ' ', 'Delete', 'Backspace']) {
        // `fireEvent` returns false when the handler cancelled the button's native activation.
        expect(fireEvent.keyDown(button, { key })).toBe(true);
      }
    }
    expect(onStepSelect).not.toHaveBeenCalled();
    expect(edit.onDeleteNode).not.toHaveBeenCalled();
  });

  it('shows the incomplete warning at the top-right for flagged nodes and never tints the border', () => {
    const { unmount } = renderNode({ configWarning: 'incomplete' }, false, {
      edit: makeEdit(),
    });
    const warning = screen.getByTestId('workflowGraphNodeIncomplete');
    expect(warning).toHaveAttribute('aria-label', 'Incomplete — required fields are missing');
    // Corner placement lives on the EuiToolTip anchor so the tooltip caret
    // tracks the badge, not a collapsed in-flow wrapper.
    expect(getComputedStyle(warning.parentElement!).position).toBe('absolute');
    expect(getComputedStyle(screen.getByRole('button', { name: /Test Step/ })).borderStyle).toBe(
      'solid'
    );
    unmount();
    renderNode({}, false, { edit: makeEdit() });
    expect(screen.queryByTestId('workflowGraphNodeIncomplete')).not.toBeInTheDocument();
  });

  it('uses misconfigured tooltip copy when the applied state is invalid', () => {
    renderNode({ configWarning: 'misconfigured' }, false, { edit: makeEdit() });
    expect(screen.getByTestId('workflowGraphNodeIncomplete')).toHaveAttribute(
      'aria-label',
      'Misconfigured — some fields have invalid values'
    );
  });
});

describe('WorkflowGraphNode render stability', () => {
  const edit = { onInsert: jest.fn(), onEditStep: jest.fn(), onDeleteNode: jest.fn() };

  const keyframeRuleCount = (): number =>
    Array.from(document.styleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .filter((rule) => rule.constructor.name === 'CSSKeyframesRule').length;

  it('does not re-render the card on pointer hover or focus movement', () => {
    const renderStepIcon = jest.fn(() => <span />);
    render(
      <WorkflowGraphActionsContext.Provider value={{ edit, renderStepIcon }}>
        <WorkflowGraphNode {...makeNodeProps()} />
      </WorkflowGraphActionsContext.Provider>
    );
    const card = screen.getByRole('button', { name: /Test Step/ });
    const rendersAtRest = renderStepIcon.mock.calls.length;

    fireEvent.mouseEnter(card);
    fireEvent.focus(card);
    fireEvent.blur(card);
    fireEvent.mouseLeave(card);

    expect(renderStepIcon).toHaveBeenCalledTimes(rendersAtRest);
  });

  it('keeps trailing actions mounted and reveals them from card hover / focus-within CSS', () => {
    renderNode({}, false, { edit });
    const trailing = screen.getByTestId('workflowGraphNodeTrailingActions');
    expect(getComputedStyle(trailing).opacity).toBe('0');
    expect(getComputedStyle(trailing).pointerEvents).toBe('none');

    const selectors = Array.from(document.styleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .map((rule) => (rule instanceof CSSStyleRule ? rule.selectorText : ''));
    expect(
      selectors.some((selector) => /:hover\s*>\s*\.workflowGraphNodeTrailingActions/.test(selector))
    ).toBe(true);
    expect(
      selectors.some((selector) =>
        /:focus-within\s*>\s*\.workflowGraphNodeTrailingActions/.test(selector)
      )
    ).toBe(true);
  });

  it('reveals trailing actions when selected or while the menu is open', () => {
    const { unmount } = renderNode({}, true, { edit });
    expect(getComputedStyle(screen.getByTestId('workflowGraphNodeTrailingActions')).opacity).toBe(
      '1'
    );
    unmount();

    renderNode({}, false, { edit });
    fireEvent.click(screen.getByTestId('workflowGraphNodeMenuButton'));
    expect(getComputedStyle(screen.getByTestId('workflowGraphNodeTrailingActions')).opacity).toBe(
      '1'
    );
  });

  it('shares one insert-flash keyframes definition across renders and nodes', () => {
    const { rerender } = renderNode({ flash: true });
    const afterFirst = keyframeRuleCount();
    expect(afterFirst).toBeGreaterThan(0);

    rerender(
      <WorkflowGraphActionsContext.Provider value={{ edit }}>
        <WorkflowGraphNode {...makeNodeProps({ flash: true, label: 'Other' })} />
      </WorkflowGraphActionsContext.Provider>
    );
    renderNode({ flash: true, label: 'Third' });

    expect(keyframeRuleCount()).toBe(afterFirst);
  });

  it('skips re-rendering when only another node-level value changes elsewhere', () => {
    const renderStepIcon = jest.fn(() => <span />);
    const actions = { renderStepIcon };
    const portTargets = { fallbackTarget: { stepName: 'a', nodeId: 'node-1' } };
    const { rerender } = render(
      <WorkflowGraphActionsContext.Provider value={actions}>
        <WorkflowGraphNode {...makeNodeProps({ portTargets })} />
      </WorkflowGraphActionsContext.Provider>
    );
    const rendersAtRest = renderStepIcon.mock.calls.length;

    // Same own values, fresh data object: the memo comparator must hold.
    rerender(
      <WorkflowGraphActionsContext.Provider value={actions}>
        <WorkflowGraphNode {...makeNodeProps({ portTargets })} />
      </WorkflowGraphActionsContext.Provider>
    );
    expect(renderStepIcon).toHaveBeenCalledTimes(rendersAtRest);

    // A changed own value does render.
    rerender(
      <WorkflowGraphActionsContext.Provider value={actions}>
        <WorkflowGraphNode {...makeNodeProps({ portTargets, configWarning: 'incomplete' })} />
      </WorkflowGraphActionsContext.Provider>
    );
    expect(renderStepIcon.mock.calls.length).toBeGreaterThan(rendersAtRest);
  });
});

describe('WorkflowGraphNode — collapsed section', () => {
  const collapsedData = (
    overrides: Partial<WorkflowGraphNodeData> = {}
  ): Partial<WorkflowGraphNodeData> => ({
    label: 'ingest_alerts',
    stepType: 'section',
    step: { title: 'Ingest the alerts' } as WorkflowGraphNodeData['step'],
    section: { memberStepNames: ['fetch', 'parse'] },
    ...overrides,
  });

  it('shows the title, falling back to the deslugified name', () => {
    renderNode(collapsedData());
    expect(screen.getByText('Ingest the alerts')).toBeInTheDocument();
  });

  it('falls back to the deslugified name without a title', () => {
    renderNode(collapsedData({ step: undefined }));
    expect(screen.getByText('Ingest Alerts')).toBeInTheDocument();
  });

  it('shows how many steps it hides, or that it is empty', () => {
    const { unmount } = renderNode(collapsedData());
    expect(screen.getByTestId('workflowGraphSectionCount')).toHaveTextContent('2 steps');
    unmount();

    renderNode(collapsedData({ section: { memberStepNames: ['only'] } }));
    expect(screen.getByTestId('workflowGraphSectionCount')).toHaveTextContent('1 step');
  });

  it('shows Empty for a section with no steps', () => {
    renderNode(collapsedData({ section: { memberStepNames: [] } }));
    expect(screen.getByTestId('workflowGraphSectionCount')).toHaveTextContent('Empty');
  });

  it('shows how many of its steps ran once there are executions', () => {
    renderNode(
      collapsedData({
        sectionProgress: { status: ExecutionStatus.RUNNING, ran: 2, total: 5 },
        stepExecution: { status: ExecutionStatus.RUNNING } as any,
      })
    );
    expect(screen.getByTestId('workflowGraphSectionCount')).toHaveTextContent('2 of 5 ran');
  });

  it('expands by the section name without selecting the node', () => {
    const onToggleSection = jest.fn();
    const onStepSelect = jest.fn();
    renderNode(collapsedData(), false, { onToggleSection, onStepSelect });

    const toggle = screen.getByTestId('workflowGraphSectionToggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAccessibleName('Expand section Ingest the alerts');
    fireEvent.click(toggle);

    expect(onToggleSection).toHaveBeenCalledWith('ingest_alerts');
    expect(onStepSelect).not.toHaveBeenCalled();
  });

  describe('extract to a workflow', () => {
    const editWith = (onExtractSection?: jest.Mock) => ({
      onInsert: jest.fn(),
      onEditStep: jest.fn(),
      onDeleteNode: jest.fn(),
      onExtractSection,
    });

    it('is in the ⋮ menu, and extracts by the node id', () => {
      const onExtractSection = jest.fn();
      renderNode(collapsedData(), false, { edit: editWith(onExtractSection) });

      const menuButton = screen.getByTestId('workflowGraphNodeMenuButton');
      fireEvent.click(menuButton);
      fireEvent.click(screen.getByTestId('workflowGraphNodeMenuExtract'));

      expect(onExtractSection).toHaveBeenCalledWith('node-1');
      expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    });

    it('is between Edit and Delete', () => {
      renderNode(collapsedData(), false, { edit: editWith(jest.fn()) });

      fireEvent.click(screen.getByTestId('workflowGraphNodeMenuButton'));

      const panel = screen.getByTestId('workflowGraphNodeMenuPanel');
      expect(
        Array.from(panel.querySelectorAll('button'), (item) => item.getAttribute('data-test-subj'))
      ).toEqual([
        'workflowGraphNodeMenuEdit',
        'workflowGraphNodeMenuExtract',
        'workflowGraphNodeMenuDelete',
      ]);
    });

    it('is not offered when the editor cannot extract', () => {
      renderNode(collapsedData(), false, { edit: editWith() });

      fireEvent.click(screen.getByTestId('workflowGraphNodeMenuButton'));

      expect(screen.queryByTestId('workflowGraphNodeMenuExtract')).not.toBeInTheDocument();
    });

    it('is not offered for a section with no steps', () => {
      renderNode(collapsedData({ section: { memberStepNames: [] } }), false, {
        edit: editWith(jest.fn()),
      });

      fireEvent.click(screen.getByTestId('workflowGraphNodeMenuButton'));

      expect(screen.queryByTestId('workflowGraphNodeMenuExtract')).not.toBeInTheDocument();
    });

    it('is never offered for an ordinary step', () => {
      renderNode({}, false, { edit: editWith(jest.fn()) });

      fireEvent.click(screen.getByTestId('workflowGraphNodeMenuButton'));

      expect(screen.queryByTestId('workflowGraphNodeMenuExtract')).not.toBeInTheDocument();
    });
  });

  it('puts the toggle to the left of the title, as an accordion does', () => {
    renderNode(collapsedData(), false, { onToggleSection: jest.fn() });

    const toggle = screen.getByTestId('workflowGraphSectionToggle');
    const title = screen.getByText('Ingest the alerts');

    // eslint-disable-next-line no-bitwise
    expect(toggle.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe('description', () => {
    const description = 'Pull alerts from the SIEM and drop duplicates before triage starts.';
    const withDescription = (value: unknown) =>
      collapsedData({
        step: { title: 'Ingest the alerts', description: value } as WorkflowGraphNodeData['step'],
      });

    it('is shown, with the full text on hover since it can be cut short', () => {
      renderNode(withDescription(description));

      const shown = screen.getByTestId('workflowGraphSectionDescription');
      expect(shown).toHaveTextContent(description);
      expect(shown).toHaveAttribute('title', description);
    });

    it('comes after the title and the count', () => {
      renderNode(withDescription(description));

      const shown = screen.getByTestId('workflowGraphSectionDescription');
      const count = screen.getByTestId('workflowGraphSectionCount');

      // eslint-disable-next-line no-bitwise
      expect(count.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it.each([[undefined], [''], ['   '], [42]])('is not shown when it is %p', (value) => {
      renderNode(withDescription(value));

      expect(screen.queryByTestId('workflowGraphSectionDescription')).not.toBeInTheDocument();
    });

    it('is not shown on an ordinary step, whatever it holds', () => {
      renderNode({
        label: 'plain',
        stepType: 'http',
        step: { description } as WorkflowGraphNodeData['step'],
      });

      expect(screen.queryByTestId('workflowGraphSectionDescription')).not.toBeInTheDocument();
    });
  });

  it('has no toggle without an onToggleSection handler', () => {
    renderNode(collapsedData());
    expect(screen.queryByTestId('workflowGraphSectionToggle')).not.toBeInTheDocument();
  });

  it('has no run action, since a section is not a runnable step', () => {
    renderNode(collapsedData(), false, { onStepRun: jest.fn(), canRunSteps: true });
    fireEvent.mouseEnter(screen.getByRole('button', { name: /Ingest the alerts/ }));
    expect(screen.queryByTestId('workflowGraphNodeRunStep')).not.toBeInTheDocument();
  });

  it('adds nothing section-specific to an ordinary step', () => {
    renderNode();
    expect(screen.queryByTestId('workflowGraphSectionToggle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowGraphSectionCount')).not.toBeInTheDocument();
  });
});
