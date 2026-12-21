/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useGeneratedHtmlId } from '@elastic/eui';
import { useOnViewportChange } from '@xyflow/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiscoveryGraphNotice } from '../../../panel/discovery_graph_notices';
import type { DiscoveryLayout, KiNode } from '../../../types';
import { HOVER_DELAY_MS } from './constants';
import { DiscoveryHoverCard } from './discovery_hover_card';
import {
  HoverCardActionsContext,
  HoverCardActiveNodeContext,
  type HoverCardActions,
} from './hover_card_context';

interface HoverTarget {
  nodeId: string;
  anchor: HTMLElement;
}

export interface DiscoveryHoverCardProviderProps {
  aiIndexId: string;
  layout: DiscoveryLayout;
  /** KI dots are not part of `layout`. */
  kiNodes: readonly KiNode[];
  /** Called with the card's notices, and with an empty array when the card goes away. */
  onNoticesChange: (notices: readonly DiscoveryGraphNotice[]) => void;
  children: React.ReactNode;
}

export const DiscoveryHoverCardProvider = ({
  aiIndexId,
  layout,
  kiNodes,
  onNoticesChange,
  children,
}: DiscoveryHoverCardProviderProps): React.ReactElement => {
  const [target, setTarget] = useState<HoverTarget | undefined>(undefined);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const isKeyboardInputRef = useRef(false);
  const cardId = useGeneratedHtmlId({ prefix: 'contextDiscoveryGraphHoverCard' });

  const clearTimer = useCallback(() => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setTarget(undefined);
  }, [clearTimer]);

  const schedule = useCallback(
    (nodeId: string, anchor: HTMLElement) => {
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined;
        setTarget({ nodeId, anchor });
      }, HOVER_DELAY_MS);
    },
    [clearTimer]
  );

  const showOnFocus = useCallback(
    (nodeId: string, anchor: HTMLElement) => {
      if (isKeyboardInputRef.current) {
        schedule(nodeId, anchor);
      }
    },
    [schedule]
  );

  const actions = useMemo<HoverCardActions>(
    () => ({
      show: schedule,
      showOnFocus,
      hide,
      cardId,
      setNotices: onNoticesChange,
    }),
    [schedule, showOnFocus, hide, cardId, onNoticesChange]
  );

  useEffect(() => {
    const onPointerDown = () => {
      isKeyboardInputRef.current = false;
      hide();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      isKeyboardInputRef.current = true;
      if (event.key === 'Escape') {
        hide();
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimer();
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hide, clearTimer]);

  // The card is placed once, so any viewport change (zoom keeps moving nodes under a still pointer)
  // closes it and cancels a pending one.
  useOnViewportChange({ onStart: hide, onChange: hide });

  const hoveredNode =
    target === undefined
      ? undefined
      : (layout.byId.get(target.nodeId) ?? kiNodes.find(({ id }) => id === target.nodeId));

  return (
    <HoverCardActionsContext.Provider value={actions}>
      <HoverCardActiveNodeContext.Provider value={target?.nodeId}>
        {children}
        {target !== undefined && hoveredNode !== undefined ? (
          <DiscoveryHoverCard
            id={cardId}
            node={hoveredNode}
            anchor={target.anchor}
            layout={layout}
            aiIndexId={aiIndexId}
          />
        ) : null}
      </HoverCardActiveNodeContext.Provider>
    </HoverCardActionsContext.Provider>
  );
};
