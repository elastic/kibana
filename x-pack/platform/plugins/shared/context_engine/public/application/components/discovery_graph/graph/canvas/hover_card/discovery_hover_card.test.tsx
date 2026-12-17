/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { act, render, screen } from '@testing-library/react';
import React from 'react';
import type { DiscoveryNode } from '../../../types';
import {
  CARD_MIN_WIDTH_PX,
  DiscoveryHoverCard,
  getCardPosition,
  POINTER_OFFSET_PX,
  VIEWPORT_MARGIN_PX,
} from './discovery_hover_card';
import type { HoverPoint } from './hover_card_context';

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

const groupNode: DiscoveryNode = {
  id: 'group-node',
  level: 'group',
  groupId: 'fact',
  key: 'group:facts',
  label: 'Facts',
  cx: 0,
  cy: 0,
  r: 40,
};

const defaultPoint: HoverPoint = { x: 50, y: 60 };

const makeDomRect = (width: number, height: number): DOMRect => ({
  x: 0,
  y: 0,
  width,
  height,
  top: 0,
  right: width,
  bottom: height,
  left: 0,
  toJSON: () => ({}),
});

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
  });

  const renderCard = (
    point: HoverPoint = defaultPoint,
    node: DiscoveryNode = groupNode,
    followsPointer = true
  ) =>
    render(
      <EuiProvider>
        <DiscoveryHoverCard
          id={HOVER_CARD_ID}
          node={node}
          point={point}
          followsPointer={followsPointer}
        />
      </EuiProvider>
    );

  it('renders a tooltip with pointer-events none on the positioned wrapper', () => {
    renderCard();

    const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
    expect(card).toHaveAttribute('id', HOVER_CARD_ID);
    expect(card).toHaveAttribute('role', 'tooltip');
    const styles = window.getComputedStyle(card);
    expect(styles.pointerEvents).toBe('none');
    expect(styles.minWidth).toBe(`${CARD_MIN_WIDTH_PX}px`);
  });

  it('positions and shows the card on mount without waiting for pointermove', () => {
    renderCard();

    const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
    const expected = getCardPosition(
      defaultPoint,
      { width: 120, height: 90 },
      { width: window.innerWidth, height: window.innerHeight }
    );

    expect(card.style.visibility).toBe('visible');
    expect(card.style.transform).toBe(`translate(${expected.x}px, ${expected.y}px)`);
  });

  it('updates transform on pointermove when followsPointer is true', () => {
    renderCard(defaultPoint, groupNode, true);

    const measureCallsAfterMount = getBoundingClientRectSpy.mock.calls.length;
    expect(measureCallsAfterMount).toBeGreaterThan(0);

    const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
    const lastPointer = { x: 210, y: 250 };
    const expectedAfterMove = getCardPosition(
      lastPointer,
      { width: 120, height: 90 },
      { width: window.innerWidth, height: window.innerHeight }
    );

    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', {
          clientX: 180,
          clientY: 220,
          bubbles: true,
        })
      );
    });

    expect(getBoundingClientRectSpy.mock.calls.length).toBe(measureCallsAfterMount);

    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', {
          clientX: 200,
          clientY: 240,
          bubbles: true,
        })
      );
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', {
          clientX: lastPointer.x,
          clientY: lastPointer.y,
          bubbles: true,
        })
      );
    });

    expect(getBoundingClientRectSpy.mock.calls.length).toBe(measureCallsAfterMount);
    expect(card.style.transform).toBe(
      `translate(${expectedAfterMove.x}px, ${expectedAfterMove.y}px)`
    );
  });

  it('re-measures and re-positions when ResizeObserver fires and disconnects on unmount', () => {
    const view = renderCard();

    expect(resizeObserverObserve).toHaveBeenCalled();
    const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
    const measureCallsAfterMount = getBoundingClientRectSpy.mock.calls.length;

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

    expect(getBoundingClientRectSpy.mock.calls.length).toBeGreaterThan(measureCallsAfterMount);
    const expected = getCardPosition(
      defaultPoint,
      { width: 200, height: 100 },
      { width: window.innerWidth, height: window.innerHeight }
    );
    expect(card.style.transform).toBe(`translate(${expected.x}px, ${expected.y}px)`);

    view.unmount();
    expect(resizeObserverDisconnect).toHaveBeenCalled();
  });

  it('does not register pointermove on the window when followsPointer is false', () => {
    const addListenerSpy = jest.spyOn(window, 'addEventListener');
    const pointerMoveAdds = (): boolean =>
      addListenerSpy.mock.calls.some(([event]) => event === 'pointermove');

    renderCard(defaultPoint, groupNode, false);

    expect(pointerMoveAdds()).toBe(false);
    addListenerSpy.mockRestore();
  });

  it('does not update transform on pointermove when followsPointer is false', () => {
    renderCard(defaultPoint, groupNode, false);

    const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
    const initialTransform = card.style.transform;

    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', {
          clientX: 300,
          clientY: 400,
          bubbles: true,
        })
      );
    });

    expect(card.style.transform).toBe(initialTransform);
  });

  it('removes the pointermove listener when followsPointer changes from true to false', () => {
    const addListenerSpy = jest.spyOn(window, 'addEventListener');
    const removeListenerSpy = jest.spyOn(window, 'removeEventListener');

    const view = render(
      <EuiProvider>
        <DiscoveryHoverCard
          id={HOVER_CARD_ID}
          node={groupNode}
          point={defaultPoint}
          followsPointer
        />
      </EuiProvider>
    );

    expect(addListenerSpy.mock.calls.some(([event]) => event === 'pointermove')).toBe(true);

    view.rerender(
      <EuiProvider>
        <DiscoveryHoverCard
          id={HOVER_CARD_ID}
          node={groupNode}
          point={defaultPoint}
          followsPointer={false}
        />
      </EuiProvider>
    );

    expect(removeListenerSpy.mock.calls.some(([event]) => event === 'pointermove')).toBe(true);

    addListenerSpy.mockRestore();
    removeListenerSpy.mockRestore();
  });
});
