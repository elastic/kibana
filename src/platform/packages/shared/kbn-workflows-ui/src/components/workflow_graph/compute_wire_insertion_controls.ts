/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Node } from '@xyflow/react';
import type { LayoutDirection } from '@kbn/workflows';
import type { InsertionPoints, NodePortTargets } from './compute_insertion_points';
import { edgeLabelCrossSpan } from './edge_label_metrics';
import { stepSupportsErrorHandling } from './step_supports_error_handling';
import type {
  WorkflowGraphInsertEntryPoint,
  WorkflowGraphInsertionContext,
} from './workflow_graph_actions_context';
import {
  absoluteNodeBounds,
  FORK_BUS_LABEL_OFFSET,
  FORK_BUS_TRUNK,
  FORK_CHIP_HALF_HEIGHT,
  MERGE_BUS_TRUNK,
  nodeEntryPoint,
  nodeExitPoint,
  TERMINAL_STUB_PX,
  WIRE_CONTROL_CLEARANCE,
  WIRE_CONTROL_SIZE,
} from './workflow_graph_geometry';
import type { GraphPoint } from './workflow_graph_geometry';
import { nodeStepType, type WorkflowEdge } from './workflow_node_data';

// The wire control size is part of the overlay's public surface (the + button renders at it).
export { WIRE_CONTROL_SIZE } from './workflow_graph_geometry';

/** The insert entry points a wire control starts, which the edit actions receive as `entryPoint`. */
export type WireControlKind = Extract<WorkflowGraphInsertEntryPoint, 'wire' | 'terminal'>;

export type WireSegmentPoint = GraphPoint;

/**
 * One Add-step insertion control. `kind` drives visibility, not geometry:
 * `'wire'` sits on an edge between two real nodes (fork head, branch tail, or
 * a plain sequential edge) and stays hidden until hover/focus; `'terminal'`
 * sits on a genuinely dangling stub — a step/branch exit with nothing wired
 * after it yet — and stays always visible. A `'wire'` control's centre is
 * usually the segment midpoint, except fork-head/branch-tail controls, which
 * sit near the branch chip or stub tip like a terminal would.
 */
export interface WireInsertionControl {
  readonly id: string;
  readonly kind: WireControlKind;
  /** Control centre in flow-space — see `kind` for how it's placed. */
  readonly centre: WireSegmentPoint;
  /**
   * Start of the wire segment this control owns: the hover strip and, on terminals, the drawn
   * stub start. Source exit, or the branch chip's far edge for a fork head.
   */
  readonly segmentStart: WireSegmentPoint;
  /**
   * End of the owned wire segment: target entry, the merge bus for a branch tail, the branch
   * head entry for a fork head, or the stub tip for a terminal. `centre` (where the + sits) can
   * be anywhere along it.
   */
  readonly segmentEnd: WireSegmentPoint;
  /** Fully-resolved insertion context — passed directly to `edit.onInsert`. */
  readonly insertContext: WorkflowGraphInsertionContext;
  /**
   * Step name eligible for fallback insertion on this wire's upstream node.
   * Undefined when the upstream step already has fallback steps or doesn't
   * support error handling. Used for Show-me / node-menu eligibility hints.
   */
  readonly fallbackStepName?: string;
  /** Layout axis. */
  readonly direction: LayoutDirection;
  /**
   * Exit points of the nodes this terminal stands for, when it is one + for several of them: the
   * triggers of a workflow with no step yet. Each is drawn joining into the + (see the overlay);
   * `segmentStart` is then not a stub start.
   */
  readonly joinSources?: readonly WireSegmentPoint[];
}

/** Midpoint of a segment — the rule every control position must use. */
export function segmentMidpoint(start: WireSegmentPoint, end: WireSegmentPoint): WireSegmentPoint {
  return {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2,
  };
}

const terminalTip = (exit: WireSegmentPoint, direction: LayoutDirection): WireSegmentPoint =>
  direction === 'LR'
    ? { x: exit.x + TERMINAL_STUB_PX, y: exit.y }
    : { x: exit.x, y: exit.y + TERMINAL_STUB_PX };

/**
 * Placement of the + on the wire that leaves a branch's last node (`start`) and runs into a
 * merge bus drawn MERGE_BUS_TRUNK before the join entry (`end`): the + sits on the drop from
 * `start`, and the owned segment ends at the bus.
 *
 * The stub length is clamped so the + stays above the bus. When the branch is short (rank gap
 * = WORKFLOW_RANK_SEP = 70, bus at exit+50) the full TERMINAL_STUB_PX (75) would push the button
 * past the bus, so use half the exit→bus distance instead, which keeps the button centred in
 * the clear space above the bus. Long tails keep the full stub.
 */
