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
import React, { useContext, useEffect } from 'react';
import type { DiscoveryLayout, DiscoveryNode } from '../../../types';
import { getCardPosition } from './discovery_hover_card';
import { DiscoveryHoverCardProvider } from './discovery_hover_card_provider';
import {
  HoverCardActionsContext,
  type HoverCardActions,
  type HoverPoint,
  useHoverCardSource,
} from './hover_card_context';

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

const AI_INDEX_ID = 'test-ai-index';

const groupNode: DiscoveryNode = {
  id: 'group-1',
  level: 'group',
  groupId: 'fact',
  key: 'group:facts',
  label: 'Facts',
  cx: 0,
  cy: 0,
  r: 40,
};

const typeNode: DiscoveryNode = {
  id: 'type-1',
  level: 'type',
  groupId: 'fact',
  key: 'playbook',
  label: 'Playbook',
  count: 2,
  parentId: groupNode.id,
  cx: 10,
  cy: 10,
  r: 24,
};

const kiNode: DiscoveryNode = {
  id: 'ki-1',
  level: 'ki',
  groupId: 'fact',
  key: 'backing-1:ki-42',
  label: 'KI label',
  parentId: 'type:topic',
  cx: 20,
  cy: 20,
  r: 12,
  dotR: 3,
  ki: { id: 'ki-42', index: 'backing-1' },
};

const layout: DiscoveryLayout = {
  nodes: [groupNode, typeNode],
  byId: new Map([
    [groupNode.id, groupNode],
    [typeNode.id, typeNode],
  ]),
};

const kiNodes: readonly DiscoveryNode[] = [kiNode];

let childRenderCount = 0;

const CountingChild = () => {
  childRenderCount += 1;
  return <div data-test-subj="counting-child" />;
};

const SourceProbe = ({
  onSource,
}: {
  onSource: (value: ReturnType<typeof useHoverCardSource>) => void;
}) => {
  const source = useHoverCardSource();
  useEffect(() => {
    onSource(source);
  }, [source, onSource]);
  return null;
};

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
        data-test-subj="show-second-group"
        onClick={() => show(groupNode.id, { x: 10, y: 10 })}
      >
        show group again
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

