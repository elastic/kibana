/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Component-level tests for WorkflowGraphEdge gate logic.
 *
 * Strategy: render WorkflowGraphEdge directly inside a minimal SVG container,
 * with EdgeLabelRenderer mocked to render children inline (instead of
 * portalling — jsdom has no real viewport so React Flow's portal container
 * never receives content).  getSmoothStepPath is also mocked to a deterministic
 * midpoint so fallback-path tests are reliable.
 */

import { cleanup, render, screen } from '@testing-library/react';
import { Position } from '@xyflow/react';
import type { EdgeProps } from '@xyflow/react';
import React from 'react';

// ---------------------------------------------------------------------------
// Mocks — registered before any import of the module under test.
// ---------------------------------------------------------------------------
jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    // Render labels inline so they appear in the normal DOM tree.
    // Use data-test-subj because Kibana's RTL setup configures testIdAttribute
    // to 'data-test-subj' (see kbn-jest/src/setup/react_testing_library.js).
    EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) => (
      <div data-test-subj="edge-label-renderer">{children}</div>
    ),
    // Return a deterministic midpoint so smooth-step fallback tests are precise.
    getSmoothStepPath: (opts: {
      sourceX: number;
      sourceY: number;
      targetX: number;
      targetY: number;
      [key: string]: unknown;
    }): [string, number, number] => {
      const midX = (opts.sourceX + opts.targetX) / 2;
      const midY = (opts.sourceY + opts.targetY) / 2;
      return [`M ${opts.sourceX} ${opts.sourceY} L ${opts.targetX} ${opts.targetY}`, midX, midY];
    },
  };
});

// ---------------------------------------------------------------------------
// Import after mock is registered.
// ---------------------------------------------------------------------------
import { WorkflowGraphEdge } from './workflow_graph_edge';

// ---------------------------------------------------------------------------
// Constants that mirror the implementation's FORK_BUS_TRUNK.
// ---------------------------------------------------------------------------
const FORK_BUS_TRUNK = 80;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEdgeProps(overrides: Partial<EdgeProps>): EdgeProps {
  return {
    id: 'test-edge',
    source: 'src',
    target: 'tgt',
    sourceX: 200,
    sourceY: 100,
    targetX: 300,
    targetY: 220,
    sourcePosition: Position.Bottom,
    targetPosition: Position.Top,
    selected: false,
    animated: false,
    interactionWidth: 20,
    data: {},
    style: {},
    markerEnd: undefined,
    markerStart: undefined,
    ...overrides,
  } as EdgeProps;
}

function renderSingleEdge(props: EdgeProps): void {
  render(
    <svg>
      <g>
        <WorkflowGraphEdge {...props} />
      </g>
    </svg>
  );
}

/**
 * Extract the Y translation from the latest label div's transform style.
 * Expected style: "…transform: translate(-50%, -50%) translate(Xpx, Ypx);…"
 */
