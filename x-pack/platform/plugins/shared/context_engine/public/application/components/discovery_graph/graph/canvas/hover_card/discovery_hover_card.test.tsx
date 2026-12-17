/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, screen } from '@testing-library/react';
import React from 'react';
import { toLayout } from '../../layout/pack_layout';
import {
  DiscoveryHoverCard,
  getCardPosition,
  POINTER_OFFSET_PX,
  VIEWPORT_MARGIN_PX,
} from './discovery_hover_card';
import type { HoverPoint } from './hover_card_context';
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

jest.mock('./type_card_body', () => ({
  TypeCardBody: () => <span>mock-type-card-body</span>,
}));

jest.mock('./ki_card_body', () => ({
  KiCardBody: () => <span>mock-ki-card-body</span>,
}));

const HOVER_CARD_ID = 'context-discovery-hover-card-test';

const layout = toLayout([makeGroupNode(), makeTypeNode(), makeKiNode()]);

const defaultPoint: HoverPoint = { x: 50, y: 60 };

describe('getCardPosition', () => {
  const viewport = { width: 400, height: 300 };
  const cardSize = { width: 100, height: 80 };

  it('places the card below and to the right of the pointer by default', () => {
    const point = { x: 100, y: 120 };
    expect(getCardPosition(point, cardSize, viewport)).toEqual({
      x: point.x + POINTER_OFFSET_PX,
      y: point.y + POINTER_OFFSET_PX,
    });
  });

  it('flips to the left when the card would overflow the right edge', () => {
    const point = { x: 330, y: 40 };
    expect(getCardPosition(point, cardSize, viewport)).toEqual({
      x: point.x - POINTER_OFFSET_PX - cardSize.width,
      y: point.y + POINTER_OFFSET_PX,
    });
  });

  it('flips above the pointer when the card would overflow the bottom edge', () => {
    const point = { x: 40, y: 250 };
    expect(getCardPosition(point, cardSize, viewport)).toEqual({
      x: point.x + POINTER_OFFSET_PX,
      y: point.y - POINTER_OFFSET_PX - cardSize.height,
    });
  });

  it('flips on both axes when the card would overflow the bottom-right corner', () => {
    const point = { x: 330, y: 250 };
    expect(getCardPosition(point, cardSize, viewport)).toEqual({
      x: point.x - POINTER_OFFSET_PX - cardSize.width,
      y: point.y - POINTER_OFFSET_PX - cardSize.height,
    });
  });

  it('does not flip when the default position fits exactly against the viewport margins', () => {
    const point = { x: 278, y: 198 };
    expect(getCardPosition(point, cardSize, viewport)).toEqual({
      x: point.x + POINTER_OFFSET_PX,
      y: point.y + POINTER_OFFSET_PX,
    });
  });

  it('clamps to the margin when a flip would place the card past the left edge', () => {
    const narrowViewport = { width: 150, height: 300 };
    const point = { x: 120, y: 50 };
    expect(getCardPosition(point, cardSize, narrowViewport)).toEqual({
      x: VIEWPORT_MARGIN_PX,
      y: point.y + POINTER_OFFSET_PX,
    });
  });

  it('clamps when the card is larger than the viewport', () => {
    const oversized = { width: 500, height: 400 };
    const point = { x: 10, y: 10 };
    expect(getCardPosition(point, oversized, viewport)).toEqual({
      x: VIEWPORT_MARGIN_PX,
      y: VIEWPORT_MARGIN_PX,
    });
  });
});

