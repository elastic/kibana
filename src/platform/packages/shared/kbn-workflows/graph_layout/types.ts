/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { WorkflowYaml } from '../spec/schema';

export type Step = WorkflowYaml['steps'][number];

// Root ids are slugs and never contain '/'. Each preview owns an independent allocator.
export const getWorkflowCallOwnerId = (nodeId: string): string | undefined => {
  const separator = nodeId.lastIndexOf('/');
  return separator === -1 ? undefined : nodeId.slice(0, separator);
};

export type WorkflowCallPreviewState =
  | 'loading'
  | 'waiting'
  | 'unavailable'
  | 'dynamic'
  | 'cycle'
  | 'empty'
  | 'partial'
  | 'ready';

export const DEFAULT_NODE_STYLE = { width: 300, height: 52 } as const;

/**
 * A collapsed section is a little taller than a step so it reads as a heading, and taller
 * again when it has a description to show: the 40px title block, a 4px gap and two 16px
 * description lines, inside the card's border and 12px padding, plus a little to spare.
 * Width stays the same: it sets how wide a lane is, so a wider node would widen every branch.
 */
export const COLLAPSED_SECTION_HEIGHT = 64;
export const COLLAPSED_SECTION_WITH_DESCRIPTION_HEIGHT = 104;

// Minimum height for a foreachGroup container when its body is empty.
// dagLayout preserves caller-provided dimensions for groups with no inner nodes,
// so this must be large enough to visually distinguish a container from a step.
// Derived from WORKFLOW_COMPOUND_PADDING (top: 70, bottom: 32) + button area (~38).
export const FOREACH_GROUP_EMPTY_HEIGHT = 140 as const;

/**
 * Step types that render as a group container node (one-in/one-out "folder"
 * with inner steps rendered inside). This is the single source of truth
 * consumed by both the transform and any code that needs to enumerate
 * child-bearing container types.
 *
 * `atomic` is intentionally excluded: it is an internal implementation detail
 * never exposed in user-authored workflows.
 */
export const CONTAINER_STEP_TYPES: ReadonlySet<string> = new Set(['foreach', 'while', 'section']);

export const TRIGGER_STEP_TYPES: ReadonlySet<string> = new Set([
  'manual',
  'alert',
  'scheduled',
  'document',
]);

export type EdgeBranchType = 'then' | 'else' | 'switch' | 'parallel';

export interface NodeStyle {
  width: number;
  height: number;
}

export interface PreLayoutNodeBase {
  id: string;
  type: 'step' | 'trigger' | 'foreachGroup';
  style: NodeStyle;
}

export type LayoutDirection = 'TB' | 'LR';

/**
 * Present on every node inside a fallback lane. Holds the **node id** of the
 * owner step (the step whose `on-failure.fallback` created this lane).
 * Absent for all other nodes. Renderers use this to tint fallback nodes and
 * the minimap; specs 03/07 use it to derive "is this node inside a fallback
 * lane?" without a separate nodeRefs lookup.
 */
export interface FallbackMember {
  fallbackOf?: string;
}

/**
 * Present on the node of a collapsed `section`: the steps hidden behind it, every
 * descendant included (loop bodies, branches, fallbacks), in declaration order.
 */
export interface CollapsedSectionData {
  readonly memberStepNames: readonly string[];
}

export interface StepNodeData extends FallbackMember, Record<string, unknown> {
  label: string;
  stepType: string;
  step?: Step;
  section?: CollapsedSectionData;
}

export interface TriggerNodeData extends Record<string, unknown> {
  label: string;
  stepType: string;
  isTrigger: true;
}

export interface ForeachGroupNodeData extends FallbackMember, Record<string, unknown> {
  label: string;
  /** The original step type (e.g. `'foreach'`, `'while'`). */
  stepType: string;
  step: Step;
  /** This compound frame is an expanded workflow call. */
  workflowCallState?: WorkflowCallPreviewState;
}

export interface PreLayoutStepNode extends PreLayoutNodeBase {
  type: 'step';
  data: StepNodeData;
}
export interface PreLayoutTriggerNode extends PreLayoutNodeBase {
  type: 'trigger';
  data: TriggerNodeData;
}
export interface PreLayoutForeachGroupNode extends PreLayoutNodeBase {
  type: 'foreachGroup';
  data: ForeachGroupNodeData;
}

export type PreLayoutNode = PreLayoutStepNode | PreLayoutTriggerNode | PreLayoutForeachGroupNode;

/**
 * A layout-only node representing the missing branch lane of an `if` step (or
 * the implicit fall-through of a `switch` with no `default`). It gives dagre a
 * parallel lane so the graph renders as a balanced diamond.
 *
 * Lives in `TransformResult.bypassLaneNodes` — separate from domain `nodes` —
 * so callers can pass it to the layout engine without treating it as a workflow
 * step. It has no `NodeRef` and is intentionally absent from `nodeRefs`.
 */
