/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Edge, Node } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { useCallback, useMemo, useRef } from 'react';
import useLatest from 'react-use/lib/useLatest';
import { i18n } from '@kbn/i18n';
import {
  collectDescendantStepNames,
  ExecutionStatus,
  getIfGuardStepId,
  getTriggerName,
  getWorkflowCallOwnerId,
  indexLatestStepExecutions,
  transformWorkflowToGraph,
} from '@kbn/workflows';
import type {
  HandleSide,
  LayoutDirection,
  StructureSequence,
  TransformResult,
  WorkflowStepExecutionDto,
  WorkflowYaml,
} from '@kbn/workflows';
import { rollUpSectionStatus } from './roll_up_section_status';
import { computeWorkflowLayout } from './workflow_layout_pipeline';
import type { LayoutSnapshot } from './workflow_layout_pipeline';
import { nodeLabel, nodeStepType } from './workflow_node_data';
import { useOptionalWorkflowsUiServices } from '../../context';

/** Stable empty result used when no workflow is loaded, avoiding `as TransformResult` casts. */
const EMPTY_TRANSFORM: TransformResult = {
  nodes: [],
  edges: [],
  foreachGroups: [],
  bypassLaneNodes: [],
  nodeRefs: {},
  fallbackLanes: [],
  forkNodeToJoinId: new Map(),
  structure: { triggers: [], items: [] },
};

/**
 * Everything in a branch structure the layout depends on. Labels of branches with steps
 * do not move anything, but an empty branch is a bypass lane that reserves the width of
 * its edge label, so its head and label are part of the key.
 */
const structureSignature = (items: StructureSequence): string[] =>
  items.flatMap((item) => [
    `${item.kind}:${item.id}`,
    ...(item.kind === 'fork'
      ? item.branches.flatMap(({ head, items: branchItems, label }) =>
          branchItems.length === 0
            ? [`${head}:${label}`]
            : [`${head}`, ...structureSignature(branchItems)]
        )
      : []),
    ...(item.kind === 'container' ? structureSignature(item.body) : []),
    ...item.lanes.flatMap((lane) => [
      `lane:${lane.head}:${lane.rejoins}`,
      ...structureSignature(lane.items),
    ]),
  ]);

type SizedNode = TransformResult['nodes'][number];

const nodeSignature = ({ id, style }: Pick<SizedNode, 'id' | 'style'>): string =>
  `${id}:${style.width}x${style.height}`;

const edgeSignature = ({ id, source, target }: TransformResult['edges'][number]): string =>
  `${id}:${source}>${target}`;

/**
 * Stable string capturing only what `computeWorkflowLayout` reads: node ids/sizes, edge
 * endpoints, groups, fallback lanes and the branch structure. Non-structural edits
 * (descriptions, params, expressions, labels of non-empty branches) produce the same key
 * → dagre never re-runs for them. Derived from `transformed` so it is always consistent
 * with the graph the layout actually reads, whether or not a `workflow` was passed.
 */
const computeLayoutKey = (transformed: TransformResult): string =>
  [
    ...transformed.nodes.map(nodeSignature),
    ...transformed.bypassLaneNodes.map(nodeSignature),
    ...transformed.edges.map(edgeSignature),
    ...transformed.foreachGroups.flatMap((g) => [
      `group:${g.id}`,
      ...g.innerNodes.map(nodeSignature),
      ...g.bypassLaneNodes.map(nodeSignature),
      ...g.innerEdges.map(edgeSignature),
    ]),
    ...transformed.fallbackLanes.map(
      (lane) => `fallback:${lane.owner}:${lane.depth}:${lane.graphId ?? ''}:${lane.nodes.join(',')}`
    ),
    ...[...transformed.forkNodeToJoinId.keys()].map((id) => `fork:${id}`),
    `triggers:${transformed.structure.triggers.join(',')}`,
    ...structureSignature(transformed.structure.items),
  ].join('\n');

type PreLayoutNode = TransformResult['nodes'][number];

/** A section frame is a transform container, but it renders with its own node type. */
const getReactFlowNodeType = (n: PreLayoutNode): string => {
  if (n.type !== 'foreachGroup') return n.type;
  if (n.data.workflowCallState) return 'step';
  return n.data.stepType === 'section' ? 'sectionGroup' : n.type;
};

