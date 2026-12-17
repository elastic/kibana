/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, useContext, useMemo } from 'react';
import type { FocusEventHandler, MouseEventHandler } from 'react';
import type { DiscoveryLayout, DiscoveryNode } from '../../../types';
import type { DiscoveryNodeData } from '../to_flow_node';

/** Viewport coordinates, as in `MouseEvent.clientX` and `clientY`. */
export interface HoverPoint {
  x: number;
  y: number;
}

export interface HoverTarget {
  nodeId: string;
  /** Where the pointer was, or the centre of the focused shape, when the card was requested. */
  point: HoverPoint;
  /** Hover cards trail the pointer. Cards opened by keyboard focus stay at the shape. */
  followsPointer: boolean;
}

export interface HoverCardBodyProps {
  node: DiscoveryNode;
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

/** Without a provider, shapes render as before and hovering does nothing. */
export const HoverCardActionsContext = createContext<HoverCardActions>({
  show: noop,
  showOnFocus: noop,
  hide: noop,
});

/** What the card bodies read from. */
export interface HoverCardSource {
  aiIndexId: string;
  layout: DiscoveryLayout;
}

export const HoverCardSourceContext = createContext<HoverCardSource | undefined>(undefined);

export const useHoverCardSource = (): HoverCardSource => {
  const source = useContext(HoverCardSourceContext);
  if (source === undefined) {
    throw new Error('useHoverCardSource must be used within DiscoveryHoverCardProvider');
  }
  return source;
};

/** Label of the group or type the node belongs to. */
export const useParentLabel = ({ parentId }: DiscoveryNode): string | undefined => {
  const { layout } = useHoverCardSource();
  return parentId === undefined ? undefined : layout.byId.get(parentId)?.label;
};

export interface HoverCardHandlers {
  onMouseEnter?: MouseEventHandler<HTMLElement>;
  onMouseLeave?: () => void;
  onFocus?: FocusEventHandler<HTMLElement>;
  onBlur?: () => void;
  'aria-describedby'?: string;
}

/** Spread on the pointer target; omitted when the node has no card. */
export const useHoverCardHandlers = (
  nodeId: string,
  { isContainer, isDimmed }: Pick<DiscoveryNodeData, 'isContainer' | 'isDimmed'>
): HoverCardHandlers => {
  const { show, showOnFocus, hide, cardId } = useContext(HoverCardActionsContext);
  const hasCard = !isContainer && !isDimmed;

  return useMemo<HoverCardHandlers>(() => {
    if (!hasCard) {
      return {};
    }
    return {
      onMouseEnter: ({ clientX, clientY }) => show(nodeId, { x: clientX, y: clientY }),
      onMouseLeave: hide,
      onFocus: ({ currentTarget }) => {
        const { left, top, width, height } = currentTarget.getBoundingClientRect();
        showOnFocus(nodeId, { x: left + width / 2, y: top + height / 2 });
      },
      onBlur: hide,
      'aria-describedby': cardId,
    };
  }, [hasCard, nodeId, show, showOnFocus, hide, cardId]);
};