describe('DiscoveryHoverCard', () => {
  const nativeResizeObserver = global.ResizeObserver;
  let getBoundingClientRectSpy: jest.SpyInstance<DOMRect, []>;
  let resizeObserverCallback: ResizeObserverCallback | undefined;
  const resizeObserverDisconnect = jest.fn();
  const resizeObserverObserve = jest.fn();

  class ResizeObserverStub {
    constructor(callback: ResizeObserverCallback) {
      resizeObserverCallback = callback;
    }
    observe = resizeObserverObserve;
    disconnect = resizeObserverDisconnect;
    unobserve = jest.fn();
  }

  beforeEach(() => {
    resizeObserverCallback = undefined;
    resizeObserverDisconnect.mockClear();
    resizeObserverObserve.mockClear();
    global.ResizeObserver = ResizeObserverStub;

    getBoundingClientRectSpy = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(makeDomRect(120, 90));
  });

  afterEach(() => {
    getBoundingClientRectSpy.mockRestore();
    global.ResizeObserver = nativeResizeObserver;
  });

  const renderCard = (
    node = makeGroupNode(),
    point: HoverPoint = defaultPoint,
    followsPointer = true
  ) =>
    renderWithProviders(
      <DiscoveryHoverCard
        id={HOVER_CARD_ID}
        node={node}
        point={point}
        followsPointer={followsPointer}
        layout={layout}
        aiIndexId={AI_INDEX_ID}
      />
    );

  const cardTransform = (): string =>
    screen.getByTestId('contextDiscoveryGraphHoverCard').style.transform;

  it('positions and shows the card on mount without waiting for pointermove', () => {
    renderCard();

    const expected = getCardPosition(
      defaultPoint,
      { width: 120, height: 90 },
      { width: window.innerWidth, height: window.innerHeight }
    );

    const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
    expect(card.style.visibility).toBe('visible');
    expect(card.style.transform).toBe(`translate(${expected.x}px, ${expected.y}px)`);
  });

  it('renders the group card body for a group node', () => {
    renderCard(makeGroupNode());
    expect(screen.getByText('mock-group-card-body')).toBeInTheDocument();
  });

  it('renders the type card body for a type node', () => {
    renderCard(makeTypeNode());
    expect(screen.getByText('mock-type-card-body')).toBeInTheDocument();
  });

  it('renders the ki card body for a ki node', () => {
    renderCard(makeKiNode());
    expect(screen.getByText('mock-ki-card-body')).toBeInTheDocument();
  });

  it('updates transform on pointermove when followsPointer is true', () => {
    renderCard(makeGroupNode(), defaultPoint, true);

    const lastPointer = { x: 210, y: 250 };
    const expectedAfterMove = getCardPosition(
      lastPointer,
      { width: 120, height: 90 },
      { width: window.innerWidth, height: window.innerHeight }
    );

    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', {
          clientX: lastPointer.x,
          clientY: lastPointer.y,
          bubbles: true,
        })
      );
    });

    expect(cardTransform()).toBe(`translate(${expectedAfterMove.x}px, ${expectedAfterMove.y}px)`);
  });

  it('does not update transform on pointermove when followsPointer is false on mount', () => {
    renderCard(makeGroupNode(), defaultPoint, false);

    const initialTransform = cardTransform();

    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', {
          clientX: 300,
          clientY: 400,
          bubbles: true,
        })
      );
    });

    expect(cardTransform()).toBe(initialTransform);
  });

  it('stops following the pointer after followsPointer becomes false', () => {
    const view = renderCard(makeGroupNode(), defaultPoint, true);

    const transformAfterMount = cardTransform();

    view.rerender(
      <DiscoveryHoverCard
        id={HOVER_CARD_ID}
        node={makeGroupNode()}
        point={defaultPoint}
        followsPointer={false}
        layout={layout}
        aiIndexId={AI_INDEX_ID}
      />
    );

    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', {
          clientX: 400,
          clientY: 500,
          bubbles: true,
        })
      );
    });

    expect(cardTransform()).toBe(transformAfterMount);
  });

  it('re-measures and re-positions when ResizeObserver fires and disconnects on unmount', () => {
    const view = renderCard();

    expect(resizeObserverObserve).toHaveBeenCalled();
    const card = screen.getByTestId('contextDiscoveryGraphHoverCard');

    getBoundingClientRectSpy.mockReturnValue(makeDomRect(200, 100));

    const observerEntry: ResizeObserverEntry = {
      target: card,
      contentRect: makeDomRect(200, 100),
      borderBoxSize: [],
      contentBoxSize: [],
      devicePixelContentBoxSize: [],
    };

    act(() => {
      resizeObserverCallback?.([observerEntry], new ResizeObserverStub(() => {}));
    });

    const expected = getCardPosition(
      defaultPoint,
      { width: 200, height: 100 },
      { width: window.innerWidth, height: window.innerHeight }
    );
    expect(card.style.transform).toBe(`translate(${expected.x}px, ${expected.y}px)`);

    view.unmount();
    expect(resizeObserverDisconnect).toHaveBeenCalled();
  });

  it('does not throw when pointermove fires after unmount', () => {
    const view = renderCard(makeGroupNode(), defaultPoint, true);
    view.unmount();

    expect(() => {
      act(() => {
        window.dispatchEvent(
          new MouseEvent('pointermove', {
            clientX: 100,
            clientY: 200,
            bubbles: true,
          })
        );
      });
    }).not.toThrow();
  });
});
