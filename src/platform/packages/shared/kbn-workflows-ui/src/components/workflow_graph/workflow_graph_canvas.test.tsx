/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { transparentize, useEuiTheme } from '@elastic/eui';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import { ensureWorkflowGraphEuiIcons } from './ensure_eui_icons';
import { WORKFLOWS_BOTTOM_BAR_HEIGHT, WORKFLOWS_CANVAS_CHROME_INSET } from './surface_radius';
import { SECTION_TOGGLE_WINDOW_MS } from './use_section_toggle_animation';
import { useWorkflowGraphActions } from './workflow_graph_actions_context';
import { WorkflowGraphCanvasWithoutProvider } from './workflow_graph_canvas';

jest.mock('./ensure_eui_icons', () => ({ ensureWorkflowGraphEuiIcons: jest.fn() }));

// Mutable state driving the mocked React Flow store. `let mock*` names are the
// only identifiers a jest factory may close over; they're read at render time
// (long after module init), so no TDZ issue.
let mockStoreWidth = 0;
let mockStoreHeight = 0;
let mockNodesInitialized = false;
let mockCapturedOnInit: ((instance: unknown) => void) | undefined;
let mockCapturedMinimapNodeColor:
  | ((node: { id: string; type?: string; data?: unknown }) => string)
  | undefined;

// A minimal two-node layout (trigger + one step). graphBounds derived from this:
// minX=0, minY=0, maxX=200, maxY=214 => centerX=100.
const mockNodes = [
  { id: 'trigger', type: 'trigger', position: { x: 0, y: 0 }, width: 200, height: 64, data: {} },
  { id: 'step1', type: 'step', position: { x: 0, y: 150 }, width: 200, height: 64, data: {} },
];
const EXPECTED_CENTER_X = 100;
// When set, `useWorkflowLayout` returns this array instead of `mockNodes`, so a
// test can hand the canvas a new `nodes` identity (a re-layout) on re-render.
let mockLayoutNodesOverride: Array<Record<string, unknown>> | undefined;
let mockLayoutError: string | undefined;

jest.mock('./use_workflow_layout', () => ({
  useWorkflowLayout: () => ({
    nodes: mockLayoutNodesOverride ?? mockNodes,
    edges: [],
    transformed: { nodeRefs: {}, edges: [], nodes: [] },
    layoutError: mockLayoutError,
  }),
}));

// Replace React Flow with light stand-ins: `ReactFlow` captures the `onInit`
// callback and interaction props, and renders its children; the store hooks
// return our controllable measured dimensions. jsdom never lays the canvas
// out, so injecting the dimensions through `useStore`/`useNodesInitialized`
// is the only way to exercise the "measured vs. not-yet-measured" branch.
let mockCapturedReactFlowProps: Record<string, unknown> | undefined;

jest.mock('@xyflow/react', () => ({
  ...jest.requireActual('@xyflow/react'),
  ReactFlow: ({
    onInit,
    children,
    ...rest
  }: {
    onInit?: (i: unknown) => void;
    children?: React.ReactNode;
    [key: string]: unknown;
  }) => {
    mockCapturedOnInit = onInit;
    mockCapturedReactFlowProps = rest;
    return <div data-test-subj="reactflow-mock">{children}</div>;
  },
  Background: () => null,
  MiniMap: ({ nodeColor }: { nodeColor?: typeof mockCapturedMinimapNodeColor }) => {
    mockCapturedMinimapNodeColor = nodeColor;
    return null;
  },
  Panel: ({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) => (
    <div data-mock-panel style={style}>
      {children}
    </div>
  ),
  Handle: () => null,
  useReactFlow: () => ({
    zoomIn: jest.fn(),
    zoomOut: jest.fn(),
    getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  }),
  useStore: (
    selector: (s: { width: number; height: number; transform: [number, number, number] }) => unknown
  ) => selector({ width: mockStoreWidth, height: mockStoreHeight, transform: [0, 0, 1] }),
  useNodesInitialized: () => mockNodesInitialized,
  ViewportPortal: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

const makeInstance = () => ({ setCenter: jest.fn(), fitView: jest.fn(), fitBounds: jest.fn() });

/** Flush the double-rAF used when centering after empty → structure. */
const flushHomeViewportRaf = async () => {
  await act(async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve());
      });
    });
  });
};

/** Workflow with at least one trigger — navigation chrome is visible. */
const structuredWorkflow = {
  version: '1' as const,
  name: 'structured',
  enabled: true,
  triggers: [{ type: 'manual' as const }],
  steps: [],
};

/** Empty creation state — no trigger and no steps. */
const emptyWorkflow = {
  version: '1' as const,
  name: 'empty',
  enabled: true,
  triggers: [],
  steps: [],
};

const baseProps = {
  workflow: structuredWorkflow,
  isYamlValid: true,
  onStepSelect: jest.fn(),
} as const;

const measureCanvas = () => {
  mockStoreWidth = 1200;
  mockStoreHeight = 900;
  mockNodesInitialized = true;
};

