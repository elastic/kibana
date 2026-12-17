/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FocusEventHandler } from 'react';
import { createContext, useCallback, useContext } from 'react';
import type { NodeMouseHandler } from '@xyflow/react';
import type { DiscoveryLayout, DiscoveryNode } from '../../../types';
import type { DiscoveryFlowNode, DiscoveryNodeData } from '../to_flow_node';

/** Viewport coordinates, as in `MouseEvent.clientX` and `clientY`. */
export interface HoverPoint {
  x: number;
  y: number;
}

export interface HoverCardBodyProps {
  node: DiscoveryNode;
  layout: DiscoveryLayout;
  aiIndexId: string;
}

export interface HoverCardActions {
  show: (nodeId: string, point: HoverPoint) => void;
  /** Like `show`, but ignored after pointer input: a click focuses the shape too. */
  showOnFocus: (nodeId: string, point: HoverPoint) => void;
  hide: () => void;
  /** Id of the card element, for `aria-describedby`. */
  cardId?: string;
}

const noop = (): void => {};

/** Outside the provider, hovering does nothing. */
export const HoverCardActionsContext = createContext<HoverCardActions>({
  show: noop,
  showOnFocus: noop,
  hide: noop,
});

/** Label of the group or type the node belongs to. */
export const getParentLabel = (
  layout: DiscoveryLayout,
  { parentId }: DiscoveryNode
): string | undefined => (parentId === undefined ? undefined : layout.byId.get(parentId)?.label);

const hasHoverCard = ({
  isContainer,
  isDimmed,
}: Pick<DiscoveryNodeData, 'isContainer' | 'isDimmed'>): boolean => !isContainer && !isDimmed;

export interface HoverCardFlowHandlers {
  onNodeMouseEnter: NodeMouseHandler<DiscoveryFlowNode>;
  onNodeMouseLeave: NodeMouseHandler<DiscoveryFlowNode>;
}

/** Node mouse handlers for `ReactFlow`. */
export const useHoverCardFlowHandlers = (): HoverCardFlowHandlers => {
  const { show, hide } = useContext(HoverCardActionsContext);

  const onNodeMouseEnter = useCallback<NodeMouseHandler<DiscoveryFlowNode>>(
    ({ clientX, clientY }, { id, data }) => {
      if (hasHoverCard(data)) {
        show(id, { x: clientX, y: clientY });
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
  data: Pick<DiscoveryNodeData, 'isContainer' | 'isDimmed'>
): HoverCardFocusHandlers => {
  const { showOnFocus, hide, cardId } = useContext(HoverCardActionsContext);

  if (!hasHoverCard(data)) {
    return {};
  }

  return {
    onFocus: ({ currentTarget }) => {
      const { left, top, width, height } = currentTarget.getBoundingClientRect();
      showOnFocus(nodeId, { x: left + width / 2, y: top + height / 2 });
    },
    onBlur: hide,
    'aria-describedby': cardId,
  };
};
