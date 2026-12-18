/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FocusEventHandler } from 'react';
import { createContext, useCallback, useContext, useEffect } from 'react';
import type { NodeMouseHandler } from '@xyflow/react';
import { getErrorMessage } from '../../../../../utils/get_error_message';
import type { DiscoveryGraphNotice } from '../../../panel/discovery_graph_notices';
import type { DiscoveryLayout, DiscoveryNode } from '../../../types';
import type { DiscoveryFlowNode, DiscoveryNodeData } from '../to_flow_node';

export interface HoverCardBodyProps<TNode extends DiscoveryNode = DiscoveryNode> {
  node: TNode;
  layout: DiscoveryLayout;
  aiIndexId: string;
}

/** `anchor` is the shape element the card is placed next to. */
export interface HoverCardActions {
  show: (nodeId: string, anchor: HTMLElement) => void;
  /** Like `show`, but ignored after pointer input: a click focuses the shape too. */
  showOnFocus: (nodeId: string, anchor: HTMLElement) => void;
  hide: () => void;
  /** Id of the card element, for `aria-describedby`. */
  cardId?: string;
  /** Shows notices on the graph while the card is open; an empty array clears them. */
  setNotices: (notices: readonly DiscoveryGraphNotice[]) => void;
}

/** Id of the node whose card is open. Only that shape is described by the card. */
export const HoverCardActiveNodeContext = createContext<string | undefined>(undefined);

const noop = (): void => {};

/** Outside the provider, hovering does nothing. */
export const HoverCardActionsContext = createContext<HoverCardActions>({
  show: noop,
  showOnFocus: noop,
  hide: noop,
  setNotices: noop,
});

/** Shows the real error as a graph notice for as long as the card is open. */
export const useHoverCardErrorNotice = (title: string, error: Error | undefined): void => {
  const { setNotices } = useContext(HoverCardActionsContext);

  useEffect(() => {
    if (error === undefined) {
      return;
    }
    setNotices([
      {
        id: 'hoverCardError',
        severity: 'danger',
        title,
        body: getErrorMessage(error),
        'data-test-subj': 'contextDiscoveryGraphHoverCardNotice',
      },
    ]);
    return () => setNotices([]);
  }, [error, title, setNotices]);
};

/** Label of the group or type the node belongs to. */
export const getParentLabel = (
  layout: DiscoveryLayout,
  { parentId }: DiscoveryNode
): string | undefined => (parentId === undefined ? undefined : layout.byId.get(parentId)?.label);

// KI dots highlight on hover even when dimmed, but not once selected.
const hasHoverCard = (
  { level, isContainer, isDimmed }: Pick<DiscoveryNodeData, 'level' | 'isContainer' | 'isDimmed'>,
  isSelected: boolean = false
): boolean => (level === 'ki' ? !isSelected : !isContainer && !isDimmed);

export interface HoverCardFlowHandlers {
  onNodeMouseEnter: NodeMouseHandler<DiscoveryFlowNode>;
  onNodeMouseLeave: NodeMouseHandler<DiscoveryFlowNode>;
}

/** Node mouse handlers for `ReactFlow`. */
export const useHoverCardFlowHandlers = (): HoverCardFlowHandlers => {
  const { show, hide } = useContext(HoverCardActionsContext);

  const onNodeMouseEnter = useCallback<NodeMouseHandler<DiscoveryFlowNode>>(
    ({ target }, { id, data, selected }) => {
      // Node wrappers and labels ignore the pointer, so the target is the shape or the dot.
      if (hasHoverCard(data, selected) && target instanceof HTMLElement) {
        show(id, target);
      }
    },
    [show]
  );

  return { onNodeMouseEnter, onNodeMouseLeave: hide };
};

export interface HoverCardFocusHandlers {
  onFocus?: FocusEventHandler<HTMLElement>;
  onBlur?: () => void;
  'aria-describedby'?: string;
}

/** Spread on the focusable shape; empty when the node has no card. */
export const useHoverCardFocusHandlers = (
  nodeId: string,
  data: Pick<DiscoveryNodeData, 'level' | 'isContainer' | 'isDimmed'>
): HoverCardFocusHandlers => {
  const { showOnFocus, hide, cardId } = useContext(HoverCardActionsContext);
  const activeNodeId = useContext(HoverCardActiveNodeContext);

  if (!hasHoverCard(data)) {
    return {};
  }

  return {
    onFocus: ({ currentTarget }) => showOnFocus(nodeId, currentTarget),
    onBlur: hide,
    'aria-describedby': activeNodeId === nodeId ? cardId : undefined,
  };
};