// jsdom never lays anything out, so the wrapper the viewport hook also gates on would always be
// 0×0. Model a laid-out container; a test can zero it to leave the canvas unmeasured.
let mockDomWidth = 1200;
let mockDomHeight = 900;
let clientWidthSpy: jest.SpyInstance | undefined;
let clientHeightSpy: jest.SpyInstance | undefined;

beforeEach(() => {
  mockDomWidth = 1200;
  mockDomHeight = 900;
  clientWidthSpy = jest
    .spyOn(Element.prototype, 'clientWidth', 'get')
    .mockImplementation(() => mockDomWidth);
  clientHeightSpy = jest
    .spyOn(Element.prototype, 'clientHeight', 'get')
    .mockImplementation(() => mockDomHeight);
});

afterEach(() => {
  clientWidthSpy?.mockRestore();
  clientHeightSpy?.mockRestore();
});

describe('WorkflowGraphCanvas initial centering', () => {
  beforeEach(() => {
    mockStoreWidth = 0;
    mockStoreHeight = 0;
    mockNodesInitialized = false;
    mockCapturedOnInit = undefined;
    mockCapturedReactFlowProps = undefined;
    mockLayoutNodesOverride = undefined;
    // Prior tests may splice this empty on failure — always restore a baseline.
    if (mockNodes.length === 0) {
      mockNodes.push(
        {
          id: 'trigger',
          type: 'trigger',
          position: { x: 0, y: 0 },
          width: 200,
          height: 64,
          data: {},
        },
        {
          id: 'step1',
          type: 'step',
          position: { x: 0, y: 150 },
          width: 200,
          height: 64,
          data: {},
        }
      );
    }
  });

  it('does not center the viewport until the canvas has been measured', () => {
    const instance = makeInstance();
    const { rerender } = render(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);

    // React Flow fires onInit before its ResizeObserver measures the container.
    act(() => mockCapturedOnInit!(instance));
    expect(instance.setCenter).not.toHaveBeenCalled();

    // Once the store reports real dimensions, centering runs.
    measureCanvas();
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);

    expect(instance.setCenter).toHaveBeenCalledTimes(1);
    expect(instance.setCenter).toHaveBeenCalledWith(
      EXPECTED_CENTER_X,
      expect.any(Number),
      expect.objectContaining({ zoom: 1 })
    );
  });

  it('centers exactly once even as dimensions keep updating', () => {
    const instance = makeInstance();
    const { rerender } = render(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    act(() => mockCapturedOnInit!(instance));

    measureCanvas();
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    expect(instance.setCenter).toHaveBeenCalledTimes(1);

    // A later resize (e.g. window resize) must not re-center over the user.
    mockStoreWidth = 1600;
    mockStoreHeight = 1000;
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    expect(instance.setCenter).toHaveBeenCalledTimes(1);
  });

  it('centers once under React StrictMode', () => {
    const instance = makeInstance();
    measureCanvas();
    const { rerender } = render(
      <React.StrictMode>
        <WorkflowGraphCanvasWithoutProvider {...baseProps} />
      </React.StrictMode>
    );
    act(() => mockCapturedOnInit!(instance));
    rerender(
      <React.StrictMode>
        <WorkflowGraphCanvasWithoutProvider {...baseProps} />
      </React.StrictMode>
    );

    expect(instance.setCenter).toHaveBeenCalledTimes(1);
  });

  it('signals ready without manual centering when fitView is set', () => {
    const onReady = jest.fn();
    const instance = makeInstance();
    measureCanvas();
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} fitView onReady={onReady} />);

    act(() => mockCapturedOnInit!(instance));

    expect(instance.setCenter).not.toHaveBeenCalled();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('does not re-center over a restored defaultViewport', () => {
    const onReady = jest.fn();
    const instance = makeInstance();
    measureCanvas();
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        defaultViewport={{ x: 10, y: 20, zoom: 1.5 }}
        onReady={onReady}
      />
    );

    act(() => mockCapturedOnInit!(instance));

    expect(instance.setCenter).not.toHaveBeenCalled();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('centers when the first node appears on an empty canvas', async () => {
    const saved = mockNodes.splice(0, mockNodes.length);
    const instance = makeInstance();
    measureCanvas();
    const { rerender } = render(
      <WorkflowGraphCanvasWithoutProvider {...baseProps} workflow={emptyWorkflow} />
    );
    act(() => mockCapturedOnInit!(instance));
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} workflow={emptyWorkflow} />);
    // Empty canvas stays at the default viewport — draft placement uses setCenter
    // at true node center, so we must not pre-home to the top frame.
    expect(instance.setCenter).not.toHaveBeenCalled();

    mockNodes.push(...saved);
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    await flushHomeViewportRaf();

    // First structure: true center of the trigger row (matches draft placement).
    expect(instance.setCenter).toHaveBeenCalled();
    expect(instance.setCenter).toHaveBeenCalledWith(
      EXPECTED_CENTER_X,
      32,
      expect.objectContaining({ zoom: 1, duration: 0 })
    );
  });

  it('signals ready once even when the layout keeps changing after the first structure', async () => {
    const onReady = jest.fn();
    const saved = mockNodes.splice(0, mockNodes.length);
    const instance = makeInstance();
    measureCanvas();
    const { rerender } = render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        workflow={emptyWorkflow}
        onReady={onReady}
      />
    );
    act(() => mockCapturedOnInit!(instance));
    expect(onReady).not.toHaveBeenCalled();

    mockNodes.push(...saved);
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} onReady={onReady} />);
    await flushHomeViewportRaf();

    // Each re-layout hands the canvas a new `nodes` array while the first-structure
    // centering window is still open.
    mockLayoutNodesOverride = mockNodes.map((n) => ({ ...n }));
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} onReady={onReady} />);
    mockLayoutNodesOverride = mockNodes.map((n) => ({ ...n }));
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} onReady={onReady} />);

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('centers after nodes initialize when the canvas started empty', async () => {
    const saved = mockNodes.splice(0, mockNodes.length);
    const instance = makeInstance();
    mockStoreWidth = 1200;
    mockStoreHeight = 900;
    mockNodesInitialized = false;

    const { rerender } = render(
      <WorkflowGraphCanvasWithoutProvider {...baseProps} workflow={emptyWorkflow} />
    );
    act(() => mockCapturedOnInit!(instance));
    expect(instance.setCenter).not.toHaveBeenCalled();

    mockNodes.push(...saved);
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);

    mockNodesInitialized = true;
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    await flushHomeViewportRaf();

    expect(instance.setCenter).toHaveBeenCalled();
    expect(instance.setCenter).toHaveBeenCalledWith(
      EXPECTED_CENTER_X,
      32,
      expect.objectContaining({ zoom: 1, duration: 0 })
    );
  });
});