function getLabelY(): number {
  const containers = screen.getAllByTestId('edge-label-renderer');
  const container = containers[containers.length - 1];
  const labelDiv = container.querySelector<HTMLElement>('div[style*="translate"]');
  if (!labelDiv) throw new Error('No label div with translate style found');
  const style = labelDiv.getAttribute('style') ?? '';
  const match = style.match(/translate\(-50%,\s*-50%\)\s*translate\([^,]+,\s*([\d.]+)px\)/);
  if (!match) throw new Error(`Could not parse labelY from style: "${style}"`);
  return parseFloat(match[1]);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

afterEach(() => {
  cleanup();
});

describe('WorkflowGraphEdge — fork bus routing gate', () => {
  describe('if/else branch labels render as dashed chips on the fork drop', () => {
    it('renders true/false as dashed chip labels on branch edges', () => {
      renderSingleEdge(
        makeEdgeProps({
          id: 'e-then',
          sourceX: 200,
          sourceY: 100,
          sourcePosition: Position.Bottom,
          targetX: 100,
          targetY: 220,
          targetPosition: Position.Top,
          data: { branchType: 'then', label: 'true' },
        })
      );
      expect(screen.queryByText('true')).toBeInTheDocument();

      cleanup();

      renderSingleEdge(
        makeEdgeProps({
          id: 'e-else',
          sourceX: 200,
          sourceY: 100,
          sourcePosition: Position.Bottom,
          targetX: 300,
          targetY: 380,
          targetPosition: Position.Top,
          data: { branchType: 'else', label: 'false' },
        })
      );
      expect(screen.queryByText('false')).toBeInTheDocument();
    });
  });

  describe('switch case labels remain aligned after the generalization', () => {
    it('aligns switch case labels on the same Y row (regression guard — TB)', () => {
      const sharedSource = { sourceX: 200, sourceY: 100, sourcePosition: Position.Bottom };

      renderSingleEdge(
        makeEdgeProps({
          id: 'e-caseA',
          ...sharedSource,
          targetX: 100,
          // Gap must clear FORK_BUS_TRUNK so both
          // branches keep the nominal bus (otherwise a nearer target pulls
          // busY up and misaligns labels).
          targetY: 280,
          targetPosition: Position.Top,
          data: { branchType: 'switch', label: 'caseA' },
        })
      );
      const yA = getLabelY();

      cleanup();

      renderSingleEdge(
        makeEdgeProps({
          id: 'e-caseB',
          ...sharedSource,
          targetX: 300,
          targetY: 380,
          targetPosition: Position.Top,
          data: { branchType: 'switch', label: 'caseB' },
        })
      );
      const yB = getLabelY();

      expect(Math.abs(yA - yB)).toBeLessThanOrEqual(1);
    });
  });

  describe('fallback guard — sub-trunk gap uses smooth-step', () => {
    it('falls back to smooth-step when the fork gap is below FORK_BUS_TRUNK (TB)', () => {
      // Target is only 10px below source — less than FORK_BUS_TRUNK=80.
      // Use a switch label so a pill still renders for coordinate assertions.
      renderSingleEdge(
        makeEdgeProps({
          id: 'e-small-gap',
          sourceX: 200,
          sourceY: 100,
          sourcePosition: Position.Bottom,
          targetX: 200,
          targetY: 110, // gap = 10, below FORK_BUS_TRUNK (80)
          targetPosition: Position.Top,
          data: { branchType: 'switch', label: 'case' },
        })
      );
      const y = getLabelY();

      const expectedSmoothStepY = (100 + 110) / 2; // 105
      const busY = 100 + FORK_BUS_TRUNK; // 180

      // Should use smooth-step midpoint, not bus anchor.
      expect(y).toBeCloseTo(expectedSmoothStepY, 0);
      expect(y).toBeLessThan(busY);
    });
  });

  describe('untagged edges remain on smooth-step', () => {
    it('uses smooth-step (midpoint label) when branchType and isMerge are both absent', () => {
      // An untagged edge (no branchType, no isMerge) must stay on smooth-step.
      // If it accidentally hit the fork bus or merge bus, the label would land
      // far from the smooth-step midpoint.
      renderSingleEdge(
        makeEdgeProps({
          id: 'e-merge',
          sourceX: 100,
          sourceY: 300,
          sourcePosition: Position.Bottom,
          targetX: 200,
          targetY: 500,
          targetPosition: Position.Top,
          data: { label: 'irrelevant' }, // no branchType, no isMerge
        })
      );
      const y = getLabelY();

      // Smooth-step midpoint: (300 + 500) / 2 = 400
      expect(y).toBeCloseTo((300 + 500) / 2, 0);
    });
  });
});

describe('WorkflowGraphEdge — merge bus routing (isMerge flag)', () => {
  // Coordinates from the offline layout probe of the real if_only topology:
  // placeholder at centerX=200, centerY=300; switch top at y=402.
  // busY = targetY_top − MERGE_BUS_TRUNK.
  // Import the live constant so trunk-length changes stay in sync.
  const { MERGE_BUS_TRUNK } = jest.requireActual('./workflow_graph_geometry') as {
    MERGE_BUS_TRUNK: number;
  };

  describe('TB — isMerge edge routes via merge bus', () => {
    it('routes an isMerge edge above gap threshold via merge bus, not smooth-step', () => {
      // placeholder → switch: sourceY=300, targetY=402, gap=102 > MERGE_BUS_TRUNK.
      // Merge bus busY = 402 − trunk. Smooth-step midY = (300+402)/2 = 351.
      // The rendered path should NOT land at the smooth-step midpoint.
      renderSingleEdge(
        makeEdgeProps({
          id: 'e-placeholder-merge',
          sourceX: 200,
          sourceY: 300,
          sourcePosition: Position.Bottom,
          targetX: 100,
          targetY: 402,
          targetPosition: Position.Top,
          data: { isMerge: true }, // no branchType — this is the merge flag
        })
      );
      // The path element should contain the busY, not the smooth-step midpoint (351).
      const path = document.querySelector('path.react-flow__edge-path');
      expect(path).not.toBeNull();
      const d = path?.getAttribute('d') ?? '';
      expect(d).toContain(String(402 - MERGE_BUS_TRUNK));
      expect(d).not.toContain('351');
    });

    it('falls back to smooth-step when isMerge gap is below MERGE_BUS_TRUNK', () => {
      // Gap = 10 < MERGE_BUS_TRUNK → smooth-step.
      renderSingleEdge(
        makeEdgeProps({
          id: 'e-small-merge',
          sourceX: 100,
          sourceY: 300,
          sourcePosition: Position.Bottom,
          targetX: 100,
          targetY: 310, // gap = 10
          targetPosition: Position.Top,
          data: { isMerge: true, label: 'x' },
        })
      );
      const y = getLabelY();
      // smooth-step midpoint = (300 + 310) / 2 = 305
      expect(y).toBeCloseTo((300 + 310) / 2, 0);
    });

    it('two isMerge edges sharing a target produce the same busY in their paths', () => {
      const target = { targetX: 100, targetY: 402, targetPosition: Position.Top };

      renderSingleEdge(
        makeEdgeProps({
          id: 'e-bye-merge',
          sourceX: 0,
          sourceY: 300,
          sourcePosition: Position.Bottom,
          ...target,
          data: { isMerge: true },
        })
      );
      const byePath = document.querySelector('path.react-flow__edge-path')?.getAttribute('d') ?? '';

      cleanup();

      renderSingleEdge(
        makeEdgeProps({
          id: 'e-placeholder-merge',
          sourceX: 200,
          sourceY: 300,
          sourcePosition: Position.Bottom,
          ...target,
          data: { isMerge: true },
        })
      );
      const placeholderPath =
        document.querySelector('path.react-flow__edge-path')?.getAttribute('d') ?? '';

      // Both paths must contain busY = 402 − 40 = 362
      const busY = 402 - MERGE_BUS_TRUNK;
      expect(byePath).toContain(String(busY));
      expect(placeholderPath).toContain(String(busY));
    });
  });

  describe('hideEndMarker suppresses the arrowhead', () => {
    it('omits markerEnd when hideEndMarker is true', () => {
      renderSingleEdge(
        makeEdgeProps({
          id: 'e-hidden-arrow',
          data: { branchType: 'else', label: 'false', hideEndMarker: true },
        })
      );
      const path = document.querySelector('path.react-flow__edge-path');
      expect(path?.getAttribute('marker-end')).toBeFalsy();
    });

    it('renders markerEnd when hideEndMarker is absent', () => {
      renderSingleEdge(
        makeEdgeProps({
          id: 'e-visible-arrow',
          data: { branchType: 'then', label: 'true' },
        })
      );
      const path = document.querySelector('path.react-flow__edge-path');
      expect(path?.getAttribute('marker-end')).toMatch(/url\(#arrow-/);
    });
  });
});

describe('WorkflowGraphEdge — branch label casing', () => {
  it('still renders non-if branch labels (e.g. switch cases)', () => {
    renderSingleEdge(
      makeEdgeProps({
        id: 'e-case-label',
        data: { branchType: 'switch', label: 'caseA' },
      })
    );
    expect(screen.getByText('caseA')).toBeInTheDocument();
  });

  it('renders a placeholder label for switch cases with an empty match value', () => {
    // A switch case with match: '' produces label=''. Without a placeholder,
    // showLabel = Boolean('') = false and the label pill is never rendered —
    // making it impossible for the user to distinguish the case on the canvas.
    renderSingleEdge(
      makeEdgeProps({
        id: 'e-empty-match',
        data: { branchType: 'switch', label: '' },
      })
    );
    expect(screen.getByText('""')).toBeInTheDocument();
  });
});

describe('WorkflowGraphEdge — on-failure route', () => {
  it('draws a dashed danger connector (ADR-0010: always dashed)', () => {
    renderSingleEdge(
      makeEdgeProps({
        id: 'e-failure',
        data: { isFailure: true, label: 'on failure' },
      })
    );
    const path = document.querySelector('path.react-flow__edge-path') as SVGPathElement | null;
    expect(path).not.toBeNull();
    // ADR-0010: failure edges are always dashed (transitions from borderBaseProminent to
    // danger once the lane has run — never solid).
    expect(path?.style.strokeDasharray).toBeTruthy();
    expect(screen.getByTestId('workflowGraphEdgeFailureLabel')).toBeInTheDocument();
  });
});

describe('WorkflowGraphEdge — pointer events', () => {
  it('never takes the pointer, so the add-step strip over the wire keeps hover on its centre line', () => {
    // React Flow lifts edges inside containers above the overlay layer; a hit-testable 1px stroke
    // would otherwise un-hover the strip exactly where the user aims.
    renderSingleEdge(makeEdgeProps({ id: 'e-plain', data: {} }));

    const path = document.querySelector('path.react-flow__edge-path') as SVGPathElement | null;
    expect(path?.style.pointerEvents).toBe('none');
  });
});

describe('WorkflowGraphEdge — execution state', () => {
  const labelOf = (): HTMLElement => screen.getByTestId('workflowGraphEdgeLabel');

  it('draws a traversed branch label in the colours of the traversed stroke', () => {
    renderSingleEdge(
      makeEdgeProps({
        id: 'e-then',
        data: { label: 'true', branchType: 'then', traversed: true },
      })
    );
    const path = document.querySelector('path.react-flow__edge-path') as SVGPathElement | null;
    const stroke = path?.style.stroke;
    cleanup();
    renderSingleEdge(
      makeEdgeProps({
        id: 'e-else',
        data: { label: 'false', branchType: 'else', traversed: false },
      })
    );
    const idleBorder = window.getComputedStyle(labelOf()).borderColor;
    cleanup();
    renderSingleEdge(
      makeEdgeProps({
        id: 'e-then',
        data: { label: 'true', branchType: 'then', traversed: true },
      })
    );

    expect(stroke).toBeTruthy();
    expect(window.getComputedStyle(labelOf()).borderColor).not.toBe(idleBorder);
    expect(window.getComputedStyle(labelOf()).borderColor.toLowerCase()).toBe(
      stroke?.toLowerCase()
    );
  });

  it('exposes whether the edge and its label are traversed', () => {
    renderSingleEdge(
      makeEdgeProps({
        id: 'e-then',
        data: { label: 'true', branchType: 'then', traversed: true },
      })
    );

    expect(screen.getByTestId('workflowGraphEdge-e-then')).toHaveAttribute(
      'data-traversed',
      'true'
    );
    expect(labelOf()).toHaveAttribute('data-traversed', 'true');
  });

  it('marks an edge that was not taken as not traversed', () => {
    renderSingleEdge(makeEdgeProps({ id: 'e-else', data: { label: 'false', branchType: 'else' } }));

    expect(screen.getByTestId('workflowGraphEdge-e-else')).toHaveAttribute(
      'data-traversed',
      'false'
    );
    expect(labelOf()).toHaveAttribute('data-traversed', 'false');
  });

  describe('a path that continued past a failed step', () => {
    const strokeOf = (data: Record<string, unknown>): string | undefined => {
      renderSingleEdge(makeEdgeProps({ id: 'e-stroke', data }));
      const path = document.querySelector('path.react-flow__edge-path') as SVGPathElement | null;
      const stroke = path?.style.stroke;
      cleanup();
      return stroke;
    };

    it('draws the edge in its own colour, even where it is also marked traversed', () => {
      const idle = strokeOf({ traversed: false });
      const taken = strokeOf({ traversed: true });
      const continued = strokeOf({ traversed: true, continued: true });

      expect(continued).toBeTruthy();
      expect(continued).not.toBe(idle);
      expect(continued).not.toBe(taken);
      expect(strokeOf({ traversed: false, continued: true })).toBe(continued);
    });

    it('draws the label pill in the same colour as the stroke', () => {
      const idle = strokeOf({ traversed: false });
      const continued = strokeOf({ traversed: false, continued: true });
      renderSingleEdge(
        makeEdgeProps({
          id: 'e-continued',
          data: { label: 'continued', traversed: false, continued: true },
        })
      );

      expect(labelOf()).toHaveTextContent('continued');
      expect(window.getComputedStyle(labelOf()).borderColor.toLowerCase()).toBe(
        continued?.toLowerCase()
      );
      expect(continued).not.toBe(idle);
    });

    it('exposes that the edge and its label continued', () => {
      renderSingleEdge(
        makeEdgeProps({
          id: 'e-continued',
          data: { label: 'continued', traversed: false, continued: true },
        })
      );

      expect(screen.getByTestId('workflowGraphEdge-e-continued')).toHaveAttribute(
        'data-continued',
        'true'
      );
      expect(labelOf()).toHaveAttribute('data-continued', 'true');
    });

    it('is not marked continued on an ordinary edge', () => {
      renderSingleEdge(makeEdgeProps({ id: 'e-plain', data: { traversed: true } }));

      expect(screen.getByTestId('workflowGraphEdge-e-plain')).toHaveAttribute(
        'data-continued',
        'false'
      );
    });
  });
});