/** Every step under a section, expanded or collapsed; `undefined` for any other node. */
const getSectionMembers = (n: PreLayoutNode): readonly string[] | undefined => {
  if (n.type === 'trigger' || n.data.stepType !== 'section') return undefined;
  if (n.type === 'step' && n.data.section) return n.data.section.memberStepNames;
  return n.data.step ? collectDescendantStepNames(n.data.step) : [];
};

/**
 * The engine records an `if:` guard as its own `if_<step>` execution. A completed guard with no
 * execution of the step itself means the guard was false, and execution went on past the step.
 */
const isSkippedByGuard = (
  steps: Record<string, WorkflowStepExecutionDto> | undefined,
  label: string | undefined,
  stepExecution: WorkflowStepExecutionDto | undefined
): boolean =>
  stepExecution === undefined &&
  label !== undefined &&
  steps?.[getIfGuardStepId(label)]?.status === ExecutionStatus.COMPLETED;

const HANDLE_SIDE_TO_POSITION: Record<HandleSide, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
};

interface UseWorkflowLayoutParams {
  workflow: WorkflowYaml | undefined;
  /**
   * Optional precomputed transform result for this exact workflow snapshot.
   * When provided, the hook will reuse it instead of calling `transformWorkflowToGraph`.
   */
  transformed?: TransformResult;
  stepExecutions?: WorkflowStepExecutionDto[];
  /**
   * Names of sections to render collapsed. Only used when the hook computes the transform
   * itself; a caller that passes `transformed` has already applied it.
   */
  collapsedSections?: ReadonlySet<string>;
  /**
   * The trigger type that fired the run being shown. Only trigger nodes of that type are lit;
   * none are when no trigger matches. Left out, every trigger is lit.
   */
  triggeredBy?: string;
  /** Dagre rank direction: `'TB'` (default) or `'LR'`. */
  direction?: LayoutDirection;
  onPerfMark?: (name: 'transform_ms' | 'layout_ms', ms: number) => void;
  onLayoutFailed?: (reason: string) => void;
}

interface UseWorkflowLayoutResult {
  nodes: Node[];
  edges: Edge[];
  /** The graph transform the layout was computed from (for edit-mode overlays). */
  transformed: TransformResult;
  /** Why the layout failed; the nodes then carry no computed positions. */
  layoutError?: string;
}

/**
 * Memoized YAML→graph transform + dagre layout. Layout is keyed on the topology
 * fingerprint and the labels of empty branches, so other edits (description, params,
 * the match value of a case with steps) never retrigger dagre.
 *
 * Step-execution status is merged onto node data without retriggering layout.
 */
