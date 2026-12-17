/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlowProvider } from '@xyflow/react';
import React, { useContext } from 'react';
import { toLayout } from '../../layout/pack_layout';
import { getCardPosition } from './discovery_hover_card';
import { DiscoveryHoverCardProvider, HOVER_DELAY_MS } from './discovery_hover_card_provider';
import { HoverCardActionsContext, type HoverPoint } from './hover_card_context';
import { AI_INDEX_ID, makeDomRect, makeGroupNode, makeKiNode, makeTypeNode } from './test_utils';

jest.mock('./group_card_body', () => ({
  GroupCardBody: () => <span>mock-group-card-body</span>,
}));

jest.mock('./type_card_body', () => ({
  TypeCardBody: () => <span>mock-type-card-body</span>,
}));

jest.mock('./ki_card_body', () => ({
  KiCardBody: () => <span>mock-ki-card-body</span>,
}));

let viewportChangeOptions: { onStart?: () => void } | undefined;

const mockUseOnViewportChange = jest.fn((options: { onStart?: () => void }) => {
  viewportChangeOptions = options;
});

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useOnViewportChange: (options: { onStart?: () => void }) => mockUseOnViewportChange(options),
  };
});

const groupNode = makeGroupNode({ id: 'group-1' });
const typeNode = makeTypeNode({ id: 'type-1', parentId: groupNode.id });
const kiNode = makeKiNode({ id: 'ki-1' });
const layout = toLayout([groupNode, typeNode]);
const kiNodes = [kiNode];

const HoverCardActionsProbe = () => {
  const { show, showOnFocus, hide, cardId } = useContext(HoverCardActionsContext);

  return (
    <div data-test-subj="hover-card-actions-probe">
      <span data-test-subj="hover-card-probe-card-id">{cardId}</span>
      <button
        type="button"
        data-test-subj="show-group"
        onClick={() => show(groupNode.id, { x: 100, y: 200 })}
      >
        show group
      </button>
      <button
        type="button"
        data-test-subj="show-type"
        onClick={() => show(typeNode.id, { x: 100, y: 200 })}
      >
        show type
      </button>
      <button
        type="button"
        data-test-subj="show-ki"
        onClick={() => show(kiNode.id, { x: 100, y: 200 })}
      >
        show ki
      </button>
      <button
        type="button"
        data-test-subj="show-missing"
        onClick={() => show('missing-node', { x: 50, y: 50 })}
      >
        show missing
      </button>
      <button
        type="button"
        data-test-subj="show-type-replace"
        onClick={() => show(typeNode.id, { x: 300, y: 400 })}
      >
        show type replace
      </button>
      <button
        type="button"
        data-test-subj="show-on-focus-ki"
        onClick={() => showOnFocus(kiNode.id, { x: 80, y: 90 })}
      >
        show on focus ki
      </button>
      <button
        type="button"
        data-test-subj="focus-target-for-ki"
        onFocus={() => showOnFocus(kiNode.id, { x: 80, y: 90 })}
      >
        focus target
      </button>
      <button type="button" data-test-subj="hide-card" onClick={() => hide()}>
        hide
      </button>
    </div>
  );
};

const renderProvider = () =>
  render(
    <EuiProvider>
      <ReactFlowProvider>
        <DiscoveryHoverCardProvider aiIndexId={AI_INDEX_ID} layout={layout} kiNodes={kiNodes}>
          <HoverCardActionsProbe />
        </DiscoveryHoverCardProvider>
      </ReactFlowProvider>
    </EuiProvider>
  );

const advanceHoverDelay = (ms: number) => {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
};

const MOCK_CARD_SIZE = { width: 120, height: 90 };

