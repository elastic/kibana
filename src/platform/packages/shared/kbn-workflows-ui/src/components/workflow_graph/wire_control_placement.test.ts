/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Invariant: every wire-control button must:
 *   R1 – not overlap a step or trigger node card.
 *   R2 – for fork-head terminals, sit at least WIRE_CONTROL_CLEARANCE past the
 *        chip edge on the main axis (segmentStart.y in TB, segmentStart.x in LR).
 *   R3 – for branch-tail terminals, sit at least WIRE_CONTROL_CLEARANCE above the
 *        merge bus (target entry − MERGE_BUS_TRUNK).
 *
 * These tests are written RED-first: they describe invariants that are violated
 * by the current code and serve as the acceptance criterion for the fix.
 */

import type { Edge, Node } from '@xyflow/react';
import { transformWorkflowToGraph } from '@kbn/workflows';
import type { LayoutDirection, WorkflowYaml } from '@kbn/workflows';
import { computeInsertionPoints } from './compute_insertion_points';
import { computeWireInsertionControls } from './compute_wire_insertion_controls';
import { absoluteNodeBounds, MERGE_BUS_TRUNK } from './workflow_graph_geometry';
import { computeWorkflowLayout } from './workflow_layout_pipeline';

// ── constants (stay in sync with the production values) ──────────────────────
const WIRE_CONTROL_SIZE = 22; // from workflow_graph_wire_split_control.tsx
const WIRE_CONTROL_CLEARANCE = 14;

// ── helpers ───────────────────────────────────────────────────────────────────

const minimal = (overrides: Partial<WorkflowYaml> = {}): WorkflowYaml =>
  ({
    name: 'wf',
    enabled: true,
    triggers: [{ type: 'manual', enabled: true }],
    steps: [],
    ...overrides,
  }) as unknown as WorkflowYaml;

/**
 * Convert DagPositionedNode[] to minimal React Flow Node[] so absoluteNodeBounds
 * works. Inner nodes of foreach groups have positions relative to the parent —
 * exactly what use_workflow_layout.ts does at runtime.
 */
const toReactFlowNodes = (
  transformed: ReturnType<typeof transformWorkflowToGraph>,
  layout: ReturnType<typeof computeWorkflowLayout>
): Node[] => {
  const positionedById = new Map(layout.nodes.map((n) => [n.id, n]));

  // Build innerNodeToGroupId from the transform (mirrors use_workflow_layout.ts).
  const innerNodeToGroupId = new Map<string, string>();
  for (const g of transformed.foreachGroups) {
    for (const n of g.innerNodes) innerNodeToGroupId.set(n.id, g.id);
    for (const n of g.bypassLaneNodes) innerNodeToGroupId.set(n.id, g.id);
  }

  const allIds = [
    ...transformed.nodes.map((n) => n.id),
    ...transformed.bypassLaneNodes.map((n) => n.id),
    ...transformed.foreachGroups.flatMap((g) => [
      ...g.innerNodes.map((n) => n.id),
      ...g.bypassLaneNodes.map((n) => n.id),
    ]),
  ];

  return allIds.flatMap((id) => {
    const pos = positionedById.get(id);
    if (!pos) return [];
    const parentId = innerNodeToGroupId.get(id);
    const parentPos = parentId ? positionedById.get(parentId) : undefined;
    const position = parentPos
      ? { x: pos.x - parentPos.x, y: pos.y - parentPos.y }
      : { x: pos.x, y: pos.y };
    // Derive a minimal type so card checks work: step or trigger from nodeRefs.
    const ref = transformed.nodeRefs[id];
    const type =
      ref?.kind === 'trigger'
        ? 'trigger'
        : id.includes('bypass') || id.includes('join')
          ? 'bypassLane'
          : transformed.foreachGroups.some((g) => g.id === id)
            ? 'foreachGroup'
            : 'step';
    return [{ id, type, position, parentId, width: pos.width, height: pos.height } as Node];
  });
};