const branchTailPlacement = (
  start: WireSegmentPoint,
  end: WireSegmentPoint,
  direction: LayoutDirection
): { readonly centre: WireSegmentPoint; readonly segmentEnd: WireSegmentPoint } => {
  const startMain = direction === 'LR' ? start.x : start.y;
  const busMain = (direction === 'LR' ? end.x : end.y) - MERGE_BUS_TRUNK;
  const stub = Math.min(TERMINAL_STUB_PX, (busMain - startMain) / 2);
  return direction === 'LR'
    ? { centre: { x: start.x + stub, y: start.y }, segmentEnd: { x: busMain, y: start.y } }
    : { centre: { x: start.x, y: start.y + stub }, segmentEnd: { x: start.x, y: busMain } };
};

const resolveInsertContext = (
  ports: NodePortTargets,
  sourceHandle: string | null | undefined
): WorkflowGraphInsertionContext | undefined => {
  const handle = sourceHandle ?? 'step';

  // Named branch handle (then/else for if-nodes; branch:N, case:X, default for others).
  // 'then' maps to slot.kind === 'steps' (keyed 'steps' in the branches map).
  const branchKey = handle === 'then' ? 'steps' : handle;
  if (handle !== 'step' && handle !== 'fallback') {
    const branchEntry = ports.branches?.get(branchKey);
    if (branchEntry) {
      return { mode: 'branch', stepName: branchEntry.ownerStepName, branch: branchEntry.slot };
    }
  }

  // Flow (step) port.
  if (!ports.step) return undefined;
  if (!ports.step.stepName) {
    // Trigger node: insert as the first workflow step.
    return { mode: 'prepend-step' };
  }
  return { mode: 'after', stepName: ports.step.stepName };
};

const isFailureEdge = (edge: WorkflowEdge): boolean => edge.data?.isFailure === true;

const isMergeEdge = (edge: WorkflowEdge): boolean => edge.data?.isMerge === true;

/**
 * Logical branch key (as keyed by `computeInsertionPoints`) of the port an edge leaves from, or
 * `undefined` when a switch edge carries neither `default` nor a case index to resolve it by.
 */
const resolveHandleKey = (edge: WorkflowEdge): string | undefined => {
  const { branchType, branchIndex, label } = edge.data ?? {};
  if (branchType === 'switch') {
    // A case index wins: `match: 'default'` is a valid case label, distinct from the default branch.
    if (typeof branchIndex === 'number') return `case:${branchIndex}`;
    return label === 'default' ? 'default' : undefined;
  }
  if (typeof branchIndex === 'number') return `branch:${branchIndex}`;
  if (branchType === 'then' || branchType === 'else') return branchType;
  return edge.sourceHandle ?? 'step';
};

const isForkEdge = (edge: WorkflowEdge): boolean => {
  const data = edge.data;
  const branchType = data?.branchType;
  return (
    branchType === 'switch' ||
    branchType === 'then' ||
    branchType === 'else' ||
    branchType === 'parallel' ||
    typeof data?.branchIndex === 'number'
  );
};

const fallbackStepNameFor = (
  ports: NodePortTargets,
  sourceNode: Node | undefined
): string | undefined => {
  // Eligible when the step supports error-handling and doesn't already have one.
  const eligible =
    sourceNode?.type !== 'trigger' &&
    stepSupportsErrorHandling(nodeStepType(sourceNode)) &&
    !ports.fallbackConnected;
  return eligible ? ports.fallbackTarget?.stepName : undefined;
};

/**
 * Derives wire + terminal split controls from laid-out nodes/edges and the
 * existing insertion-point map. Pure: safe to memoize.
 *
 * Never places both a wire control and a terminal on the same gap.
 * Fork/merge edges anchor the control on the post-curve approach trunk so the
 * + sits on the drawn line; fan-in merges share one control per target.
 */
