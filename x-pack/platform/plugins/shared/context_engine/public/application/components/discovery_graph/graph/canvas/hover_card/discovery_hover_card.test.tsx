/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import type { DiscoveryNode } from '../../../types';
import { toLayout } from '../../layout/pack_layout';
import { DiscoveryHoverCard } from './discovery_hover_card';
import {
  AI_INDEX_ID,
  makeDomRect,
  makeGroupNode,
  makeKiNode,
  makeTypeNode,
  renderWithProviders,
} from './test_utils';

jest.mock('./group_card_body', () => ({
  GroupCardBody: () => <span>mock-group-card-body</span>,
}));

jest.mock('./type_card_body', () => {
  const { useState } = jest.requireActual('react');
  return {
    // Remembers the node it first mounted with, so a remount is observable.
    TypeCardBody: ({ node }: { node: { id: string } }) => {
      const [mountedNodeId] = useState(node.id);
      return <span data-mounted-node-id={mountedNodeId}>mock-type-card-body</span>;
    },
  };
});

jest.mock('./ki_card_body', () => ({
  KiCardBody: () => <span>mock-ki-card-body</span>,
}));

const HOVER_CARD_ID = 'context-discovery-hover-card-test';

const layout = toLayout([makeGroupNode(), makeTypeNode(), makeKiNode()]);

const makePositionedDomRect = (
  left: number,
  top: number,
  width: number,
  height: number
): DOMRect => ({
  x: left,
  y: top,
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
  toJSON: () => ({}),
});

const parseTranslate = (transform: string): { left: number; top: number } => {
  const match = transform.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/);
  if (match === null) {
    throw new Error(`Unexpected transform: ${transform}`);
  }
  return { left: Number(match[1]), top: Number(match[2]) };
};

describe('DiscoveryHoverCard', () => {
  let getBoundingClientRectSpy: jest.SpyInstance<DOMRect, []>;

  let anchorElement: HTMLDivElement;
  let anchorRect: DOMRect;
  let cardSize: { width: number; height: number };

  const mockBoundingClientRects = (): void => {
    getBoundingClientRectSpy = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function mockGetBoundingClientRect(this: HTMLElement) {
        if (this === anchorElement) {
          return anchorRect;
        }
        if (this.dataset.testSubj === 'contextDiscoveryGraphHoverCard') {
          return makeDomRect(cardSize.width, cardSize.height);
        }
        return makeDomRect(0, 0);
      });
  };

  beforeEach(() => {
    cardSize = { width: 120, height: 90 };
    anchorElement = document.createElement('div');
    anchorRect = makePositionedDomRect(100, 50, 40, 40);
    mockBoundingClientRects();
  });

  afterEach(() => {
    getBoundingClientRectSpy.mockRestore();
    anchorElement.remove();
  });

  const renderCard = (node: DiscoveryNode = makeGroupNode(), anchor: HTMLElement = anchorElement) =>
    renderWithProviders(
      <DiscoveryHoverCard
        id={HOVER_CARD_ID}
        node={node}
        anchor={anchor}
        layout={layout}
        aiIndexId={AI_INDEX_ID}
      />
    );

  const cardElement = (): HTMLElement => screen.getByTestId('contextDiscoveryGraphHoverCard');

  it('shows the card to the right of the anchor when there is room', () => {
    renderCard();

    const card = cardElement();
    const { left: cardLeft } = parseTranslate(card.style.transform);
    expect(cardLeft).toBeGreaterThanOrEqual(anchorRect.right);
  });

  it('flips the card to the left when the anchor is near the right viewport edge', () => {
    anchorRect = makePositionedDomRect(900, 50, 40, 40);
    renderCard();

    const { left: cardLeft } = parseTranslate(cardElement().style.transform);
    expect(cardLeft + cardSize.width).toBeLessThanOrEqual(anchorRect.left);
  });

  it('re-places when the anchor prop changes', () => {
    const leftAnchor = document.createElement('div');
    const rightAnchor = document.createElement('div');
    anchorRect = makePositionedDomRect(100, 50, 40, 40);
    anchorElement = leftAnchor;

    const view = renderCard(makeGroupNode(), leftAnchor);
    const leftPlacement = parseTranslate(cardElement().style.transform);

    anchorElement = rightAnchor;
    anchorRect = makePositionedDomRect(900, 50, 40, 40);
    view.rerender(
      <DiscoveryHoverCard
        id={HOVER_CARD_ID}
        node={makeGroupNode()}
        anchor={rightAnchor}
        layout={layout}
        aiIndexId={AI_INDEX_ID}
      />
    );

    const rightPlacement = parseTranslate(cardElement().style.transform);
    expect(rightPlacement.left).not.toBe(leftPlacement.left);
    expect(rightPlacement.left + cardSize.width).toBeLessThanOrEqual(anchorRect.left);

    leftAnchor.remove();
    rightAnchor.remove();
  });

  it('renders the group card body for a group node', () => {
    renderCard(makeGroupNode());
    expect(screen.getByText('mock-group-card-body')).toBeInTheDocument();
  });

  it('renders the type card body for a type node', () => {
    renderCard(makeTypeNode());
    expect(screen.getByText('mock-type-card-body')).toBeInTheDocument();
  });

  it('remounts the card body when it retargets to another node of the same level', () => {
    const view = renderCard(makeTypeNode({ id: 'type-a' }));
    expect(screen.getByText('mock-type-card-body')).toHaveAttribute(
      'data-mounted-node-id',
      'type-a'
    );

    view.rerender(
      <DiscoveryHoverCard
        id={HOVER_CARD_ID}
        node={makeTypeNode({ id: 'type-b' })}
        anchor={anchorElement}
        layout={layout}
        aiIndexId={AI_INDEX_ID}
      />
    );

    expect(screen.getByText('mock-type-card-body')).toHaveAttribute(
      'data-mounted-node-id',
      'type-b'
    );
  });

  it('renders the ki card body for a ki node', () => {
    renderCard(makeKiNode());
    expect(screen.getByText('mock-ki-card-body')).toBeInTheDocument();
  });
});