/**
 * Build React Flow edges with `data.branchType` / `data.branchIndex` / `data.isMerge`
 * so that `isForkEdge` / `isMergeEdge` work inside computeWireInsertionControls.
 * The layout result carries only node positions, not domain data.
 * Mirrors the edge-mapping logic in use_workflow_layout.ts.
 */
const toReactFlowEdges = (transformed: ReturnType<typeof transformWorkflowToGraph>): Edge[] => {
  const allDomainEdges = [
    ...transformed.edges,
    ...transformed.foreachGroups.flatMap((g) => g.innerEdges),
  ];
  // Build mergeNodeIds: targets with more than one incoming edge (fan-in).
  const incomingCount = new Map<string, number>();
  for (const e of allDomainEdges) {
    incomingCount.set(e.target, (incomingCount.get(e.target) ?? 0) + 1);
  }
  const mergeNodeIds = new Set(
    [...incomingCount.entries()].filter(([, c]) => c > 1).map(([id]) => id)
  );
  return allDomainEdges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    data: {
      branchType: e.branchType,
      branchIndex: e.branchIndex,
      label: e.label,
      isMerge: mergeNodeIds.has(e.target),
      isFailure: e.isFailure,
    },
  })) as unknown as Edge[];
};

const runLayout = (yaml: WorkflowYaml, direction: LayoutDirection = 'TB') => {
  const transformed = transformWorkflowToGraph(yaml);
  const layout = computeWorkflowLayout(transformed, { direction });
  const rfNodes = toReactFlowNodes(transformed, layout);
  const rfEdges = toReactFlowEdges(transformed);
  const insertionPoints = computeInsertionPoints(yaml, transformed);
  const controls = computeWireInsertionControls({
    nodes: rfNodes,
    edges: rfEdges,
    insertionPoints,
    direction,
    forkNodeToJoinId: transformed.forkNodeToJoinId,
  });
  return { layout, rfNodes, rfEdges, transformed, insertionPoints, controls };
};

/** Half-size button box around a centre point. */
const btnBox = (cx: number, cy: number) => ({
  l: cx - WIRE_CONTROL_SIZE / 2,
  r: cx + WIRE_CONTROL_SIZE / 2,
  t: cy - WIRE_CONTROL_SIZE / 2,
  b: cy + WIRE_CONTROL_SIZE / 2,
});

/** True when two [min, max] intervals overlap. */
const intervalsOverlap = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && a1 > b0;

const cardNodes = (nodes: Node[]) => nodes.filter((n) => n.type === 'step' || n.type === 'trigger');

interface R1Violation {
  ctrlId: string;
  nodeId: string;
}

interface R2Violation {
  ctrlId: string;
  chipBottom: number;
  btnTop: number;
}

interface R3Violation {
  ctrlId: string;
  busMain: number;
  btnFarEdge: number;
}

interface R4Violation {
  ctrlId: string;
  centreCross: number;
  wireCross: number;
}

/** Edge id behind a control id, for the two prefixes a per-edge control can carry. */
const edgeIdOfControl = (ctrlId: string): string | undefined => {
  const prefix = ['terminal:branch-tail:', 'wire:'].find((p) => ctrlId.startsWith(p));
  return prefix ? ctrlId.slice(prefix.length) : undefined;
};

const ON_WIRE_TOLERANCE = 0.5;

