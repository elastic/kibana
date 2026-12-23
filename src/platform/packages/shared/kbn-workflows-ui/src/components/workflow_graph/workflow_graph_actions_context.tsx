/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createContext, type ReactNode, useContext } from 'react';
import type { BranchSlot } from '@kbn/workflows';

/**
 * Render-prop type for injecting a custom icon resolver into the graph canvas.
 * Callers (plugin call sites) return whatever React element they want. The
 * graph node passes an explicit `color` (the step/trigger palette tone) so
 * mask-based monochrome icons can be tinted to match the node, without changing
 * the shared icon's neutral default in other contexts.
 */
export type RenderStepIcon = (args: {
  stepType: string;
  isTrigger: boolean;
  size?: 'm' | 'l';
  /** Palette tint for monochrome (mask-based) icons; ignored by multi-color logos. */
  color?: string;
}) => ReactNode;

/**
 * Where an insertion lands. Name-addressed per ADR-0007:
 * - `trigger` appends a new trigger.
 * - `prepend-step` inserts a step at the beginning of the top-level steps array
 *   (used when clicking the flow port on a trigger node — no preceding step anchor).
 * - `after` inserts a step after the named anchor step in its containing sequence.
 * - `branch` inserts at the head of an empty branch owned by the named step.
 * - `fallback` adds the first fallback step to the named step's `on-failure.fallback`.
 *
 * Every handler receives graph node ids; the caller maps them back to step names
 * via `TransformResult.nodeRefs`. The graph never sees YAML directly.
 */
export type WorkflowGraphInsertionContext =
  | { readonly mode: 'trigger' }
  | { readonly mode: 'prepend-step' }
  | { readonly mode: 'after'; readonly stepName: string }
  | {
      readonly mode: 'branch';
      readonly stepName: string;
      readonly branch: BranchSlot;
      /**
       * Where to insert within the branch sequence.
       * - `'start'` (default when chips are the anchor) — unshifts to the top.
       * - `'end'` — appends at the bottom (legacy; used for inner after-leaf controls).
       */
      readonly position?: 'start' | 'end';
    }
  | { readonly mode: 'fallback'; readonly stepName: string };

/** Screen-space rectangle of the control that opened an insertion, for anchoring the menu. */
export interface WorkflowGraphAnchorRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * What the user did to start an insert, next to where the step goes (`WorkflowGraphInsertionContext`):
 * - `wire` / `terminal`: the `+` on a wire between two steps / at the end of a lane.
 * - `keyboard`: the append shortcut.
 * - `empty_state`: the trigger card on an empty workflow.
 * - `trigger_button`: the `+` beside the triggers.
 * - `group_body`: the add-first-step button inside an empty loop.
 * - `failure_port`: the error-path port on a step.
 */
export type WorkflowGraphInsertEntryPoint =
  | 'wire'
  | 'terminal'
  | 'keyboard'
  | 'empty_state'
  | 'trigger_button'
  | 'group_body'
  | 'failure_port';

/** How the user started a delete: the node's menu, or the Delete / Backspace key. */
export type WorkflowGraphDeleteVia = 'menu' | 'keyboard';

/**
 * Editing callbacks. Their presence on the context switches the canvas into
 * edit mode (insertion controls, node action cluster, keyboard delete).
 * Every handler receives graph node ids; the caller maps them back to the
 * YAML document via `TransformResult.nodeRefs`.
 */
export interface WorkflowGraphEditActions {
  onInsert: (
    context: WorkflowGraphInsertionContext,
    anchor: WorkflowGraphAnchorRect,
    entryPoint: WorkflowGraphInsertEntryPoint
  ) => void;
  onEditStep: (nodeId: string) => void;
  onDeleteNode: (nodeId: string, via: WorkflowGraphDeleteVia) => void;
}

/** Applied-state reason for the node warning badge tooltip. */
export type NodeConfigWarningReason = 'incomplete' | 'misconfigured' | 'both';

/**
 * Stable, caller-supplied callbacks only. Per-node volatile values (port
 * targets, config warnings, pending error-path flag) travel on each node's
 * `data` so a change for one node never re-renders the others.
 */
export interface WorkflowGraphActions {
  /** Called when the user clicks the Play icon on a node hover. */
  onStepRun?: (stepName: string) => void;
  /** Whether the workflow allows the user to run individual steps. */
  canRunSteps?: boolean;
  /** Called when the user keyboard-activates (Enter/Space) a node. */
  onStepSelect?: (nodeId: string) => void;
  /**
   * Optional renderer for step icons inside graph nodes. When provided, the
   * canvas delegates icon resolution to the caller (e.g. the plugin's
   * `<StepIcon/>` which consults the extension registry and action-type
   * registry). Falls back to the built-in `STEP_TYPE_ICON` table when absent.
   */
  renderStepIcon?: RenderStepIcon;
  /** Edit-mode callbacks; undefined renders the read-only canvas. */
  edit?: WorkflowGraphEditActions;
}

export const WorkflowGraphActionsContext = createContext<WorkflowGraphActions>({});

export function useWorkflowGraphActions(): WorkflowGraphActions {
  return useContext(WorkflowGraphActionsContext);
}