const renderProvider = (probe?: React.ReactNode) =>
  render(
    <EuiProvider>
      <ReactFlowProvider>
        <DiscoveryHoverCardProvider aiIndexId={AI_INDEX_ID} layout={layout} kiNodes={kiNodes}>
          <HoverCardActionsProbe />
          <CountingChild />
          {probe}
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

const expectedTransform = (point: HoverPoint): string => {
  const { x, y } = getCardPosition(point, MOCK_CARD_SIZE, {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  return `translate(${x}px, ${y}px)`;
};

let programmaticShow: HoverCardActions['show'] | undefined;

const ProgrammaticShowProbe = () => {
  const { show } = useContext(HoverCardActionsContext);
  useEffect(() => {
    programmaticShow = show;
  }, [show]);
  return null;
};

describe('DiscoveryHoverCardProvider', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    childRenderCount = 0;
    viewportChangeOptions = undefined;
    mockUseOnViewportChange.mockClear();
    programmaticShow = undefined;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not show the card before the hover delay elapses', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(119);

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
      advanceHoverDelay(120);

      expect(screen.getByTestId('contextDiscoveryGraphHoverCard')).toBeInTheDocument();
      expect(screen.getByText(bodyText)).toBeInTheDocument();
    }
  );

  it('shows the ki card when the node is only listed in kiNodes', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(120);

    expect(screen.getByTestId('contextDiscoveryGraphHoverCard')).toBeInTheDocument();
    expect(screen.getByText('mock-ki-card-body')).toBeInTheDocument();
    expect(layout.byId.has(kiNode.id)).toBe(false);
  });

  it('renders no card when the node id is not in layout or kiNodes', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-missing'));
    advanceHoverDelay(120);

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('replaces a pending show with the latest node before the delay elapses', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-group'));
    advanceHoverDelay(50);
    await user.click(screen.getByTestId('show-type-replace'));
    advanceHoverDelay(120);

    expect(screen.getByTestId('contextDiscoveryGraphHoverCard')).toBeInTheDocument();
    expect(screen.getByText('mock-type-card-body')).toBeInTheDocument();
    expect(screen.queryByText('mock-group-card-body')).not.toBeInTheDocument();
  });

  it('hide() removes the card', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(120);

    await user.click(screen.getByTestId('hide-card'));

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('dismisses on window pointerdown in the capture phase', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(120);

    act(() => {
      fireEvent.pointerDown(window);
    });

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('dismisses on Escape', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(120);

    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('does not dismiss on keys other than Escape', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(120);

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
    advanceHoverDelay(120);

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();

    act(() => {
      fireEvent.keyDown(window, { key: 'Tab' });
    });

    act(() => {
      fireEvent.focus(screen.getByTestId('focus-target-for-ki'));
    });
    advanceHoverDelay(120);

    expect(screen.getByTestId('contextDiscoveryGraphHoverCard')).toBeInTheDocument();
    expect(screen.getByText('mock-ki-card-body')).toBeInTheDocument();
  });

  it('sets the card wrapper id to the cardId from hover card actions', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    const cardId = screen.getByTestId('hover-card-probe-card-id').textContent;
    expect(cardId).toBeTruthy();

    await user.click(screen.getByTestId('show-group'));
    advanceHoverDelay(120);

    const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
    expect(card).toHaveAttribute('id', cardId);
  });

  it('dismisses when the viewport change onStart callback runs', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(120);

    act(() => {
      viewportChangeOptions?.onStart?.();
    });

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
    expect(mockUseOnViewportChange).toHaveBeenCalled();
  });

  it('does not show the card when hide() runs before the delay', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(60);

    await user.click(screen.getByTestId('hide-card'));
    advanceHoverDelay(120);

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
  });

  it('does not show a card after unmount when a hover timer is still pending', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const removePointerDown = jest.spyOn(window, 'removeEventListener');
    const removeKeyDown = jest.spyOn(window, 'removeEventListener');

    const view = renderProvider();
    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(50);

    view.unmount();
    advanceHoverDelay(120);

    expect(screen.queryByTestId('contextDiscoveryGraphHoverCard')).not.toBeInTheDocument();
    expect(
      removePointerDown.mock.calls.some(
        ([event, , options]) => event === 'pointerdown' && options === true
      )
    ).toBe(true);
    expect(removeKeyDown.mock.calls.some(([event]) => event === 'keydown')).toBe(true);

    removePointerDown.mockRestore();
    removeKeyDown.mockRestore();
  });

  it('does not re-render children when the hover target changes', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderProvider();
    const rendersAfterMount = childRenderCount;

    await user.click(screen.getByTestId('show-ki'));
    advanceHoverDelay(120);

    expect(screen.getByTestId('contextDiscoveryGraphHoverCard')).toBeInTheDocument();
    expect(childRenderCount).toBe(rendersAfterMount);
  });

  describe('followsPointer from show vs showOnFocus', () => {
    let getBoundingClientRectSpy: jest.SpyInstance<DOMRect, []>;

    beforeEach(() => {
      getBoundingClientRectSpy = jest
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockReturnValue(makeDomRect(MOCK_CARD_SIZE.width, MOCK_CARD_SIZE.height));
    });

    afterEach(() => {
      getBoundingClientRectSpy.mockRestore();
    });

    it('mouse show() opens a card that follows pointermove after the delay', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      renderProvider();

      const anchor = { x: 100, y: 200 };
      await user.click(screen.getByTestId('show-group'));
      advanceHoverDelay(120);

      const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
      expect(card.style.transform).toBe(expectedTransform(anchor));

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
    });

    it('keyboard showOnFocus opens a card anchored at the focus point and ignoring pointermove', async () => {
      renderProvider();

      const focusAnchor = { x: 80, y: 90 };

      act(() => {
        fireEvent.keyDown(window, { key: 'Tab' });
      });
      act(() => {
        fireEvent.focus(screen.getByTestId('focus-target-for-ki'));
      });
      advanceHoverDelay(120);

      const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
      expect(card.style.transform).toBe(expectedTransform(focusAnchor));

      act(() => {
        window.dispatchEvent(
          new MouseEvent('pointermove', { clientX: 400, clientY: 500, bubbles: true })
        );
      });

      expect(card.style.transform).toBe(expectedTransform(focusAnchor));
    });

    it('show() on the same node after a keyboard-opened card makes pointermove update position again', async () => {
      renderProvider(<ProgrammaticShowProbe />);

      const focusAnchor = { x: 80, y: 90 };
      const mouseAnchor = { x: 300, y: 400 };

      act(() => {
        fireEvent.keyDown(window, { key: 'Tab' });
      });
      act(() => {
        fireEvent.focus(screen.getByTestId('focus-target-for-ki'));
      });
      advanceHoverDelay(120);

      const card = screen.getByTestId('contextDiscoveryGraphHoverCard');
      expect(card.style.transform).toBe(expectedTransform(focusAnchor));

      act(() => {
        programmaticShow?.(kiNode.id, mouseAnchor);
      });
      advanceHoverDelay(120);

      expect(card.style.transform).toBe(expectedTransform(mouseAnchor));

      const pointerAfterMove = { x: 50, y: 60 };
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
    });
  });

  it('exposes hover card source to descendants via useHoverCardSource', () => {
    let capturedSource: ReturnType<typeof useHoverCardSource> | undefined;
    const onSource = (value: ReturnType<typeof useHoverCardSource>) => {
      capturedSource = value;
    };

    renderProvider(<SourceProbe onSource={onSource} />);

    expect(capturedSource).toEqual({ aiIndexId: AI_INDEX_ID, layout });
  });
});
