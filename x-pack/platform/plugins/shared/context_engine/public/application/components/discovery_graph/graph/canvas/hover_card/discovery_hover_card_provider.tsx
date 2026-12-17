/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useGeneratedHtmlId } from '@elastic/eui';
import { useOnViewportChange } from '@xyflow/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiscoveryLayout, DiscoveryNode } from '../../../types';
import { DiscoveryHoverCard } from './discovery_hover_card';
import {
  HoverCardActionsContext,
  HoverCardSourceContext,
  type HoverCardActions,
  type HoverCardSource,
  type HoverPoint,
  type HoverTarget,
} from './hover_card_context';

const HOVER_DELAY_MS = 120;

export interface DiscoveryHoverCardProviderProps {
  aiIndexId: string;
  layout: DiscoveryLayout;
  /** KI dots are not part of `layout`. */
  kiNodes: readonly DiscoveryNode[];
  children: React.ReactNode;
}

export const DiscoveryHoverCardProvider = ({
  aiIndexId,
  layout,
  kiNodes,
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
    (nodeId: string, point: HoverPoint, followsPointer: boolean) => {
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined;
        setTarget({ nodeId, point, followsPointer });
      }, HOVER_DELAY_MS);
    },
    [clearTimer]
  );

  const show = useCallback(
    (nodeId: string, point: HoverPoint) => schedule(nodeId, point, true),
    [schedule]
  );

  const showOnFocus = useCallback(
    (nodeId: string, point: HoverPoint) => {
      if (isKeyboardInputRef.current) {
        schedule(nodeId, point, false);
      }
    },
    [schedule]
  );

  const actions = useMemo<HoverCardActions>(
    () => ({
      show,
      showOnFocus,
      hide,
      cardId,
    }),
    [show, showOnFocus, hide, cardId]
  );

  const source = useMemo<HoverCardSource>(
    () => ({
      aiIndexId,
      layout,
    }),
    [aiIndexId, layout]
  );

  useEffect(
    () => () => {
      clearTimer();
    },
    [clearTimer]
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
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hide]);

  useOnViewportChange({ onStart: hide });

  const hoveredNode =
    target === undefined
      ? undefined
      : (layout.byId.get(target.nodeId) ?? kiNodes.find(({ id }) => id === target.nodeId));

  return (
    <HoverCardActionsContext.Provider value={actions}>
      <HoverCardSourceContext.Provider value={source}>
        {children}
        {target !== undefined && hoveredNode !== undefined ? (
          <DiscoveryHoverCard
            id={cardId}
            node={hoveredNode}
            point={target.point}
            followsPointer={target.followsPointer}
          />
        ) : null}
      </HoverCardSourceContext.Provider>
    </HoverCardActionsContext.Provider>
  );
};