// mockNodes: trigger at (0,0) 200×64 → home frame centerX=100, centerY=32, minY=0.
// measureCanvas() sets store width=1200 height=900. TOP_PADDING=80, INITIAL_ZOOM=1.
//
// TB: setCenter(centerX, minY + height/2 - TOP_PADDING) = setCenter(100, 370)
// LR: setCenter(minX + width/2 - TOP_PADDING, centerY) = setCenter(520, 32)
// ─── Unified viewport contract ────────────────────────────────────────────────
// The first time the graph is shown (initial centering) and clicking "Reset zoom"
// must land on exactly the same (x, y) position. Only the animation duration
// differs: 0 ms for the instant initial placement, 200 ms for the button.
describe('WorkflowGraphCanvas initial centering and Reset zoom are equivalent', () => {
  beforeEach(() => {
    mockStoreWidth = 0;
    mockStoreHeight = 0;
    mockNodesInitialized = false;
    mockCapturedOnInit = undefined;
  });

  it('TB layout: first open and Reset zoom call setCenter with the same (x, y)', () => {
    const instance = makeInstance();
    measureCanvas();
    const { rerender } = render(
      <WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls />
    );
    act(() => mockCapturedOnInit!(instance));
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls />);

    expect(instance.setCenter).toHaveBeenCalledTimes(1);
    const [initialX, initialY] = instance.setCenter.mock.calls[0];

    instance.setCenter.mockClear();

    fireEvent.click(screen.getByTestId('workflowCanvas-reset-zoom'));

    expect(instance.setCenter).toHaveBeenCalledTimes(1);
    const [resetX, resetY] = instance.setCenter.mock.calls[0];

    expect(resetX).toBe(initialX);
    expect(resetY).toBe(initialY);
    expect(initialX).toBe(100);
    expect(initialY).toBe(370);
  });

  it('LR layout: first open and Reset zoom call setCenter with the same (x, y)', () => {
    const instance = makeInstance();
    measureCanvas();
    const { rerender } = render(
      <WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls direction="LR" />
    );
    act(() => mockCapturedOnInit!(instance));
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls direction="LR" />);

    expect(instance.setCenter).toHaveBeenCalledTimes(1);
    const [initialX, initialY] = instance.setCenter.mock.calls[0];

    instance.setCenter.mockClear();

    fireEvent.click(screen.getByTestId('workflowCanvas-reset-zoom'));

    expect(instance.setCenter).toHaveBeenCalledTimes(1);
    const [resetX, resetY] = instance.setCenter.mock.calls[0];

    expect(resetX).toBe(initialX);
    expect(resetY).toBe(initialY);
    expect(initialX).toBe(520);
    expect(initialY).toBe(32);
  });
});