export interface PreLayoutBypassLaneNode {
  readonly id: string;
  readonly style: NodeStyle;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  branchType?: EdgeBranchType;
  branchIndex?: number;
  /** Display label rendered on the edge (e.g. 'true' / 'false' / case value). */
  label?: string;
  /**
   * True on the edge from a step's node to its fallback lane head. Always dashed;
   * colour transitions from neutral to danger when any node in the lane has a
   * step-execution record. Never set on spine edges or `if`/`switch` fork edges.
   */
  isFailure?: boolean;
  /**
   * True on edges that rejoin the spine from a `continue: true` fallback lane.
   * These edges are emitted by the generic fan-in loop (same as structural spine
   * edges) but must be excluded from the spine dagre run so the lane leaf is not
   * placed as a spine node. Unlike `isFailure`, this is a structural tag owned
   * by the transform, not a render property — renderers should not branch on it.
   */
  isRejoin?: boolean;
}

/**
 * One fallback lane emitted by the transform. Used by the renderer to build
 * owner / head / leaf sets for traversal highlighting and `mergeNodeIds` widening,
 * and by `dagLayout` to position the lane in the +cross margin.
 */
export interface FallbackLane {
  /** Node id of the step that owns this lane (has `on-failure.fallback`). */
  readonly owner: string;
  /** Node id of the first step in the fallback sequence. */
  readonly head: string;
  /** Node ids of the last steps in the fallback sequence (the rejoin sources). */
  readonly leaves: readonly string[];
  /**
   * Every node of this lane that lives in `graphId` — including `foreachGroup`
   * containers and synthetic bypass nodes (from unbalanced `if`/`switch` inside
   * the fallback), excluding those containers' inner nodes, and excluding nodes
   * claimed by a nested lane at a greater depth. Built from the `fallbackOf`
   * stamping loop (for step nodes) plus an explicit bypass-claim pass (for
   * bypass nodes, which carry no `fallbackOf`) so that exclusivity is a property
   * of the algorithm (the innermost-wins guard), not a post-hoc assertion.
   */
  readonly nodes: readonly string[];
  /**
   * Fallback nesting depth within `graphId`. Guarantees monotonicity within a
   * chain: a lane at depth *d* is always further in the +cross margin than the
   * lane (if any) containing its owner. NOT a global column index — two depth-0
   * lanes can have different inner edges (D5: local hugging).
   */
  readonly depth: number;
  /**
   * The `foreachGroup` node id whose dagre sub-graph contains this lane, or
   * `undefined` for the root graph. Depth resets to 0 at each graph boundary
   * (D4: gutter inside the container), so depth is always relative to this id.
   */
  readonly graphId?: string;
}

export interface ForeachGroup {
  id: string;
  innerNodes: PreLayoutNode[];
  innerEdges: GraphEdge[];
  /** Layout-only bypass lane nodes for unbalanced branches inside this foreach body. */
  bypassLaneNodes: PreLayoutBypassLaneNode[];
}

/**
 * The block structure of a workflow, emitted by the transform alongside the flat
 * nodes and edges. Layout code reads forks, branches, containers and fallback lanes
 * from here instead of re-deriving them from edge reachability.
 *
 * Every id is a node id from the same `TransformResult`. A sequence's items run in
 * order, so the item after a fork is its join, and the item after a step is its
 * successor. Every node appears exactly once in the tree.
 */
export type StructureItem = StructureStep | StructureFork | StructureContainer;

export type StructureSequence = readonly StructureItem[];

/** A plain step. */
export interface StructureStep {
  readonly kind: 'step';
  readonly id: string;
  readonly lanes: readonly StructureLane[];
}

/** An `if`, `switch` or `parallel` step. Branches are in YAML declaration order. */
export interface StructureFork {
  readonly kind: 'fork';
  readonly id: string;
  readonly branches: readonly StructureBranch[];
  readonly lanes: readonly StructureLane[];
}

/** A `foreach` or `while` step: a box around its own body graph. */
export interface StructureContainer {
  readonly kind: 'container';
  readonly id: string;
  readonly body: StructureSequence;
  readonly lanes: readonly StructureLane[];
}

/**
 * One branch of a fork. `head` is the branch's first node: `items[0].id`, or the id
 * of a bypass lane node when the branch has no steps (then `items` is empty).
 * `label` is the text on the edge into the branch (`true`, a case value, a branch name).
 */
export interface StructureBranch {
  readonly head: string;
  readonly items: StructureSequence;
  readonly label: string;
}

/**
 * An `on-failure.fallback` lane owned by the item it is listed on. It rejoins the
 * spine after its owner when `continue` is set.
 */
export interface StructureLane {
  readonly head: string;
  readonly items: StructureSequence;
  readonly rejoins: boolean;
}

export interface LayoutStructure {
  /** Trigger node ids in YAML declaration order. */
  readonly triggers: readonly string[];
  readonly items: StructureSequence;
}

/**
 * A typed back-pointer from a laid-out graph node back to its source in the
 * workflow definition — either a step (identified by its exact `name` string,
 * which is the key used in `WorkflowLookup`) or a trigger (identified by its
 * zero-based declaration index so callers can do an exact `triggers[index]`
 * lookup rather than guessing by type).
 */
export type NodeRef =
  | { readonly kind: 'step'; readonly stepName: string }
  | { readonly kind: 'trigger'; readonly triggerIndex: number; readonly triggerType: string };

/** Side a node anchors its source/target handle on. Maps to `@xyflow/react`'s `Position`. */
export type HandleSide = 'top' | 'right' | 'bottom' | 'left';

export function isStep(value: unknown): value is Step {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.name === 'string' && typeof record.type === 'string';
}