export function useWorkflowLayout({
  workflow,
  transformed: transformedProp,
  stepExecutions,
  collapsedSections,
  triggeredBy,
  direction = 'TB',
  onPerfMark,
  onLayoutFailed,
}: UseWorkflowLayoutParams): UseWorkflowLayoutResult {
  // Callers often pass inline arrows; read the latest through refs so a new
  // identity never re-runs the transform or dagre.
  const onPerfMarkRef = useLatest(onPerfMark);
  const onLayoutFailedRef = useLatest(onLayoutFailed);

  const services = useOptionalWorkflowsUiServices();
  const transformed: TransformResult = useMemo(() => {
    if (transformedProp) return transformedProp;
    if (!workflow) return EMPTY_TRANSFORM;
    const t0 = performance.now();
    const next = transformWorkflowToGraph(
      workflow,
      (triggerType) =>
        getTriggerName(
          triggerType,
          services?.workflowsExtensions.getTriggerDefinition(triggerType)?.title
        ),
      { collapsedSections }
    );
    onPerfMarkRef.current?.('transform_ms', performance.now() - t0);
    return next;
  }, [transformedProp, workflow, collapsedSections, onPerfMarkRef, services]);

  // Keyed on the layout inputs (not `transformed` identity) so edits that change
  // neither the topology nor an empty branch's label never retrigger dagre.
  const layoutKey = useMemo(() => computeLayoutKey(transformed), [transformed]);

  // Hold on to the `transformed` the current key was computed from, so the layout memo
  // below only sees a new input when the key changes. Idempotent render-time cache.
  const layoutInputRef = useRef({ key: layoutKey, transformed });
  if (layoutInputRef.current.key !== layoutKey) {
    layoutInputRef.current = { key: layoutKey, transformed };
  }
  const { transformed: layoutInput } = layoutInputRef.current;

  const { snapshot: layoutSnapshot, error: layoutError } = useMemo<{
    snapshot: LayoutSnapshot;
    error?: string;
  }>(() => {
    if (layoutInput.nodes.length === 0) return { snapshot: { nodes: [] } };
    try {
      const t1 = performance.now();
      const snap = computeWorkflowLayout(layoutInput, { direction });
      onPerfMarkRef.current?.('layout_ms', performance.now() - t1);
      return { snapshot: snap };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'unknown';
      onLayoutFailedRef.current?.(reason);
      return { snapshot: { nodes: [] }, error: reason };
    }
  }, [layoutInput, direction, onPerfMarkRef, onLayoutFailedRef]);

  const executionScopes = useMemo(() => {
    const stepsByOwner = new Map(transformed.previewStepExecutions);
    if (stepExecutions) stepsByOwner.set('', stepExecutions);
    return new Map(
      Array.from(stepsByOwner, ([ownerId, executions]) => {
        // Which branch scopes each gate (`if`/`switch`) actually entered, keyed by the gate's
        // step name. A taken branch's child steps carry a `scopeStack` frame
        // `{ stepId: <gateName>, nestedScopes: [{ scopeId: 'true' | 'false' |
        // 'case_<match>' | 'default' }] }`. The gate's own `conditionResult` / `matchedIndex`
        // lives in `output`, which is stripped from the execution-detail fetch, so branch
        // detection relies on these child scopes (unions naturally across loop iterations).
        const branchesByStep = new Map<string, Set<string>>();
        // Steps that failed and whose `on-failure: continue` let the run go on: the engine marks
        // their `state`. Read from every record, not the latest: a step with a fallback has two,
        // and the marker is not on the last.
        const continuedStepIds = new Set<string>();
        for (const exec of executions) {
          if (exec.status === ExecutionStatus.FAILED && exec.state?.continued === true) {
            continuedStepIds.add(exec.stepId);
          }
          for (const frame of exec.scopeStack ?? []) {
            for (const scope of frame.nestedScopes ?? []) {
              if (scope.scopeId) {
                const set = branchesByStep.get(frame.stepId);
                if (set) set.add(scope.scopeId);
                else branchesByStep.set(frame.stepId, new Set([scope.scopeId]));
              }
            }
          }
        }
        return [
          ownerId,
          { steps: indexLatestStepExecutions(executions), branchesByStep, continuedStepIds },
        ] as const;
      })
    );
  }, [stepExecutions, transformed.previewStepExecutions]);

  const syntheticTriggerExecution = useMemo<WorkflowStepExecutionDto | null>(() => {
    if (!stepExecutions || stepExecutions.length === 0) return null;
    return { status: ExecutionStatus.COMPLETED } as WorkflowStepExecutionDto;
  }, [stepExecutions]);

  const firedTrigger = useCallback(
    (
      node:
        | { readonly type?: string; readonly data?: Readonly<Record<string, unknown>> }
        | undefined
    ): boolean =>
      node?.type === 'trigger' && (triggeredBy === undefined || nodeStepType(node) === triggeredBy),
    [triggeredBy]
  );

  // Topology-only metadata: computed once per structural change, never on
  // status polls. Avoids re-running the O(E) merge scan and inner-node index
  // builds for every live-execution update.
  const topologyMeta = useMemo(() => {
    const allBypassLaneIds = new Set([
      ...transformed.bypassLaneNodes.map((n) => n.id),
      ...transformed.foreachGroups.flatMap((g) => g.bypassLaneNodes.map((n) => n.id)),
    ]);

    const innerNodeToGroupId = new Map<string, string>();
    const innerNodeCountByGroupId = new Map<string, number>();
    for (const g of transformed.foreachGroups) {
      for (const n of g.innerNodes) {
        innerNodeToGroupId.set(n.id, g.id);
      }
      // Bypass and join nodes for forks inside this group must also be parented
      // so they render inside the container, not at absolute screen coordinates.
      for (const n of g.bypassLaneNodes) {
        innerNodeToGroupId.set(n.id, g.id);
      }
      // Count only real body nodes, not structural bypass-lane pass-throughs.
      innerNodeCountByGroupId.set(
        g.id,
        g.innerNodes.filter((n) => !allBypassLaneIds.has(n.id)).length
      );
    }

    const allDomainNodes = [
      ...transformed.nodes,
      ...transformed.foreachGroups.flatMap((g) => g.innerNodes),
    ];

    const nodeById = new Map(allDomainNodes.map((n) => [n.id, n]));
    const fallbackNodesByOwner = new Map<string, string[]>();
    const fallbackOwnerByNode = new Map<string, string>();
    const addToLane = (ownerId: string, nodeId: string) => {
      if (fallbackOwnerByNode.has(nodeId)) return;
      fallbackOwnerByNode.set(nodeId, ownerId);
      const laneNodes = fallbackNodesByOwner.get(ownerId);
      if (laneNodes) laneNodes.push(nodeId);
      else fallbackNodesByOwner.set(ownerId, [nodeId]);
    };
    allDomainNodes.forEach((node) => {
      if (node.type === 'trigger' || node.data.fallbackOf === undefined) return;
      addToLane(node.data.fallbackOf, node.id);
    });
    // The joins and bypasses of an if/switch inside a lane belong to it too, but are not domain nodes.
    transformed.fallbackLanes.forEach(({ owner, nodes }) =>
      nodes.forEach((nodeId) => addToLane(owner, nodeId))
    );
    // So do the bypasses and joins of the forks inside a loop of the lane: they stay on the loop,
    // not on the lane, and would otherwise read as ways out of it.
    transformed.foreachGroups.forEach((g) => {
      const owner = fallbackOwnerByNode.get(g.id);
      if (owner !== undefined) g.bypassLaneNodes.forEach((n) => addToLane(owner, n.id));
    });

    const allEdges = [
      ...transformed.edges,
      ...transformed.foreachGroups.flatMap((g) => g.innerEdges),
    ];

    const incomingByTarget = new Map<string, string[]>();
    for (const e of allEdges) {
      const arr = incomingByTarget.get(e.target);
      if (arr) arr.push(e.source);
      else incomingByTarget.set(e.target, [e.source]);
    }
    const mergeNodeIds = new Set<string>();
    for (const [target, sources] of incomingByTarget) {
      // Every fan-in joins on the shared bus just above its target, so the lane
      // change happens as late as possible. Synthetic bypass lanes are not special
      // here.
      // Array length is safe as a distinct-source count: transformWorkflowToGraph
      // dedupes exit ids (`dedupeIds`) before emitting sequential edges.
      if (sources.length > 1) mergeNodeIds.add(target);
    }

    return {
      allBypassLaneIds,
      innerNodeToGroupId,
      innerNodeCountByGroupId,
      allDomainNodes,
      nodeById,
      fallbackNodesByOwner,
      fallbackOwnerByNode,
      allEdges,
      mergeNodeIds,
    };
  }, [
    transformed.bypassLaneNodes,
    transformed.foreachGroups,
    transformed.nodes,
    transformed.edges,
    transformed.fallbackLanes,
  ]);

  const getNodeExecution = useMemo(
    () => (nodeId: string) => {
      const ownerId = getWorkflowCallOwnerId(nodeId);
      const steps = executionScopes.get(ownerId ?? '')?.steps;
      const label = nodeLabel(topologyMeta.nodeById.get(nodeId));
      const localId = ownerId ? nodeId.slice(ownerId.length + 1) : nodeId;
      return (label ? steps?.[label] : undefined) ?? steps?.[localId];
    },
    [executionScopes, topologyMeta.nodeById]
  );

  const { forkNodeToJoinId } = transformed;

  // Resolve the taken fork edges, empty branches and completed joins on each status update.
  const branchTraversal = useMemo(() => {
    const { allBypassLaneIds, nodeById, allEdges } = topologyMeta;
    type ForkEdge = (typeof allEdges)[number];

    // Switch: a case edge (`label` = match value) maps to scope `case_<match>`;
    // the default edge maps to scope `default`.
    //
    // Limitation: the edge `label` is the raw YAML `match` literal, whereas the
    // runtime scope is `case_<renderedValue>`. For a templated match (e.g.
    // `'{{ variables.status }}'`) the two never line up, so a matched templated
    // case is not highlighted and this falls through to greening the default
    // lane instead. Static matches (`'a'`, `42`, `true`) align exactly.
    const resolveSwitchTakenEdges = (
      forkEdges: ForkEdge[],
      scopeIds: Set<string> | undefined,
      gateCompleted: boolean
    ): ForkEdge[] => {
      const matched = forkEdges.filter((e) =>
        scopeIds?.has(e.branchIndex === undefined ? 'default' : `case_${e.label}`)
      );
      if (matched.length > 0 || !gateCompleted) return matched;
      // No case matched and no default body ran → the completed switch fell
      // through its default lane (the transform always emits one default edge,
      // whether a real branch or a synthesized bypass).
      const defaultEdge = forkEdges.find((e) => e.branchIndex === undefined);
      return defaultEdge ? [defaultEdge] : [];
    };

    // `if`: 'true' → then branch, 'false' → else branch.
    const resolveIfTakenEdges = (
      forkEdges: ForkEdge[],
      scopeIds: Set<string> | undefined,
      gateCompleted: boolean
    ): ForkEdge[] => {
      let thenTaken = scopeIds?.has('true') ?? false;
      let elseTaken = scopeIds?.has('false') ?? false;

      // Empty taken branch (no child steps → no scope). Resolve by elimination:
      // if exactly one branch is a bypass lane, the completed gate must have
      // taken that empty branch. (A both-empty `if` has two bypass lanes, so it
      // stays ambiguous and neither branch is marked taken.)
      if (!thenTaken && !elseTaken && gateCompleted) {
        const thenEdge = forkEdges.find((e) => e.branchType === 'then');
        const elseEdge = forkEdges.find((e) => e.branchType === 'else');
        const thenEmpty = thenEdge ? allBypassLaneIds.has(thenEdge.target) : false;
        const elseEmpty = elseEdge ? allBypassLaneIds.has(elseEdge.target) : false;
        if (thenEmpty && !elseEmpty) thenTaken = true;
        else if (elseEmpty && !thenEmpty) elseTaken = true;
      }

      return forkEdges.filter((e) =>
        e.branchType === 'then' ? thenTaken : e.branchType === 'else' ? elseTaken : false
      );
    };

    // Fork edges (those carrying a `branchType`) grouped by their gate (source).
    const forkEdgesByGate = new Map<string, ForkEdge[]>();
    for (const e of allEdges.filter((edge) => edge.branchType)) {
      const arr = forkEdgesByGate.get(e.source);
      if (arr) arr.push(e);
      else forkEdgesByGate.set(e.source, [e]);
    }

    const traversedForkEdgeIds = new Set<string>();
    const traversedBypassIds = new Set<string>();

    forkEdgesByGate.forEach((forkEdges, gateId) => {
      // A branch whose child ran is shown whatever became of the gate (it may have failed or still
      // be running). Only a completed gate lets us infer an empty branch, or the way out.
      const gateCompleted = getNodeExecution(gateId)?.status === ExecutionStatus.COMPLETED;

      // The engine completes the gate when control reaches its join.
      const joinId = forkNodeToJoinId.get(gateId);
      if (gateCompleted && joinId !== undefined) traversedBypassIds.add(joinId);

      const ownerId = getWorkflowCallOwnerId(gateId);
      const localId = ownerId ? gateId.slice(ownerId.length + 1) : gateId;
      const gateLabel = nodeLabel(nodeById.get(gateId)) ?? localId;
      const branches = executionScopes.get(ownerId ?? '')?.branchesByStep;
      const scopeIds = branches?.get(gateLabel) ?? branches?.get(localId);

      const isParallel = forkEdges.some((e) => e.branchType === 'parallel');
      const isSwitch = forkEdges.some((e) => e.branchType === 'switch');
      const takenEdges = isParallel
        ? gateCompleted
          ? forkEdges
          : []
        : isSwitch
          ? resolveSwitchTakenEdges(forkEdges, scopeIds, gateCompleted)
          : resolveIfTakenEdges(forkEdges, scopeIds, gateCompleted);

      for (const edge of takenEdges) {
        traversedForkEdgeIds.add(edge.id);
        if (allBypassLaneIds.has(edge.target)) traversedBypassIds.add(edge.target);
      }
    });

    return { traversedForkEdgeIds, traversedBypassIds };
  }, [getNodeExecution, executionScopes, topologyMeta, forkNodeToJoinId]);

  const derivedNodes = useMemo<Node[]>(() => {
    const { allBypassLaneIds, innerNodeToGroupId, innerNodeCountByGroupId, allDomainNodes } =
      topologyMeta;
    const positionedById = new Map(layoutSnapshot.nodes.map((n) => [n.id, n]));

    const isHorizontal = direction === 'LR';
    const targetPosition = HANDLE_SIDE_TO_POSITION[isHorizontal ? 'left' : 'top'];
    const sourcePosition = HANDLE_SIDE_TO_POSITION[isHorizontal ? 'right' : 'bottom'];

    const domainNodes = allDomainNodes.map((n) => {
      const pos = positionedById.get(n.id);
      if (!pos) {
        // Node not yet in the layout snapshot (e.g. a new preview inner node
        // before dagre has run). Preserve parentId so an inner foreach node
        // renders inside the container rather than at absolute {0,0}.
        const parentId = innerNodeToGroupId.get(n.id);
        return {
          id: n.id,
          type: getReactFlowNodeType(n),
          position: { x: 0, y: 0 },
          data: n.data,
          ...(parentId ? { parentId, extent: 'parent' as const } : {}),
        };
      }

      // dagLayout returns absolute coordinates. React Flow expects positions
      // relative to the parent when parentId is set, so subtract the parent's
      // absolute origin for inner nodes.
      const parentId = innerNodeToGroupId.get(n.id);
      let position: { x: number; y: number };
      if (parentId) {
        const parentPos = positionedById.get(parentId);
        position = parentPos
          ? { x: pos.x - parentPos.x, y: pos.y - parentPos.y }
          : { x: pos.x, y: pos.y };
      } else {
        position = { x: pos.x, y: pos.y };
      }

      const label = nodeLabel(n);
      const explicitExec = getNodeExecution(n.id);
      // A section has no execution of its own: show what its steps add up to.
      const sectionMembers = getSectionMembers(n);
      const sectionExecutions = sectionMembers
        ? executionScopes.get(getWorkflowCallOwnerId(n.id) ?? '')?.steps
        : undefined;
      const sectionRollUp =
        sectionMembers && sectionExecutions
          ? rollUpSectionStatus(sectionMembers, sectionExecutions)
          : undefined;
      const triggerExec = firedTrigger(n) ? (syntheticTriggerExecution ?? undefined) : undefined;
      const sectionExec = sectionRollUp?.status
        ? ({ status: sectionRollUp.status } as WorkflowStepExecutionDto)
        : undefined;
      const exec = explicitExec ?? triggerExec ?? sectionExec;

      return {
        id: n.id,
        type: getReactFlowNodeType(n),
        position,
        parentId,
        extent: parentId ? ('parent' as const) : undefined,
        ...(getWorkflowCallOwnerId(n.id) ? { selectable: false } : {}),
        width: pos.width,
        height: pos.height,
        // Preserve `handleBounds` across layout changes by forwarding the
        // layout-computed dimensions as `measured`. React Flow's `parseHandles`
        // uses `userNode.measured` to decide whether to keep the existing
        // `handleBounds` or reset it to `undefined`, which forces a
        // ResizeObserver round-trip before edges can render. Seeding `measured`
        // from the dagre layout avoids that timing gap for every non-bypass node.
        measured: { width: pos.width, height: pos.height },
        targetPosition,
        sourcePosition,
        // Without `nopan`, panOnDrag swallows clicks on the card so selection
        // never reaches onNodeClick / the config panel.
        className: 'nopan',
        data: {
          ...n.data,
          stepExecution: exec,
          ...(sectionRollUp ? { sectionProgress: sectionRollUp } : {}),
          ...(isSkippedByGuard(
            executionScopes.get(getWorkflowCallOwnerId(n.id) ?? '')?.steps,
            label,
            exec
          )
            ? { skippedByGuard: true }
            : {}),
          ...(n.type === 'foreachGroup'
            ? { hasBodySteps: (innerNodeCountByGroupId.get(n.id) ?? 0) > 0 }
            : {}),
        },
      };
    });

    // Bypass lane nodes: structural only — invisible pass-through nodes that
    // give dagre a lane to route through for unbalanced if/switch branches.
    const bypassLaneReactNodes: Node[] = [...allBypassLaneIds].map((id) => {
      const pos = positionedById.get(id);
      const parentId = innerNodeToGroupId.get(id);
      let position: { x: number; y: number };
      if (pos) {
        if (parentId) {
          const parentPos = positionedById.get(parentId);
          position = parentPos
            ? { x: pos.x - parentPos.x, y: pos.y - parentPos.y }
            : { x: pos.x, y: pos.y };
        } else {
          position = { x: pos.x, y: pos.y };
        }
      } else {
        position = { x: 0, y: 0 };
      }
      const w = pos?.width ?? 1;
      const h = pos?.height ?? 1;
      return {
        id,
        type: 'bypassLane',
        position,
        parentId,
        extent: parentId ? ('parent' as const) : undefined,
        width: w,
        height: h,
        selectable: false,
        style: {
          width: w,
          height: h,
          pointerEvents: 'none' as const,
        },
        targetPosition,
        sourcePosition,
        // Provide explicit handles so React Flow can resolve edge endpoints
        // immediately, without waiting for the ResizeObserver to fire. This
        // fixes a race where bypass lane nodes — invisible structural nodes
        // that represent empty branches — never get `handleBounds` set before
        // EdgeWrapper calls `getEdgePosition`, causing all branch edges to
        // render as null even when the bypass nodes are already in the DOM.
        handles: [
          {
            type: 'target' as const,
            position: targetPosition,
            id: null,
            x: 0,
            y: 0,
            width: w,
            height: h,
          },
          {
            // Anchored where the target is, not on the far side: the edge out of the lane then
            // starts where the edges into it end, with no gap to bridge.
            type: 'source' as const,
            position: sourcePosition,
            id: null,
            x: isHorizontal ? -w : 0,
            y: isHorizontal ? 0 : -h,
            width: w,
            height: h,
          },
        ],
        data: {},
      };
    });

    return [...domainNodes, ...bypassLaneReactNodes];
  }, [
    layoutSnapshot.nodes,
    executionScopes,
    getNodeExecution,
    syntheticTriggerExecution,
    firedTrigger,
    topologyMeta,
    direction,
  ]);

  const derivedEdges = useMemo<Edge[]>(() => {
    const {
      allBypassLaneIds,
      nodeById,
      allEdges,
      mergeNodeIds,
      fallbackNodesByOwner,
      fallbackOwnerByNode,
    } = topologyMeta;
    const { traversedForkEdgeIds, traversedBypassIds } = branchTraversal;
    // Regular step cards with a failure route mount named continuation handles. An expanded
    // workflow call is a transform container but renders as a step card, so ask the rendered type.
    const nodesWithFailureHandle = new Set(
      allEdges
        .filter((e) => {
          const source = nodeById.get(e.source);
          return e.isFailure && source !== undefined && getReactFlowNodeType(source) === 'step';
        })
        .map((e) => e.source)
    );
    const continuedLabel = i18n.translate('workflowsUi.graph.continuedEdgeLabel', {
      defaultMessage: 'continued',
    });
    const hasContinued = (nodeId: string): boolean => {
      const ownerId = getWorkflowCallOwnerId(nodeId);
      const continuedStepIds = executionScopes.get(ownerId ?? '')?.continuedStepIds;
      const label = nodeLabel(nodeById.get(nodeId));
      const localId = ownerId ? nodeId.slice(ownerId.length + 1) : nodeId;
      return (
        (label !== undefined && continuedStepIds?.has(label) === true) ||
        continuedStepIds?.has(localId) === true
      );
    };
    // A step that failed and continued carries a fallback only as a side branch: the run went on
    // from the step itself (the continued edge), not from the end of the lane. So the edge that
    // leaves such a lane is not a path the run took, and stays grey.
    const leavesContinuedFallbackLane = (e: {
      source: string;
      target: string;
      isFailure?: boolean;
    }): boolean => {
      const fallbackOf = fallbackOwnerByNode.get(e.source);
      return (
        !e.isFailure &&
        fallbackOf !== undefined &&
        hasContinued(fallbackOf) &&
        !fallbackNodesByOwner.get(fallbackOf)?.includes(e.target)
      );
    };
    // The continued path runs on through the joins after the step, to the next node.
    const continuedLaneIds = new Set<string>();
    for (let grew = true; grew;) {
      grew = false;
      for (const e of allEdges) {
        const intoNewLane =
          !e.isFailure &&
          allBypassLaneIds.has(e.target) &&
          !continuedLaneIds.has(e.target) &&
          !leavesContinuedFallbackLane(e);
        if (intoNewLane && (hasContinued(e.source) || continuedLaneIds.has(e.source))) {
          continuedLaneIds.add(e.target);
          grew = true;
        }
      }
    }

    // The edge out of a plain step (not a failure, branch or bypass edge) is lit once the step is
    // done, or was skipped by its guard.
    const isStepEdgeTraversed = (e: { source: string; target: string }): boolean => {
      // Trigger nodes have no persisted step execution; mirror the node's
      // synthetic "completed" status so the trigger's outgoing edge highlights
      // alongside it once the run has started.
      const sourceExec =
        getNodeExecution(e.source) ??
        (firedTrigger(nodeById.get(e.source))
          ? (syntheticTriggerExecution ?? undefined)
          : undefined);
      return (
        sourceExec?.status === ExecutionStatus.COMPLETED ||
        isSkippedByGuard(
          executionScopes.get(getWorkflowCallOwnerId(e.source) ?? '')?.steps,
          nodeLabel(nodeById.get(e.source)),
          sourceExec
        )
      );
    };

    const mapped = allEdges.map((e) => {
      const isFailure = e.isFailure === true;
      const exitsLane = leavesContinuedFallbackLane(e);
      const leavesContinuedStep =
        !isFailure && !exitsLane && !e.branchType && hasContinued(e.source);
      const continued =
        leavesContinuedStep || (!isFailure && !exitsLane && continuedLaneIds.has(e.source));

      let traversed: boolean;
      if (exitsLane) {
        traversed = false;
      } else if (isFailure) {
        // A guard can skip the lane head while a later step still runs.
        traversed =
          fallbackNodesByOwner.get(e.source)?.some((nodeId) => {
            const status = getNodeExecution(nodeId)?.status;
            return status !== undefined && status !== ExecutionStatus.SKIPPED;
          }) ?? false;
      } else if (e.branchType) {
        traversed = traversedForkEdgeIds.has(e.id);
      } else if (allBypassLaneIds.has(e.source)) {
        traversed = traversedBypassIds.has(e.source);
      } else {
        traversed = isStepEdgeTraversed(e);
      }
      let sourceHandle: string | undefined;
      if (isFailure) {
        sourceHandle = 'fallback';
      } else if (e.branchType === 'then' || e.branchType === 'else') {
        sourceHandle = e.branchType;
      } else if (nodesWithFailureHandle.has(e.source)) {
        sourceHandle = 'step';
      }
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        // Failure edges exit via the dedicated bottom-right handle so React Flow
        // hands computeEdgePath the correct sourceX (right edge, not centre).
        sourceHandle,
        type: 'workflowEdge',
        data: {
          // Said once, where the path leaves the failed step.
          label: leavesContinuedStep ? continuedLabel : e.label,
          traversed,
          continued,
          branchType: e.branchType,
          branchIndex: e.branchIndex,
          isMerge: mergeNodeIds.has(e.target),
          hideEndMarker: allBypassLaneIds.has(e.target),
          isFailure,
        },
      };
    });

    // Fork/merge edges deliberately overlap into one shared trunk + bus (see
    // compute_edge_path). On those shared pixels the last-painted edge wins, so
    // render traversed edges last to ensure the green (taken) path is never
    // hidden under a grey sibling's trunk/bus. Stable sort preserves the
    // original order within each group.
    const paintRank = ({ data }: { data: { traversed: boolean; continued: boolean } }): number =>
      data.continued ? 2 : Number(data.traversed);
    return mapped.sort((a, b) => paintRank(a) - paintRank(b));
  }, [
    getNodeExecution,
    executionScopes,
    topologyMeta,
    branchTraversal,
    syntheticTriggerExecution,
    firedTrigger,
  ]);

  return { nodes: derivedNodes, edges: derivedEdges, transformed, layoutError };
}