// React Flow also calls `onMoveEnd` for programmatic viewport changes (`setCenter` in the initial
// centering, panel focus, Reset zoom), with a null event. Forwarding those would hand the
// consumer a viewport the user never chose; restored as `defaultViewport` on remount, it skips
// the initial centering.
describe('WorkflowGraphCanvas handleMoveEnd event gate', () => {
  type MoveEnd = (
    event: MouseEvent | null,
    viewport: { x: number; y: number; zoom: number }
  ) => void;
  const capturedOnMoveEnd = (): MoveEnd => mockCapturedReactFlowProps?.onMoveEnd as MoveEnd;

  it('does not call onViewportChange when the event is null (programmatic viewport)', () => {
    const onViewportChange = jest.fn();
    render(
      <WorkflowGraphCanvasWithoutProvider {...baseProps} onViewportChange={onViewportChange} />
    );

    act(() => capturedOnMoveEnd()(null, { x: 0, y: 0, zoom: 1 }));

    expect(onViewportChange).not.toHaveBeenCalled();
  });

  it('calls onViewportChange when the event is a real MouseEvent (user gesture)', () => {
    const onViewportChange = jest.fn();
    render(
      <WorkflowGraphCanvasWithoutProvider {...baseProps} onViewportChange={onViewportChange} />
    );

    act(() => capturedOnMoveEnd()(new MouseEvent('mouseup'), { x: 10, y: 20, zoom: 1.5 }));

    expect(onViewportChange).toHaveBeenCalledWith({ x: 10, y: 20, zoom: 1.5 });
  });
});

describe('WorkflowGraphCanvas Reset zoom button', () => {
  beforeEach(() => {
    mockStoreWidth = 0;
    mockStoreHeight = 0;
    mockDomWidth = 0;
    mockDomHeight = 0;
    mockNodesInitialized = false;
    mockCapturedOnInit = undefined;
  });

  // Dimension fixtures are kept at 0 so the initial-centering effect (gated on
  // measuredWidth > 0) stays dormant — the only setCenter call is from the click.

  it('resets to trigger-near-top for TB (vertical) layout', () => {
    const instance = makeInstance();
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls />);
    act(() => mockCapturedOnInit!(instance));

    fireEvent.click(screen.getByTestId('workflowCanvas-reset-zoom'));

    expect(instance.setCenter).toHaveBeenCalledTimes(1);
    expect(instance.setCenter).toHaveBeenCalledWith(100, -80, { zoom: 1, duration: 200 });
  });

  it('resets to trigger-near-left for LR (horizontal) layout', () => {
    const instance = makeInstance();
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls direction="LR" />);
    act(() => mockCapturedOnInit!(instance));

    fireEvent.click(screen.getByTestId('workflowCanvas-reset-zoom'));

    expect(instance.setCenter).toHaveBeenCalledTimes(1);
    // Unmeasured canvas (width/height 0): x = minX − TOP_PADDING; y = trigger centerY.
    expect(instance.setCenter).toHaveBeenCalledWith(-80, 32, { zoom: 1, duration: 200 });
  });
});

describe('WorkflowGraphCanvas home framing uses the trigger rank', () => {
  beforeEach(() => {
    mockStoreWidth = 0;
    mockStoreHeight = 0;
    mockNodesInitialized = false;
    mockCapturedOnInit = undefined;
  });

  it('centers on triggers even when a wide downstream branch shifts the full AABB', () => {
    // Trigger centred; a wide step far to the right would pull full-graph centerX away.
    mockNodes.length = 0;
    mockNodes.push(
      {
        id: 'trigger',
        type: 'trigger',
        position: { x: 100, y: 0 },
        width: 200,
        height: 64,
        data: {},
      },
      { id: 'step1', type: 'step', position: { x: 800, y: 150 }, width: 400, height: 64, data: {} }
    );
    const instance = makeInstance();
    measureCanvas();
    const { rerender } = render(
      <WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls />
    );
    act(() => mockCapturedOnInit!(instance));
    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls />);

    // Trigger centerX = 100 + 200/2 = 200 (not full AABB center ~650).
    expect(instance.setCenter).toHaveBeenCalledWith(200, 370, { zoom: 1, duration: 0 });

    // Restore default mock nodes for later suites.
    mockNodes.length = 0;
    mockNodes.push(
      {
        id: 'trigger',
        type: 'trigger',
        position: { x: 0, y: 0 },
        width: 200,
        height: 64,
        data: {},
      },
      { id: 'step1', type: 'step', position: { x: 0, y: 150 }, width: 200, height: 64, data: {} }
    );
  });
});

describe('WorkflowGraphCanvas Fit to view button', () => {
  beforeEach(() => {
    mockStoreWidth = 0;
    mockStoreHeight = 0;
    mockNodesInitialized = false;
    mockCapturedOnInit = undefined;
  });

  it('calls fitBounds with graph bounds when the fit-to-view button is clicked', () => {
    const instance = makeInstance();
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls />);
    act(() => mockCapturedOnInit!(instance));

    fireEvent.click(screen.getByTestId('workflowCanvas-fit-view'));

    expect(instance.fitBounds).toHaveBeenCalledTimes(1);
    expect(instance.fitBounds).toHaveBeenCalledWith(
      { x: 0, y: 0, width: 200, height: 214 },
      { duration: 200, padding: 0.08 }
    );
  });
});