const expectedTransform = (point: HoverPoint): string => {
  const { x, y } = getCardPosition(point, MOCK_CARD_SIZE, {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  return `translate(${x}px, ${y}px)`;
};

describe('DiscoveryHoverCardProvider', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    viewportChangeOptions = undefined;
    mockUseOnViewportChange.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not show the card before the hover delay elapses', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(HOVER_DELAY_MS - 1);

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it.each([
    ['group', 'show-group', 'mock-group-card-body'],
    ['type', 'show-type', 'mock-type-card-body'],
    ['ki', 'show-ki', 'mock-ki-card-body'],
  ] as const)(
    'shows the %s card body after the hover delay',
    async (_level, buttonId, bodyText) => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      renderProvider();

      await user.click(screen.getByTestId(buttonId));
      advanceHoverDelay(HOVER_DELAY_MS);

      expect(screen.getByTestId('contextDiscoveryGraphHoverCard')).toBeInTheDocument();
      expect(screen.getByText(bodyText)).toBeInTheDocument();
    }
  );

  it('renders no card when the node id is not in layout or kiNodes', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-missing'));
    advanceHoverDelay(HOVER_DELAY_MS);

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('replaces a pending show with the latest node before the delay elapses', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-group'));
    advanceHoverDelay(50);
    await user.click(screen.getByTestId('show-type-replace'));
    advanceHoverDelay(HOVER_DELAY_MS);

    expect(screen.getByTestId('contextDiscoveryGraphHoverCard')).toBeInTheDocument();
    expect(screen.getByText('mock-type-card-body')).toBeInTheDocument();
    expect(screen.queryByText('mock-group-card-body')).not.toBeInTheDocument();
  });

  it('hide() removes the card', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(HOVER_DELAY_MS);

    await user.click(screen.getByTestId('hide-card'));

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('dismisses on window pointerdown in the capture phase', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(HOVER_DELAY_MS);

    act(() => {
      fireEvent.pointerDown(window);
    });

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('dismisses on Escape', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(HOVER_DELAY_MS);

    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('does not dismiss on keys other than Escape', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(HOVER_DELAY_MS);

    act(() => {
      fireEvent.keyDown(window, { key: 'Tab' });
    });

    expect(screen.getByTestId('contextDiscoveryGraphHoverCard')).toBeInTheDocument();
  });

  it('showOnFocus does nothing after pointerdown but shows after keyboard input', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    act(() => {
      fireEvent.pointerDown(window);
    });

    await user.click(screen.getByTestId('show-on-focus-ki'));
    advanceHoverDelay(HOVER_DELAY_MS);

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();

    act(() => {
      fireEvent.keyDown(window, { key: 'Tab' });
    });

    act(() => {
      fireEvent.focus(screen.getByTestId('focus-target-for-ki'));
    });
    advanceHoverDelay(HOVER_DELAY_MS);

    expect(screen.getByTestId('contextDiscoveryGraphHoverCard')).toBeInTheDocument();
    expect(screen.getByText('mock-ki-card-body')).toBeInTheDocument();
  });

  it('dismisses when the viewport change onStart callback runs', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(HOVER_DELAY_MS);

    act(() => {
      viewportChangeOptions?.onStart?.();
    });

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('does not show the card when hide() runs before the delay', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(60);

    await user.click(screen.getByTestId('hide-card'));
    advanceHoverDelay(HOVER_DELAY_MS);

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('does not show a card after unmount when a hover timer is still pending', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const view = renderProvider();
    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(50);

    view.unmount();
    advanceHoverDelay(HOVER_DELAY_MS);

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('show follows the pointer and showOnFocus keeps a fixed anchor', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const getBoundingClientRectSpy = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(makeDomRect(MOCK_CARD_SIZE.width, MOCK_CARD_SIZE.height));

    renderProvider();

    const mouseAnchor = { x: 100, y: 200 };
    await user.click(screen.getByTestId('show-group'));
    advanceHoverDelay(HOVER_DELAY_MS);

    const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
    expect(card.style.transform).toBe(expectedTransform(mouseAnchor));

    const pointerAfterMove = { x: 250, y: 300 };
    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', {
          clientX: pointerAfterMove.x,
          clientY: pointerAfterMove.y,
          bubbles: true,
        })
      );
    });
    expect(card.style.transform).toBe(expectedTransform(pointerAfterMove));

    act(() => {
      fireEvent.keyDown(window, { key: 'Tab' });
    });
    act(() => {
      fireEvent.focus(screen.getByTestId('focus-target-for-ki'));
    });
    advanceHoverDelay(HOVER_DELAY_MS);

    const focusAnchor = { x: 80, y: 90 };
    expect(card.style.transform).toBe(expectedTransform(focusAnchor));

    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', { clientX: 400, clientY: 500, bubbles: true })
      );
    });
    expect(card.style.transform).toBe(expectedTransform(focusAnchor));

    getBoundingClientRectSpy.mockRestore();
  });
});
