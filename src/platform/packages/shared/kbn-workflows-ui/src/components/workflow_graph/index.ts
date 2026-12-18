/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// The canvas loads lazily through one shared chunk; see `lazy_workflow_graph_canvas.tsx`.
export {
  WorkflowGraphCanvasWithoutProvider,
  preloadWorkflowGraphCanvas,
} from './lazy_workflow_graph_canvas';
export type { WorkflowGraphCanvasProps } from './workflow_graph_canvas';
export type {
  NodeConfigWarningReason,
  RenderStepIcon,
  WorkflowGraphAnchorRect,
  WorkflowGraphEditActions,
  WorkflowGraphInsertionContext,
  WorkflowGraphSectionProposal,
} from './workflow_graph_actions_context';
export type { PendingInsertVisual, PendingInsertStepContext } from './pending_insert';
export { ReactFlowProvider } from '@xyflow/react';
export {
  WorkflowDetailBottomBar,
  type WorkflowDetailBottomBarProps,
  type WorkflowDetailBottomBarView,
  type ToolMenuItemDef,
  useWorkflowBottomBarState,
} from './workflow_graph_bottom_bar';
export {
  WorkflowVisualEditorFlyout,
  type WorkflowVisualEditorFlyoutProps,
  type WorkflowVisualEditorFlyoutTarget,
} from './workflow_visual_editor_flyout';
export { resolveNodeChipStyle, type NodeChipStyle } from './resolve_node_chip_style';
export { getSectionTitle } from './get_section_title';
export { aiIconTileCss } from './ai_icon_tile';

export { stepSupportsErrorHandlingSettings } from './step_supports_error_handling';
export { WORKFLOWS_CANVAS_CHROME_INSET, WORKFLOWS_SURFACE_RADIUS } from './surface_radius';
export { INSERT_FLASH_MS, INSERT_LAYOUT_MS } from './use_insert_layout_animation';
// Opt-in: sync-warm EUI icons (accordion arrows / node menus). Not run on import;
// the canvas calls it on first render and workflows_management panels call it themselves.
export { ensureWorkflowGraphEuiIcons } from './ensure_eui_icons';
export { loadTypeIconMasks } from './type_icon_masks';