describe('WorkflowGraphCanvas minimap collapse', () => {
  beforeEach(() => {
    mockStoreWidth = 0;
    mockStoreHeight = 0;
    mockNodesInitialized = false;
    mockCapturedOnInit = undefined;
    mockCapturedReactFlowProps = undefined;
  });

  it('collapses the minimap and restores it from the expand control', () => {
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);

    fireEvent.click(screen.getByTestId('workflowCanvas-collapse-minimap'));
    expect(screen.queryByTestId('workflowCanvas-collapse-minimap')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowCanvas-expand-minimap')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('workflowCanvas-expand-minimap'));
    expect(screen.getByTestId('workflowCanvas-collapse-minimap')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowCanvas-expand-minimap')).not.toBeInTheDocument();
  });

  it('does not render minimap controls when the minimap is disabled', () => {
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} showMinimap={false} />);
    expect(screen.queryByTestId('workflowCanvas-collapse-minimap')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowCanvas-expand-minimap')).not.toBeInTheDocument();
  });
});

describe('WorkflowGraphCanvas add-step hint', () => {
  it('sits above the bottom bar, not under it', () => {
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        edit={{ onInsert: jest.fn(), onEditStep: jest.fn(), onDeleteNode: jest.fn() }}
      />
    );

    const panel = screen
      .getByTestId('workflowGraphCmdKCaption')
      .closest<HTMLElement>('[data-mock-panel]');
    expect(parseFloat(panel?.style.marginBottom ?? '0')).toBeGreaterThanOrEqual(
      WORKFLOWS_CANVAS_CHROME_INSET + WORKFLOWS_BOTTOM_BAR_HEIGHT
    );
  });
});

describe('WorkflowGraphCanvas creation-state chrome', () => {
  const edit = {
    onInsert: jest.fn(),
    onEditStep: jest.fn(),
    onDeleteNode: jest.fn(),
  };

  beforeEach(() => {
    mockStoreWidth = 0;
    mockStoreHeight = 0;
    mockNodesInitialized = false;
    mockCapturedOnInit = undefined;
    mockCapturedReactFlowProps = undefined;
  });

  it('shows zoom and minimap but keeps pan disabled on the default empty visual builder', () => {
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        workflow={emptyWorkflow}
        showZoomControls
        edit={edit}
      />
    );

    expect(screen.getByTestId('workflowCanvas-navChrome-zoom')).toBeInTheDocument();
    expect(screen.getByTestId('workflowCanvas-navChrome-minimap')).toBeInTheDocument();
    expect(screen.getByTestId('workflowCanvas-zoom-in')).toBeInTheDocument();
    expect(screen.getByTestId('workflowCanvas-collapse-minimap')).toBeInTheDocument();
    expect(mockCapturedReactFlowProps?.panOnDrag).toBe(false);
    expect(mockCapturedReactFlowProps?.panOnScroll).toBe(false);
    expect(mockCapturedReactFlowProps?.zoomOnPinch).toBe(true);
    expect(screen.getByTestId('workflowGraphEmptyAddTrigger')).toBeInTheDocument();
    expect(screen.getByTestId('workflowGraphEmptyWelcome')).toBeInTheDocument();
  });

  it('hides zoom and minimap and disables pan/zoom when a creation emptyState owns the canvas', () => {
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        workflow={emptyWorkflow}
        showZoomControls
        edit={edit}
        emptyState={<div data-test-subj="customEmptyState">{'Create me'}</div>}
      />
    );

    expect(screen.queryByTestId('workflowCanvas-navChrome-zoom')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowCanvas-navChrome-minimap')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowCanvas-zoom-in')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowCanvas-collapse-minimap')).not.toBeInTheDocument();
    expect(mockCapturedReactFlowProps?.panOnDrag).toBe(false);
    expect(mockCapturedReactFlowProps?.panOnScroll).toBe(false);
    expect(mockCapturedReactFlowProps?.zoomOnPinch).toBe(false);
    expect(screen.getByTestId('customEmptyState')).toBeInTheDocument();
  });

  it('shows navigation chrome and enables pan/zoom once structure exists', () => {
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} showZoomControls />);

    expect(screen.getByTestId('workflowCanvas-navChrome-zoom')).toBeInTheDocument();
    expect(screen.getByTestId('workflowCanvas-navChrome-minimap')).toBeInTheDocument();
    expect(screen.getByTestId('workflowCanvas-zoom-in')).toBeInTheDocument();
    expect(screen.getByTestId('workflowCanvas-collapse-minimap')).toBeInTheDocument();
    expect(mockCapturedReactFlowProps?.panOnDrag).toBe(true);
    expect(mockCapturedReactFlowProps?.panOnScroll).toBe(true);
    expect(mockCapturedReactFlowProps?.zoomOnPinch).toBe(true);
  });

  it('shows chrome for trigger-only workflows', () => {
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        workflow={{ ...structuredWorkflow, steps: [] }}
        showZoomControls
      />
    );
    expect(screen.getByTestId('workflowCanvas-navChrome-zoom')).toBeInTheDocument();
    expect(screen.getByTestId('workflowCanvas-navChrome-minimap')).toBeInTheDocument();
  });

  it('renders a custom emptyState when the workflow has no structure', () => {
    const emptyStateEdit = {
      onInsert: jest.fn(),
      onEditStep: jest.fn(),
      onDeleteNode: jest.fn(),
    };
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        workflow={emptyWorkflow}
        edit={emptyStateEdit}
        emptyState={<div data-test-subj="customEmptyState">{'Create me'}</div>}
      />
    );
    expect(screen.getByTestId('customEmptyState')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowGraphEmptyAddTrigger')).not.toBeInTheDocument();
  });

  it('hides the empty state while a pending insert draft is on the canvas', () => {
    const emptyStateEdit = {
      onInsert: jest.fn(),
      onEditStep: jest.fn(),
      onDeleteNode: jest.fn(),
    };
    measureCanvas();
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        workflow={emptyWorkflow}
        edit={emptyStateEdit}
        emptyState={<div data-test-subj="customEmptyState">{'Create me'}</div>}
        pendingInsert={{ phase: 'choosing', context: { mode: 'step' } }}
      />
    );
    expect(screen.queryByTestId('customEmptyState')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowGraphPendingNode')).toBeInTheDocument();
  });
});

