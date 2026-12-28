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
import {
  ANCHOR_OFFSET_PX,
  CARD_MAX_WIDTH_PX,
  CARD_MIN_WIDTH_PX,
  VIEWPORT_MARGIN_PX,
} from './constants';

const placeCard = (element: HTMLDivElement, anchor: HTMLElement): void => {
  const { top, left } = findPopoverPosition({
    anchor,
    popover: element,
    position: 'right',
    offset: ANCHOR_OFFSET_PX,
    buffer: VIEWPORT_MARGIN_PX,
  });
  element.style.transform = `translate(${left}px, ${top}px)`;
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

// Rendered inside the portal, so its effects run once the panel is in the DOM.
const HoverCardSurface = ({
  id,
  node,
  anchor,
  layout,
  aiIndexId,
}: DiscoveryHoverCardProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const panelRef = useRef<HTMLDivElement>(null);

  const panelCss = css({
    position: 'absolute',
    top: 0,
    left: 0,
    pointerEvents: 'none',
    zIndex: euiTheme.levels.menu,
    width: 'max-content',
    minWidth: CARD_MIN_WIDTH_PX,
    maxWidth: CARD_MAX_WIDTH_PX,
    overflowWrap: 'anywhere',
  });

  useLayoutEffect(() => {
    if (panelRef.current !== null) {
      placeCard(panelRef.current, anchor);
    }
  }, [anchor]);

  return (
    <EuiPanel
      panelRef={panelRef}
      id={id}
      css={panelCss}
      role="tooltip"
      paddingSize="s"
      hasShadow
      hasBorder={false}
      data-test-subj="contextDiscoveryGraphHoverCard"
    >
      {/* Keyed so retargeting to another node doesn't keep the previous node's query data. */}
      <HoverCardBody key={node.id} node={node} layout={layout} aiIndexId={aiIndexId} />
    </EuiPanel>
  );
};

export const DiscoveryHoverCard = (props: DiscoveryHoverCardProps): React.ReactElement => (
  <EuiPortal>
    <HoverCardSurface {...props} />
  </EuiPortal>
);
