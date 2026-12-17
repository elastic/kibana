/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiPanel, EuiPortal, findPopoverPosition, useEuiTheme } from '@elastic/eui';
import React, { useLayoutEffect, useRef } from 'react';
import type { DiscoveryLayout, DiscoveryNode } from '../../../types';
import { GroupCardBody } from './group_card_body';
import { KiCardBody } from './ki_card_body';
import type { HoverCardBodyProps } from './hover_card_context';
import { TypeCardBody } from './type_card_body';

const CARD_MIN_WIDTH_PX = 240;
const CARD_MAX_WIDTH_PX = 320;
const VIEWPORT_MARGIN_PX = 8;
const ANCHOR_OFFSET_PX = 12;

const placeCard = (element: HTMLDivElement, anchor: HTMLElement): void => {
  const { top, left } = findPopoverPosition({
    anchor,
    popover: element,
    position: 'right',
    offset: ANCHOR_OFFSET_PX,
    buffer: VIEWPORT_MARGIN_PX,
  });
  element.style.transform = `translate(${left}px, ${top}px)`;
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
  /** Shape element the card is placed next to. */
  anchor: HTMLElement;
  layout: DiscoveryLayout;
  aiIndexId: string;
}

// Rendered inside the portal, so its effects run once the wrapper is in the DOM.
const HoverCardSurface = ({
  id,
  node,
  anchor,
  layout,
  aiIndexId,
}: DiscoveryHoverCardProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const wrapperRef = useRef<HTMLDivElement>(null);

  const wrapperCss = css({
    position: 'absolute',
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
    const place = () => placeCard(element, anchor);
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [anchor]);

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