describe('WorkflowGraphCanvas section toggle animation', () => {
  const ToggleButton = () => {
    const { onToggleSection } = useWorkflowGraphActions();
    return (
      <button type="button" data-test-subj="toggleSection" onClick={() => onToggleSection?.('box')}>
        {'toggle'}
      </button>
    );
  };

  beforeEach(() => {
    jest.useFakeTimers();
    window.matchMedia = jest.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('marks the canvas as animating from the toggle until the new layout has had time to play', () => {
    const onToggleSection = jest.fn();
    const props = { ...baseProps, onToggleSection, toolbar: <ToggleButton /> };
    const { rerender } = render(<WorkflowGraphCanvasWithoutProvider {...props} />);
    const canvas = screen.getByTestId('workflowGraphCanvas');
    expect(canvas).not.toHaveAttribute('data-section-toggling');

    fireEvent.click(screen.getByTestId('toggleSection'));

    expect(onToggleSection).toHaveBeenCalledWith('box');
    expect(canvas).toHaveAttribute('data-section-toggling');

    // The layout takes a while to arrive; the animation waits for it.
    act(() => {
      jest.advanceTimersByTime(SECTION_TOGGLE_WINDOW_MS * 3);
    });
    expect(canvas).toHaveAttribute('data-section-toggling');

    mockLayoutNodesOverride = mockNodes.map((n) => ({ ...n }));
    rerender(<WorkflowGraphCanvasWithoutProvider {...props} />);
    act(() => {
      // One frame to show the new layout, then the window the transitions play in.
      jest.advanceTimersByTime(16 + SECTION_TOGGLE_WINDOW_MS);
    });
    expect(canvas).not.toHaveAttribute('data-section-toggling');
  });

  it('still toggles, without animating, for reduced motion', () => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: true }) as typeof window.matchMedia;
    const onToggleSection = jest.fn();
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        onToggleSection={onToggleSection}
        toolbar={<ToggleButton />}
      />
    );

    fireEvent.click(screen.getByTestId('toggleSection'));

    expect(onToggleSection).toHaveBeenCalledWith('box');
    expect(screen.getByTestId('workflowGraphCanvas')).not.toHaveAttribute('data-section-toggling');
  });

  describe('from the keyboard', () => {
    const sectionNode = (name: string, collapsed: boolean) => ({
      id: name,
      type: collapsed ? 'step' : 'sectionGroup',
      position: { x: 0, y: 0 },
      data: {
        label: name,
        stepType: 'section',
        ...(collapsed ? { section: { memberStepNames: ['a'] } } : {}),
      },
    });

    afterEach(() => {
      mockLayoutNodesOverride = undefined;
    });

    it('collapses the sections, animating as a click does', () => {
      mockLayoutNodesOverride = [sectionNode('box', false), sectionNode('other', true)];
      const onSetSectionsCollapsed = jest.fn();
      render(
        <WorkflowGraphCanvasWithoutProvider
          {...baseProps}
          onSetSectionsCollapsed={onSetSectionsCollapsed}
        />
      );

      fireEvent.keyDown(window, { code: 'BracketLeft', key: '[', metaKey: true, altKey: true });

      expect(onSetSectionsCollapsed).toHaveBeenCalledWith(['box'], true);
      expect(screen.getByTestId('workflowGraphCanvas')).toHaveAttribute('data-section-toggling');
    });

    it('expands the sections', () => {
      mockLayoutNodesOverride = [sectionNode('box', false), sectionNode('other', true)];
      const onSetSectionsCollapsed = jest.fn();
      render(
        <WorkflowGraphCanvasWithoutProvider
          {...baseProps}
          onSetSectionsCollapsed={onSetSectionsCollapsed}
        />
      );

      fireEvent.keyDown(window, { code: 'BracketRight', key: ']', metaKey: true, altKey: true });

      expect(onSetSectionsCollapsed).toHaveBeenCalledWith(['other'], false);
    });

    it('acts on the selected section only', () => {
      mockLayoutNodesOverride = [sectionNode('box', false), sectionNode('other', false)];
      const onSetSectionsCollapsed = jest.fn();
      render(
        <WorkflowGraphCanvasWithoutProvider
          {...baseProps}
          selectedStepId="other"
          onSetSectionsCollapsed={onSetSectionsCollapsed}
        />
      );

      fireEvent.keyDown(window, { code: 'BracketLeft', key: '[', metaKey: true, altKey: true });

      expect(onSetSectionsCollapsed).toHaveBeenCalledWith(['other'], true);
    });

    it('does nothing when the caller gave no handler', () => {
      mockLayoutNodesOverride = [sectionNode('box', false)];
      render(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);

      fireEvent.keyDown(window, { code: 'BracketLeft', key: '[', metaKey: true, altKey: true });

      expect(screen.getByTestId('workflowGraphCanvas')).not.toHaveAttribute(
        'data-section-toggling'
      );
    });
  });

  it('offers no toggle when the caller gave none', () => {
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} toolbar={<ToggleButton />} />);

    // The button calls an undefined handler: nothing happens, and nothing is marked.
    fireEvent.click(screen.getByTestId('toggleSection'));

    expect(screen.getByTestId('workflowGraphCanvas')).not.toHaveAttribute('data-section-toggling');
  });
});