const checkPlacements = (
  controls: ReturnType<typeof computeWireInsertionControls>,
  nodes: Node[],
  edges: Edge[],
  direction: LayoutDirection = 'TB',
  chipClearance: number = WIRE_CONTROL_CLEARANCE
): { r1: R1Violation[]; r2: R2Violation[]; r3: R3Violation[]; r4: R4Violation[] } => {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edgeById = new Map(edges.map((e) => [e.id, e]));
  const cards = cardNodes(nodes);
  const r1: R1Violation[] = [];
  const r2: R2Violation[] = [];
  const r3: R3Violation[] = [];
  const r4: R4Violation[] = [];

  for (const ctrl of controls) {
    const btn = btnBox(ctrl.centre.x, ctrl.centre.y);

    // R4: a control owned by a merge (fan-in) edge must sit on the drawn wire. The merge bus
    // drops straight from the source exit, so the + must share the source's cross-axis
    // coordinate (x in TB, y in LR) — a straight-line midpoint to the target is off the wire.
    const ownerEdgeId = edgeIdOfControl(ctrl.id);
    const ownerEdge = ownerEdgeId ? edgeById.get(ownerEdgeId) : undefined;
    if ((ownerEdge?.data as { isMerge?: boolean } | undefined)?.isMerge === true) {
      const centreCross = direction === 'LR' ? ctrl.centre.y : ctrl.centre.x;
      const wireCross = direction === 'LR' ? ctrl.segmentStart.y : ctrl.segmentStart.x;
      if (Math.abs(centreCross - wireCross) > ON_WIRE_TOLERANCE) {
        r4.push({ ctrlId: ctrl.id, centreCross, wireCross });
      }
    }

    // R1: fork-head + must not overlap any card.
    // The fork-head + sits between the branch chip and the branch's first card.
    // It must not reach into the card it is supposed to sit above.
    // (Branch-body tail controls can legitimately share an x-range with
    // neighbouring-branch cards at the same rank; that is not the reported bug.)
    if (ctrl.id.startsWith('terminal:fork:')) {
      for (const card of cards) {
        const ab = absoluteNodeBounds(card, byId);
        if (
          intervalsOverlap(btn.l, btn.r, ab.x, ab.x + ab.width) &&
          intervalsOverlap(btn.t, btn.b, ab.y, ab.y + ab.height)
        ) {
          r1.push({ ctrlId: ctrl.id, nodeId: card.id });
        }
      }
    }

    // R2: fork-head chip clearance along the main axis.
    if (ctrl.id.startsWith('terminal:fork:')) {
      const chipBottom = direction === 'LR' ? ctrl.segmentStart.x : ctrl.segmentStart.y;
      const btnTop = direction === 'LR' ? btn.l : btn.t;
      if (btnTop < chipBottom + chipClearance) {
        r2.push({ ctrlId: ctrl.id, chipBottom, btnTop });
      }
    }

    // R3: branch-tail above merge bus.
    if (ctrl.id.startsWith('terminal:branch-tail:')) {
      // ctrl.id is terminal:branch-tail:${edge.id}
      const edgeId = ctrl.id.slice('terminal:branch-tail:'.length);
      const edge = edgeById.get(edgeId);
      if (edge) {
        const tgt = byId.get(edge.target);
        if (tgt) {
          const tgtBounds = absoluteNodeBounds(tgt, byId);
          // Main axis: y in TB, x in LR.
          const busMain = (direction === 'LR' ? tgtBounds.x : tgtBounds.y) - MERGE_BUS_TRUNK;
          const btnFarEdge = direction === 'LR' ? btn.r : btn.b;
          if (btnFarEdge > busMain - WIRE_CONTROL_CLEARANCE) {
            r3.push({ ctrlId: ctrl.id, busMain, btnFarEdge });
          }
        }
      }
    }
  }

  return { r1, r2, r3, r4 };
};

// ── fixtures ──────────────────────────────────────────────────────────────────