export function computeWireInsertionControls(args: {
  readonly nodes: readonly Node[];
  readonly edges: readonly WorkflowEdge[];
  readonly insertionPoints: InsertionPoints;
  readonly direction: LayoutDirection;
  /** Fork-node-id → join-node-id map from the transform. When provided, join-source
   * edges use the fork step's insertion context and join-node terminals position
   * from the join node's exit rather than the raw fork-branch floor. */
  readonly forkNodeToJoinId?: ReadonlyMap<string, string>;
}): readonly WireInsertionControl[] {
  const { nodes, edges, insertionPoints, direction, forkNodeToJoinId } = args;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const controls: WireInsertionControl[] = [];
  /** Keys `${sourceId}:${handle}` that already have a wire control. */
  const wiredExits = new Set<string>();

  // Reverse of forkNodeToJoinId: join-node-id → fork-node-id.
  const joinToForkId: ReadonlyMap<string, string> = forkNodeToJoinId
    ? new Map([...forkNodeToJoinId].map(([forkId, joinId]) => [joinId, forkId]))
    : new Map();

  // Pre-compute which targets receive fan-in exclusively from trigger nodes.
  // These collapse to a single wire control (on the trunk below the bus) instead
  // of one branch-tail terminal per trigger.
  const triggerFanInTargets = new Set<string>();
  // First merge edge leaving each node, so a bypass lane finds where it rejoins without an edge scan.
  const firstMergeEdgeBySource = new Map<string, WorkflowEdge>();
  {
    const mergeSourcesByTarget = new Map<string, string[]>();
    for (const edge of edges) {
      if (isMergeEdge(edge)) {
        if (!firstMergeEdgeBySource.has(edge.source)) firstMergeEdgeBySource.set(edge.source, edge);
        const existing = mergeSourcesByTarget.get(edge.target);
        if (existing) {
          existing.push(edge.source);
        } else {
          mergeSourcesByTarget.set(edge.target, [edge.source]);
        }
      }
    }
    for (const [targetId, sources] of mergeSourcesByTarget) {
      if (sources.length > 1 && sources.every((sid) => byId.get(sid)?.type === 'trigger')) {
        triggerFanInTargets.add(targetId);
      }
    }
  }
  // Tracks max bus-exit position (in the main axis) per trigger fan-in target during the edge loop.
  const triggerFanInBus = new Map<
    string,
    { busPos: number; entry: WireSegmentPoint; insertContext: WorkflowGraphInsertionContext }
  >();

  const emitEdgeControls = (edge: WorkflowEdge): void => {
    if (isFailureEdge(edge)) return;

    // Join-node sources: the edge join → next-step uses the fork node's "after" context.
    const joinedForkId = joinToForkId.get(edge.source);
    if (joinedForkId) {
      const forkPorts = insertionPoints.byNodeId.get(joinedForkId);
      // Fork nodes always have a step port now (compute_insertion_points.ts).
      // Derive the context from either the step port or by node ref lookup.
      const forkStepName = forkPorts?.step?.stepName;
      if (forkStepName) {
        const ctx: WorkflowGraphInsertionContext = { mode: 'after', stepName: forkStepName };
        wiredExits.add(`${edge.source}:step`);
        const srcNode = byId.get(edge.source);
        const tgtNode = byId.get(edge.target);
        if (srcNode && tgtNode) {
          const srcBounds = absoluteNodeBounds(srcNode, byId);
          const tgtBounds = absoluteNodeBounds(tgtNode, byId);
          const s = nodeExitPoint(srcBounds, direction);
          const e = nodeEntryPoint(tgtBounds, direction);
          if (isMergeEdge(edge)) {
            // The block ends an outer branch: this edge is drawn as a merge bus into the outer
            // join, so the + sits on the drop from this join's exit, like a step's branch tail.
            const { centre, segmentEnd } = branchTailPlacement(s, e, direction);
            controls.push({
              id: `terminal:branch-tail:${edge.id}`,
              kind: 'wire',
              centre,
              segmentStart: s,
              segmentEnd,
              insertContext: ctx,
              fallbackStepName: fallbackStepNameFor(forkPorts ?? {}, srcNode),
              direction,
            });
          } else {
            controls.push({
              id: `wire:${edge.id}`,
              kind: 'wire',
              centre: segmentMidpoint(s, e),
              segmentStart: s,
              segmentEnd: e,
              insertContext: ctx,
              fallbackStepName: fallbackStepNameFor(forkPorts ?? {}, srcNode),
              direction,
            });
          }
        }
      }
    } else {
      const ports = insertionPoints.byNodeId.get(edge.source);
      if (!ports) return;
      // For switch/parallel branch edges the React Flow sourceHandle is not set
      // to the case/branch key (nodes don't mount a named handle per case/branch).
      // Derive the logical branch key from edge data so insertionPoints can be
      // looked up correctly, independently of the rendered handle.
      const edgeData = edge.data;
      const handleKey = resolveHandleKey(edge);
      // A switch edge with no case index and no `default` label cannot be matched to a port.
      if (handleKey === undefined) return;

      const insertContext = resolveInsertContext(ports, handleKey);
      if (!insertContext) return;

      const sourceNode = byId.get(edge.source);
      const targetNode = byId.get(edge.target);
      if (!sourceNode || !targetNode) return;

      const sourceBounds = absoluteNodeBounds(sourceNode, byId);
      const targetBounds = absoluteNodeBounds(targetNode, byId);
      const start = nodeExitPoint(sourceBounds, direction);
      const end = nodeEntryPoint(targetBounds, direction);

      wiredExits.add(`${edge.source}:${handleKey}`);

      const merge = isMergeEdge(edge);
      const fork = !merge && isForkEdge(edge);

      if (fork) {
        // Fork branch head "+" sits below the chip label. It connects a real
        // fork node to a real branch head, so it's a mid-wire control
        // (hover-only), not a dangling terminal — kind: 'wire'.
        // Chip is at FORK_BUS_TRUNK + FORK_BUS_LABEL_OFFSET past the source exit.
        const chipOffset = FORK_BUS_TRUNK + FORK_BUS_LABEL_OFFSET;
        // Chip half-extent along the main axis: its height in TB, its label-dependent width in LR
        // (`edgeLabelCrossSpan(..., 'TB')` is the chip width — the chip is horizontal in both).
        const chipHalfExtent =
          direction === 'LR'
            ? edgeLabelCrossSpan(edgeData?.label ?? '', 'TB') / 2
            : FORK_CHIP_HALF_HEIGHT;
        // "+" centre must clear the chip AND the button itself with visible breathing room:
        // chip half-extent + clearance gap + button half-size (TB: FORK_HEAD_PLUS_OFFSET − chipOffset).
        const chipToPlus = chipHalfExtent + WIRE_CONTROL_CLEARANCE + WIRE_CONTROL_SIZE / 2;
        const chipX = direction === 'LR' ? start.x + chipOffset : end.x;
        const chipY = direction === 'LR' ? end.y : start.y + chipOffset;
        // LR: when the gap to the branch head is too tight for the full clearance (the layout
        // reserves FORK_HEAD_MIN_GAP, sized for the TB chip height), centre the + in the free space.
        const plusPos =
          direction === 'LR'
            ? { x: Math.min(chipX + chipToPlus, (chipX + chipHalfExtent + end.x) / 2), y: chipY }
            : { x: chipX, y: chipY + chipToPlus };
        // Use position:'start' so clicking this "+" prepends to the branch.
        const headContext: WorkflowGraphInsertionContext =
          insertContext.mode === 'branch' ? { ...insertContext, position: 'start' } : insertContext;
        // An empty branch is drawn as a bypass lane that rejoins at the merge bus: the lane has no
        // ports of its own, so this head control owns the whole wire down to that bus.
        const rejoin =
          targetNode.type === 'bypassLane' ? firstMergeEdgeBySource.get(edge.target) : undefined;
        const joinNode = rejoin ? byId.get(rejoin.target) : undefined;
        const joinEntry = joinNode
          ? nodeEntryPoint(absoluteNodeBounds(joinNode, byId), direction)
          : undefined;
        const stripEnd: WireSegmentPoint = joinEntry
          ? direction === 'LR'
            ? { x: joinEntry.x - MERGE_BUS_TRUNK, y: end.y }
            : { x: end.x, y: joinEntry.y - MERGE_BUS_TRUNK }
          : end;
        // Arrow stub starts at the chip's far edge (incl 1px border), not its centre,
        // so the dashed line doesn't overlap the chip label.
        const stubStart =
          direction === 'LR'
            ? { x: chipX + chipHalfExtent, y: chipY }
            : { x: chipX, y: chipY + chipHalfExtent };
        controls.push({
          id: `terminal:fork:${edge.id}`,
          kind: 'wire',
          centre: plusPos,
          segmentStart: stubStart,
          // The strip owns the whole wire down to the branch head (or the bus), not just the stub.
          segmentEnd: stripEnd,
          insertContext: headContext,
          fallbackStepName: fallbackStepNameFor(ports, sourceNode),
          direction,
        });
      } else if (merge) {
        // Merge (fan-in) edges.
        if (triggerFanInTargets.has(edge.target)) {
          // All sources are triggers: collapse to one wire control on the trunk below
          // the bus. Track the lowest (highest Y for TB) trigger exit during this loop;
          // emit the single control after the loop completes.
          const busPos = direction === 'LR' ? start.x : start.y;
          const existing = triggerFanInBus.get(edge.target);
          if (!existing || busPos > existing.busPos) {
            triggerFanInBus.set(edge.target, { busPos, entry: end, insertContext });
          }
        } else if (insertContext.mode === 'after' || insertContext.mode === 'prepend-step') {
          // Non-trigger fan-in: emit a branch-tail control just below the branch's
          // last step (the source of this merge edge). One per non-bypass fan-in edge —
          // bypass nodes have no insertion ports so they're filtered out naturally.
          // It connects a real step to the real rejoin, so it's mid-wire
          // (hover-only), not a dangling terminal — kind: 'wire'. Context: `after <leaf step>`.
          // The strip owns the whole wire down to the merge bus, not just the stub to the +.
          const { centre, segmentEnd } = branchTailPlacement(start, end, direction);
          controls.push({
            id: `terminal:branch-tail:${edge.id}`,
            kind: 'wire',
            centre,
            segmentStart: start,
            segmentEnd,
            insertContext,
            fallbackStepName: fallbackStepNameFor(ports, sourceNode),
            direction,
          });
        }
      } else {
        // Plain sequential edge: midpoint of the full source→target segment.
        const centre = segmentMidpoint(start, end);
        controls.push({
          id: `wire:${edge.id}`,
          kind: 'wire',
          centre,
          segmentStart: start,
          segmentEnd: end,
          insertContext,
          // on-failure is a property of the upstream step, not the edge.
          fallbackStepName: fallbackStepNameFor(ports, sourceNode),
          direction,
        });
      }
    }
  };
  for (const edge of edges) emitEdgeControls(edge);

  // Emit single wire controls for trigger fan-in targets (one per multi-trigger fan-in).
  // The strip owns the span from the lowest trigger exit to the first step; the + sits on the bus
  // junction, where the shared bus (drawn MERGE_BUS_TRUNK before the entry) meets the trunk.
  for (const [targetId, { busPos, entry, insertContext }] of triggerFanInBus) {
    const busPoint: WireSegmentPoint =
      direction === 'LR' ? { x: busPos, y: entry.y } : { x: entry.x, y: busPos };
    const junction: WireSegmentPoint =
      direction === 'LR'
        ? { x: entry.x - MERGE_BUS_TRUNK, y: entry.y }
        : { x: entry.x, y: entry.y - MERGE_BUS_TRUNK };
    controls.push({
      id: `wire:trigger-fanin:${targetId}`,
      kind: 'wire',
      centre: junction,
      segmentStart: busPoint,
      segmentEnd: entry,
      insertContext,
      fallbackStepName: undefined,
      direction,
    });
  }

  // Pre-compute the branch floor for each fork node (max exit of branch targets).
  // Used to position the "after block" terminal below all branch exits.
  const forkBranchFloor = new Map<string, number>();
  const forkBranchEdges = edges.flatMap((edge) => {
    const tgt = byId.get(edge.target);
    return isForkEdge(edge) && !isMergeEdge(edge) && tgt ? [{ edge, tgt }] : [];
  });
  for (const { edge, tgt } of forkBranchEdges) {
    const tgtBounds = absoluteNodeBounds(tgt, byId);
    const tgtFloor =
      direction === 'LR' ? tgtBounds.x + tgtBounds.width : tgtBounds.y + tgtBounds.height;
    const current = forkBranchFloor.get(edge.source) ?? -Infinity;
    forkBranchFloor.set(edge.source, Math.max(current, tgtFloor));
  }

  // Triggers of a workflow with no step yet: with no step to merge into there is no merge edge, so each
  // would get a stub and + of its own. Two or more share one + below all of them, joined as they are
  // once a step exists.
  const joinedTriggerIds = new Set<string>();
  const joinTriggers = [...insertionPoints.byNodeId].flatMap(([nodeId, ports]) => {
    const node = byId.get(nodeId);
    const isOpenTrigger =
      node?.type === 'trigger' &&
      ports.step !== undefined &&
      ports.step.stepName === undefined &&
      !wiredExits.has(`${nodeId}:step`);
    return isOpenTrigger
      ? [{ nodeId, exit: nodeExitPoint(absoluteNodeBounds(node, byId), direction) }]
      : [];
  });
  if (joinTriggers.length >= 2) {
    const exits = joinTriggers.map(({ exit }) => exit);
    const isLR = direction === 'LR';
    const cross = exits.map((exit) => (isLR ? exit.y : exit.x));
    const main = Math.max(...exits.map((exit) => (isLR ? exit.x : exit.y)));
    const crossCentre = (Math.min(...cross) + Math.max(...cross)) / 2;
    const tip = isLR
      ? { x: main + TERMINAL_STUB_PX, y: crossCentre }
      : { x: crossCentre, y: main + TERMINAL_STUB_PX };
    controls.push({
      id: 'terminal:trigger-join',
      kind: 'terminal',
      centre: tip,
      segmentStart: isLR ? { x: main, y: crossCentre } : { x: crossCentre, y: main },
      segmentEnd: tip,
      // The same context each trigger's own + has: the first step goes after the triggers.
      insertContext: { mode: 'prepend-step' },
      direction,
      joinSources: exits,
    });
    joinTriggers.forEach(({ nodeId }) => joinedTriggerIds.add(nodeId));
  }

  // Terminals: step / branch exits that have no outgoing non-failure wire.
  const terminalSources = [...insertionPoints.byNodeId].flatMap(([nodeId, ports]) => {
    const sourceNode = byId.get(nodeId);
    // A joined trigger's + is the shared one above.
    return sourceNode && !joinedTriggerIds.has(nodeId) ? [{ nodeId, ports, sourceNode }] : [];
  });
  for (const { nodeId, ports, sourceNode } of terminalSources) {
    const sourceBounds = absoluteNodeBounds(sourceNode, byId);
    const start = nodeExitPoint(sourceBounds, direction);
    const fallbackStepName = fallbackStepNameFor(ports, sourceNode);

    const maybeTerminal = (
      handleKey: string,
      insertContext: WorkflowGraphInsertionContext,
      effectiveStart?: WireSegmentPoint
    ): void => {
      if (wiredExits.has(`${nodeId}:${handleKey}`)) return;
      const segStart = effectiveStart ?? start;
      const tip = terminalTip(segStart, direction);
      controls.push({
        id: `terminal:${nodeId}:${handleKey}`,
        kind: 'terminal',
        // Dashed + sits at the tip of the half-height stub arrow.
        centre: tip,
        segmentStart: segStart,
        segmentEnd: tip,
        insertContext,
        fallbackStepName,
        direction,
      });
    };

    if (ports.step) {
      const ctx: WorkflowGraphInsertionContext = ports.step.stepName
        ? { mode: 'after', stepName: ports.step.stepName }
        : { mode: 'prepend-step' };
      const joinNodeId = forkNodeToJoinId?.get(nodeId);
      if (joinNodeId) {
        // Fork node with a virtual join node: terminal starts at the join-node
        // exit (below the merge bus) when the join node itself is terminal.
        // When join → next-step is wired, the wire control from the join-source
        // path above already handles insertion; skip the terminal here.
        if (!wiredExits.has(`${joinNodeId}:step`)) {
          const joinNode = byId.get(joinNodeId);
          if (joinNode) {
            const joinBounds = absoluteNodeBounds(joinNode, byId);
            const joinExit = nodeExitPoint(joinBounds, direction);
            maybeTerminal('step', ctx, joinExit);
          }
        }
      } else {
        // Regular step or fork node without a join node (e.g. parallel with 0 branches):
        // fall back to the branch-floor positioning.
        const branchFloor = forkBranchFloor.get(nodeId);
        const forkStart =
          branchFloor != null
            ? direction === 'LR'
              ? { x: branchFloor + MERGE_BUS_TRUNK, y: start.y }
              : { x: start.x, y: branchFloor + MERGE_BUS_TRUNK }
            : undefined;
        maybeTerminal('step', ctx, forkStart);
      }
    }

    if (ports.branches) {
      for (const [branchKey, branchEntry] of ports.branches) {
        // 'steps' is the if-node "then" branch — handle ID is 'then'.
        const handleKey = branchKey === 'steps' ? 'then' : branchKey;
        const ctx: WorkflowGraphInsertionContext = {
          mode: 'branch',
          stepName: branchEntry.ownerStepName,
          branch: branchEntry.slot,
        };
        maybeTerminal(handleKey, ctx);
      }
    }
  }

  return controls;
}