describe('WorkflowGraphCanvas section marquee', () => {
  const edit = {
    onInsert: jest.fn(),
    onEditStep: jest.fn(),
    onDeleteNode: jest.fn(),
  };

  it('hints at Shift+drag when the editor can wrap steps in a section', () => {
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        edit={{ ...edit, onWrapInSection: jest.fn() }}
      />
    );

    expect(screen.getByTestId('workflowGraphMarqueeCaption')).toHaveTextContent(
      'Shift+drag to group steps into a section'
    );
  });

  it('has no hint when the editor cannot wrap, or the canvas is read-only', () => {
    const { unmount } = render(<WorkflowGraphCanvasWithoutProvider {...baseProps} edit={edit} />);
    expect(screen.queryByTestId('workflowGraphMarqueeCaption')).not.toBeInTheDocument();
    unmount();

    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    expect(screen.queryByTestId('workflowGraphMarqueeCaption')).not.toBeInTheDocument();
  });
});

describe('WorkflowGraphCanvas node click routing', () => {
  beforeEach(() => {
    mockStoreWidth = 0;
    mockStoreHeight = 0;
    mockNodesInitialized = false;
    mockCapturedOnInit = undefined;
    mockCapturedReactFlowProps = undefined;
    mockLayoutNodesOverride = undefined;
  });

  const clickNode = (node: { id: string; type?: string; data: Record<string, unknown> }) => {
    const onNodeClick = mockCapturedReactFlowProps?.onNodeClick;
    if (typeof onNodeClick !== 'function') throw new Error('onNodeClick was not wired');
    act(() => onNodeClick({}, node));
  };

  it('selects a step once and reports its type', () => {
    const onStepSelect = jest.fn();
    const onNodeClick = jest.fn();
    render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        onStepSelect={onStepSelect}
        onNodeClick={onNodeClick}
      />
    );

    clickNode({ id: 'step1', type: 'step', data: { stepType: 'http' } });

    expect(onStepSelect).toHaveBeenCalledTimes(1);
    expect(onStepSelect).toHaveBeenCalledWith('step1');
    expect(onNodeClick).toHaveBeenCalledWith('step1', 'http');
  });
});