describe('wire control placement — R1/R2/R3 invariants', () => {
  describe('if (then only)', () => {
    const wf = minimal({
      steps: [
        {
          name: 'gate',
          type: 'if',
          condition: 'true',
          steps: [{ name: 'then-step', type: 'http' }],
        },
      ] as unknown as WorkflowYaml['steps'],
    });

    it('R1: no fork-head + overlaps a card', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r1 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r1).toHaveLength(0);
    });

    it('R2: fork-head + sits below chip with clearance', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r2 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r2).toHaveLength(0);
    });
  });

  describe('if/else', () => {
    const wf = minimal({
      steps: [
        {
          name: 'gate',
          type: 'if',
          condition: 'true',
          steps: [{ name: 'then-step', type: 'http' }],
          else: [{ name: 'else-step', type: 'http' }],
        },
      ] as unknown as WorkflowYaml['steps'],
    });

    it('R1: no fork-head + overlaps a card', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r1 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r1).toHaveLength(0);
    });

    it('R3: branch-tail + stays above merge bus', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r3 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r3).toHaveLength(0);
    });

    it('destination: each fork-head + inserts at the start of its own branch', () => {
      // The edges here carry no source handle, so this holds without the canvas's handle wiring.
      const { controls } = runLayout(wf);
      const branchStarts = controls.flatMap(({ insertContext }) =>
        insertContext?.mode === 'branch' && insertContext.position === 'start'
          ? [{ stepName: insertContext.stepName, kind: insertContext.branch.kind }]
          : []
      );
      expect(branchStarts).toHaveLength(2);
      expect(branchStarts).toEqual(
        expect.arrayContaining([
          { stepName: 'gate', kind: 'steps' },
          { stepName: 'gate', kind: 'else' },
        ])
      );
    });
  });

  describe('parallel with 2 branches', () => {
    const wf = minimal({
      steps: [
        {
          name: 'par',
          type: 'parallel',
          branches: [
            { name: 'a', steps: [{ name: 'step-a', type: 'http' }] },
            { name: 'b', steps: [{ name: 'step-b', type: 'http' }] },
          ],
        },
      ] as unknown as WorkflowYaml['steps'],
    });

    it('R1: no fork-head + overlaps a card', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r1 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r1).toHaveLength(0);
    });

    it('R3: branch-tail + stays above merge bus', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r3 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r3).toHaveLength(0);
    });
  });

  describe('switch with 3 cases and no default', () => {
    const wf = minimal({
      steps: [
        {
          name: 'sw',
          type: 'switch',
          variable: 'x',
          cases: [
            { value: 'a', steps: [{ name: 'step-a', type: 'http' }] },
            { value: 'b', steps: [{ name: 'step-b', type: 'http' }] },
            { value: 'c', steps: [{ name: 'step-c', type: 'http' }] },
          ],
        },
      ] as unknown as WorkflowYaml['steps'],
    });

    it('R1: no fork-head + overlaps a card', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r1 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r1).toHaveLength(0);
    });

    it('R3: branch-tail + stays above merge bus', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r3 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r3).toHaveLength(0);
    });
  });

  describe('nested foreach → if → parallel (new-workflow-4 core)', () => {
    const wf = minimal({
      steps: [
        {
          name: 'foreach-step',
          type: 'foreach',
          value: '{{ items }}',
          steps: [
            { name: 'data-concat-step', type: 'http' },
            {
              name: 'if-step',
              type: 'if',
              condition: 'true',
              steps: [
                {
                  name: 'parallel-step',
                  type: 'parallel',
                  branches: [
                    {
                      name: 'aaaa',
                      steps: [{ name: 'data-regexextract-step', type: 'http' }],
                    },
                    {
                      name: 'bbbb',
                      steps: [{ name: 'data-filter-step', type: 'http' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          name: 'switch-step',
          type: 'switch',
          variable: 'x',
          cases: [
            { value: 'a', steps: [{ name: 'data-aggregate-step', type: 'http' }] },
            { value: 'b', steps: [{ name: 'data-concat-step-2', type: 'http' }] },
            { value: 'c', steps: [{ name: 'data-dedupe-step', type: 'http' }] },
            { value: 'd', steps: [{ name: 'data-find-step', type: 'http' }] },
          ],
        },
      ] as unknown as WorkflowYaml['steps'],
    });

    it('R1: no fork-head + overlaps a card', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r1 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r1).toHaveLength(0);
    });

    it('R3: branch-tail + stays above merge bus', () => {
      const { rfNodes, rfEdges, controls } = runLayout(wf);
      const { r3 } = checkPlacements(controls, rfNodes, rfEdges);
      expect(r3).toHaveLength(0);
    });
  });
});

describe('wire control placement — nested fork rejoin (join → join)', () => {
  // `inner` is the last step of `outer`'s then-branch, so inner's join feeds outer's join.
  // That edge is drawn as a merge bus: a drop from the inner join, then across to the outer
  // join's column, so the two joins are offset on the cross axis.
  const wf = minimal({
    steps: [
      {
        name: 'outer',
        type: 'if',
        condition: 'true',
        steps: [
          { name: 'first', type: 'http' },
          {
            name: 'inner',
            type: 'if',
            condition: 'true',
            steps: [{ name: 'inner-then', type: 'http' }],
            else: [{ name: 'inner-else', type: 'http' }],
          },
        ],
        else: [{ name: 'outer-else', type: 'http' }],
      },
    ] as unknown as WorkflowYaml['steps'],
  });

  it.each<[LayoutDirection]>([['TB'], ['LR']])(
    '%s: the + on the inner join sits on its wire, above the outer merge bus',
    (direction) => {
      const { rfNodes, rfEdges, controls } = runLayout(wf, direction);
      const joinTail = controls.find(({ id }) => id.endsWith('inner-join:outer-join'));
      expect(joinTail?.id).toBe('terminal:branch-tail:inner-join:outer-join');
      expect(joinTail?.kind).toBe('wire');
      expect(joinTail?.insertContext).toEqual({ mode: 'after', stepName: 'inner' });

      const { r3, r4 } = checkPlacements(controls, rfNodes, rfEdges, direction);
      expect(r3).toHaveLength(0);
      expect(r4).toHaveLength(0);
    }
  );
});

describe('wire control placement — LR fork-head invariants', () => {
  const ifElse = minimal({
    steps: [
      {
        name: 'gate',
        type: 'if',
        condition: 'true',
        steps: [{ name: 'then-step', type: 'http' }],
        else: [{ name: 'else-step', type: 'http' }],
      },
    ] as unknown as WorkflowYaml['steps'],
  });
  const parallel = minimal({
    steps: [
      {
        name: 'par',
        type: 'parallel',
        branches: [
          { name: 'a', steps: [{ name: 'step-a', type: 'http' }] },
          { name: 'b', steps: [{ name: 'step-b', type: 'http' }] },
        ],
      },
    ] as unknown as WorkflowYaml['steps'],
  });

  // An ordinary long case label: the chip is as wide as its text, so the room between a fork and
  // its branch heads has to grow with it.
  const longLabelSwitch = minimal({
    steps: [
      {
        name: 'route',
        type: 'switch',
        expression: '{{ inputs.kind }}',
        cases: [
          { match: 'a-long-but-ordinary-label', steps: [{ name: 'on-long', type: 'http' }] },
          { match: 'ok', steps: [{ name: 'on-short', type: 'http' }] },
        ],
        default: [{ name: 'on-default', type: 'http' }],
      },
    ] as unknown as WorkflowYaml['steps'],
  });

  it.each([
    ['if/else', ifElse],
    ['parallel', parallel],
    ['switch with a long case label', longLabelSwitch],
  ])('%s: fork-head + keeps its clearance from the chip and the card', (_name, wf) => {
    const { rfNodes, rfEdges, controls } = runLayout(wf, 'LR');
    const forkControls = controls.filter(({ id }) => id.startsWith('terminal:fork:'));
    expect(forkControls.length).toBeGreaterThan(0);

    const { r1, r2 } = checkPlacements(controls, rfNodes, rfEdges, 'LR');
    expect(r1).toHaveLength(0);
    expect(r2).toHaveLength(0);

    const byId = new Map(rfNodes.map((n) => [n.id, n]));
    const edgeById = new Map(rfEdges.map((e) => [e.id, e]));
    for (const { id, segmentStart, segmentEnd, centre } of forkControls) {
      expect(segmentEnd.x - segmentStart.x).toBeGreaterThan(0);
      expect(segmentStart.y).toBe(centre.y);

      // The button also keeps its clearance from the branch head it leads to.
      const head = byId.get(edgeById.get(id.slice('terminal:fork:'.length))?.target ?? '');
      expect(head).toBeDefined();
      const headLeft = absoluteNodeBounds(head!, byId).x;
      expect(headLeft - (centre.x + WIRE_CONTROL_SIZE / 2)).toBeGreaterThanOrEqual(
        WIRE_CONTROL_CLEARANCE
      );
    }
  });
});
