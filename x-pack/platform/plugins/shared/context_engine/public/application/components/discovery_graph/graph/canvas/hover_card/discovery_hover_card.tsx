/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiPanel, EuiPortal, useEuiTheme } from '@elastic/eui';
import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { DiscoveryNode } from '../../../types';
import { GroupCardBody } from './group_card_body';
import { KiCardBody } from './ki_card_body';
import type { HoverPoint } from './hover_card_context';
import { TypeCardBody } from './type_card_body';

export const CARD_MIN_WIDTH_PX = 240;
export const CARD_MAX_WIDTH_PX = 320;
export const POINTER_OFFSET_PX = 14;
export const VIEWPORT_MARGIN_PX = 8;

export const getCardPosition = (
  point: HoverPoint,
  cardSize: { width: number; height: number },
  viewport: { width: number; height: number }
): { x: number; y: number } => {
  const { width, height } = cardSize;
  const margin = VIEWPORT_MARGIN_PX;
  const offset = POINTER_OFFSET_PX;

  let x = point.x + offset;
  let y = point.y + offset;

  if (x + width > viewport.width - margin) {
    x = point.x - offset - width;
  }
  if (y + height > viewport.height - margin) {
    y = point.y - offset - height;
  }

  const maxX = Math.max(margin, viewport.width - width - margin);
  const maxY = Math.max(margin, viewport.height - height - margin);

  return {
    x: Math.min(Math.max(x, margin), maxX),
    y: Math.min(Math.max(y, margin), maxY),
  };
};

const HoverCardBody = ({ node }: { node: DiscoveryNode }): React.ReactElement => {
  switch (node.level) {
    case 'group':
      return <GroupCardBody node={node} />;
    case 'type':
      return <TypeCardBody node={node} />;
    case 'ki':
      return <KiCardBody node={node} />;
  }
};

export interface DiscoveryHoverCardProps {
  /** Referenced by the hovered shape's `aria-describedby`. */
  id: string;
  node: DiscoveryNode;
  point: HoverPoint;
  /** Whether the card trails the pointer. Off for cards opened by keyboard focus. */
  followsPointer: boolean;
}

const HoverCardSurface = ({
  id,
  node,
  point,
  followsPointer,
}: DiscoveryHoverCardProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const pointRef = useRef<HoverPoint>(point);
  // Measured on resize only: reading it on every pointer move forces a layout each time.
  const sizeRef = useRef({ width: 0, height: 0 });

  const wrapperCss = css({
    position: 'fixed',
    top: 0,
    left: 0,
    pointerEvents: 'none',
    zIndex: euiTheme.levels.menu,
    width: 'max-content',
    minWidth: CARD_MIN_WIDTH_PX,
    maxWidth: CARD_MAX_WIDTH_PX,
    overflowWrap: 'anywhere',
    visibility: 'hidden',
  });

  const measure = useCallback(() => {
    const element = wrapperRef.current;
    if (element === null) {
      return;
    }
    const { width, height } = element.getBoundingClientRect();
    sizeRef.current = { width, height };
  }, []);

  const applyPosition = useCallback(() => {
    const element = wrapperRef.current;
    if (element === null) {
      return;
    }
    const { x, y } = getCardPosition(pointRef.current, sizeRef.current, {
      width: window.innerWidth,
      height: window.innerHeight,
    });
    element.style.transform = `translate(${x}px, ${y}px)`;
    element.style.visibility = 'visible';
  }, []);

  useLayoutEffect(() => {
    pointRef.current = point;
    measure();
    applyPosition();
  }, [point, node, measure, applyPosition]);

  useEffect(() => {
    if (!followsPointer) {
      return;
    }
    const onPointerMove = (event: PointerEvent) => {
      pointRef.current = { x: event.clientX, y: event.clientY };
      applyPosition();
    };

    window.addEventListener('pointermove', onPointerMove);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [followsPointer, applyPosition]);

  useLayoutEffect(() => {
    const element = wrapperRef.current;
    if (element === null || typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(() => {
      measure();
      applyPosition();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [measure, applyPosition]);

  return (
    <div
      ref={wrapperRef}
      id={id}
      css={wrapperCss}
      role="tooltip"
      data-test-subj="contextDiscoveryGraphHoverCard"
    >
      <EuiPanel paddingSize="s" hasShadow hasBorder={false} borderRadius="m" color="plain">
        <HoverCardBody node={node} />
      </EuiPanel>
    </div>
  );
};

export const DiscoveryHoverCard = (props: DiscoveryHoverCardProps): React.ReactElement => (
  <EuiPortal>
    <HoverCardSurface {...props} />
  </EuiPortal>
);
