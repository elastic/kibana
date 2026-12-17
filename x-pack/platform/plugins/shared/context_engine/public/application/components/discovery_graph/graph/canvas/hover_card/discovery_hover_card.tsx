/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiPanel, EuiPortal, useEuiTheme } from '@elastic/eui';
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import type { DiscoveryLayout, DiscoveryNode } from '../../../types';
import { GroupCardBody } from './group_card_body';
import { KiCardBody } from './ki_card_body';
import type { HoverCardBodyProps, HoverPoint } from './hover_card_context';
import { TypeCardBody } from './type_card_body';

const CARD_MIN_WIDTH_PX = 240;
const CARD_MAX_WIDTH_PX = 320;
export const POINTER_OFFSET_PX = 14;
export const VIEWPORT_MARGIN_PX = 8;

export const getCardPosition = (
  point: HoverPoint,
  cardSize: { width: number; height: number },
  viewport: { width: number; height: number }
): { x: number; y: number } => {
  const { width, height } = cardSize;

  let x = point.x + POINTER_OFFSET_PX;
  let y = point.y + POINTER_OFFSET_PX;

  if (x + width > viewport.width - VIEWPORT_MARGIN_PX) {
    x = point.x - POINTER_OFFSET_PX - width;
  }
  if (y + height > viewport.height - VIEWPORT_MARGIN_PX) {
    y = point.y - POINTER_OFFSET_PX - height;
  }

  const maxX = Math.max(VIEWPORT_MARGIN_PX, viewport.width - width - VIEWPORT_MARGIN_PX);
  const maxY = Math.max(VIEWPORT_MARGIN_PX, viewport.height - height - VIEWPORT_MARGIN_PX);

  return {
    x: Math.min(Math.max(x, VIEWPORT_MARGIN_PX), maxX),
    y: Math.min(Math.max(y, VIEWPORT_MARGIN_PX), maxY),
  };
};

const measureCardSize = (element: HTMLDivElement): { width: number; height: number } => {
  const { width, height } = element.getBoundingClientRect();
  return { width, height };
};

const applyCardPosition = (
  element: HTMLDivElement,
  point: HoverPoint,
  size: { width: number; height: number }
): void => {
  const { x, y } = getCardPosition(point, size, {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  element.style.transform = `translate(${x}px, ${y}px)`;
  element.style.visibility = 'visible';
};

const HoverCardBody = ({ node, layout, aiIndexId }: HoverCardBodyProps): React.ReactElement => {
  switch (node.level) {
    case 'group':
      return <GroupCardBody node={node} layout={layout} aiIndexId={aiIndexId} />;
    case 'type':
      return <TypeCardBody node={node} layout={layout} aiIndexId={aiIndexId} />;
    case 'ki':
      return <KiCardBody node={node} layout={layout} aiIndexId={aiIndexId} />;
  }
};

export interface DiscoveryHoverCardProps {
  /** Referenced by the hovered shape's `aria-describedby`. */
  id: string;
  node: DiscoveryNode;
  point: HoverPoint;
  /** Whether the card trails the pointer. Off for cards opened by keyboard focus. */
  followsPointer: boolean;
  layout: DiscoveryLayout;
  aiIndexId: string;
}

// Rendered inside the portal, so its effects run once the wrapper is in the DOM.
const HoverCardSurface = ({
  id,
  node,
  point,
  followsPointer,
  layout,
  aiIndexId,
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

  useLayoutEffect(() => {
    const element = wrapperRef.current;
    if (element === null) {
      return;
    }
    pointRef.current = point;
    sizeRef.current = measureCardSize(element);
    applyCardPosition(element, point, sizeRef.current);
  }, [point]);

  useLayoutEffect(() => {
    const element = wrapperRef.current;
    if (element === null) {
      return;
    }
    const observer = new ResizeObserver(() => {
      sizeRef.current = measureCardSize(element);
      applyCardPosition(element, pointRef.current, sizeRef.current);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const element = wrapperRef.current;
    if (!followsPointer || element === null) {
      return;
    }
    const onPointerMove = ({ clientX, clientY }: PointerEvent) => {
      pointRef.current = { x: clientX, y: clientY };
      applyCardPosition(element, pointRef.current, sizeRef.current);
    };

    window.addEventListener('pointermove', onPointerMove);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [followsPointer]);

  return (
    <div
      ref={wrapperRef}
      id={id}
      css={wrapperCss}
      role="tooltip"
      data-test-subj="contextDiscoveryGraphHoverCard"
    >
      <EuiPanel paddingSize="s" hasShadow hasBorder={false}>
        <HoverCardBody node={node} layout={layout} aiIndexId={aiIndexId} />
      </EuiPanel>
    </div>
  );
};

export const DiscoveryHoverCard = (props: DiscoveryHoverCardProps): React.ReactElement => (
  <EuiPortal>
    <HoverCardSurface {...props} />
  </EuiPortal>
);