describe('WorkflowGraphCanvas render error boundary', () => {
  beforeEach(() => {
    mockStoreWidth = 0;
    mockStoreHeight = 0;
    mockNodesInitialized = false;
    mockCapturedOnInit = undefined;
    mockCapturedReactFlowProps = undefined;
    mockLayoutNodesOverride = undefined;
  });

  const Exploding = ({ shouldThrow }: { shouldThrow: boolean }) => {
    if (shouldThrow) throw new Error('boom');
    return <div data-test-subj="healthyToolbar" />;
  };

  it('shows the error callout when the layout fails, instead of an empty canvas', () => {
    mockLayoutError = 'cyclic compound graph';
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);

    expect(screen.getByTestId('workflowGraphLayoutErrorCallout')).toHaveTextContent(
      'Workflow graph could not be displayed'
    );
    expect(screen.getByTestId('workflowGraphLayoutErrorCallout')).toHaveTextContent(
      'cyclic compound graph'
    );
    mockLayoutError = undefined;
  });

  it('shows no layout error callout when the layout succeeds', () => {
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    expect(screen.queryByTestId('workflowGraphLayoutErrorCallout')).not.toBeInTheDocument();
  });

  it('shows the error callout when a graph child throws and recovers once the workflow changes', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    const onLayoutFailed = jest.fn();
    const { rerender } = render(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        onLayoutFailed={onLayoutFailed}
        toolbar={<Exploding shouldThrow />}
      />
    );
    expect(screen.getByText('Workflow graph could not be displayed')).toBeInTheDocument();
    expect(onLayoutFailed).toHaveBeenCalledWith('boom');

    // Same workflow identity: the boundary must not retry on unrelated re-renders.
    rerender(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        onLayoutFailed={onLayoutFailed}
        toolbar={<Exploding shouldThrow={false} />}
      />
    );
    expect(screen.getByText('Workflow graph could not be displayed')).toBeInTheDocument();

    rerender(
      <WorkflowGraphCanvasWithoutProvider
        {...baseProps}
        workflow={{ ...structuredWorkflow, name: 'fixed' }}
        onLayoutFailed={onLayoutFailed}
        toolbar={<Exploding shouldThrow={false} />}
      />
    );

    expect(screen.queryByText('Workflow graph could not be displayed')).not.toBeInTheDocument();
    expect(screen.getByTestId('healthyToolbar')).toBeInTheDocument();
    consoleError.mockRestore();
  });
});

describe('WorkflowGraphCanvas EUI icon seeding', () => {
  beforeEach(() => {
    jest.mocked(ensureWorkflowGraphEuiIcons).mockClear();
  });

  it('seeds EUI icons exactly once on first render, not again on re-render', () => {
    const { rerender } = render(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    expect(ensureWorkflowGraphEuiIcons).toHaveBeenCalledTimes(1);

    rerender(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    expect(ensureWorkflowGraphEuiIcons).toHaveBeenCalledTimes(1);
  });
});

describe('WorkflowGraphCanvas minimap node colour', () => {
  const group = (id: string, stepType: string, parentId?: string, data: object = {}) => ({
    id,
    type: 'foreachGroup',
    parentId,
    position: { x: 0, y: 0 },
    width: 400,
    height: 400,
    data: { stepType, ...data },
  });

  const renderMinimapNodeColor = () => {
    render(<WorkflowGraphCanvasWithoutProvider {...baseProps} />);
    return mockCapturedMinimapNodeColor!;
  };

  const getColors = () => renderHook(() => useEuiTheme()).result.current.euiTheme.colors;

  beforeEach(() => {
    mockCapturedMinimapNodeColor = undefined;
    mockLayoutNodesOverride = [
      group('loop1', 'foreach'),
      group('loop2', 'while', 'loop1'),
      group('loop3', 'foreach', 'loop2'),
      group('failedLoop', 'while', undefined, { stepExecution: { status: 'failed' } }),
      { id: 'inner', type: 'step', parentId: 'loop3', position: { x: 0, y: 0 }, data: {} },
      {
        id: 'failedStep',
        type: 'step',
        position: { x: 0, y: 0 },
        data: { stepExecution: { status: 'failed' } },
      },
      { id: 'trigger', type: 'trigger', position: { x: 0, y: 0 }, data: { isTrigger: true } },
      { id: 'lane', type: 'bypassLane', position: { x: 0, y: 0 }, data: {} },
    ];
  });

  afterEach(() => {
    mockLayoutNodesOverride = undefined;
  });

  it('tints loop containers by nesting depth, whatever the loop step type', () => {
    const nodeColor = renderMinimapNodeColor();
    const { primary } = getColors();

    expect(nodeColor({ id: 'loop1', type: 'foreachGroup' })).toBe(transparentize(primary, 0.2));
    expect(nodeColor({ id: 'loop2', type: 'foreachGroup' })).toBe(transparentize(primary, 0.35));
  });

  it('paints containers nested three levels deep or more as solid primary', () => {
    const nodeColor = renderMinimapNodeColor();

    expect(nodeColor({ id: 'loop3', type: 'foreachGroup' })).toBe(getColors().primary);
  });

  it('ignores execution status for loop containers', () => {
    const nodeColor = renderMinimapNodeColor();
    const { primary } = getColors();

    expect(
      nodeColor({
        id: 'failedLoop',
        type: 'foreachGroup',
        data: { stepType: 'while', stepExecution: { status: 'failed' } },
      })
    ).toBe(transparentize(primary, 0.2));
  });

  it('keeps the existing colours for non-container nodes', () => {
    const nodeColor = renderMinimapNodeColor();
    const { primary, danger, accent } = getColors();

    expect(nodeColor({ id: 'inner', type: 'step', data: {} })).toBe(primary);
    expect(
      nodeColor({ id: 'failedStep', type: 'step', data: { stepExecution: { status: 'failed' } } })
    ).toBe(danger);
    expect(nodeColor({ id: 'trigger', type: 'trigger', data: { isTrigger: true } })).toBe(accent);
    expect(nodeColor({ id: 'lane', type: 'bypassLane' })).toBe('transparent');
  });
});
