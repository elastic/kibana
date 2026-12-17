/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import './__fixtures__/react_flow_test_setup';
import React from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Trail } from '@kbn/alertzero-common';
import { TrailGraph } from './trail_graph';
import { getPinnedPath, splitPinnedAlert } from './trail_pin';
import { renderWithProviders } from './__fixtures__/render_with_providers';
import {
  PIN_ALERT_A,
  PIN_ALERT_B,
  PIN_CLASSIFICATION_ID,
  PIN_DECISION_ID,
  forkedTrail,
  mixedDecisionTrail,
  recordedInvestigationNode,
  twoAlertGroupTrail,
} from './__fixtures__/trail_fixtures';

// A jsdom canvas has no size to compute a viewport from, so the tests spy on the `fitView` the
// instance exposes and assert on its options.
const mockFitView = jest.fn().mockResolvedValue(true);

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useReactFlow: () => ({ ...actual.useReactFlow(), fitView: mockFitView }),
  };
});

// The canvas props the graph passes: the path list must keep its identity while it is the same.
const mockCanvasProps = jest.fn();

jest.mock('@kbn/alertzero-graph', () => {
  const actual = jest.requireActual('@kbn/alertzero-graph');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    GraphCanvas: (props: Record<string, unknown>) => {
      mockCanvasProps(props);
      return createElement(actual.GraphCanvas, props);
    },
  };
});

const CLASSIFICATION_PIN = `${PIN_CLASSIFICATION_ID}#pin`;
const DECISION_PIN = `${PIN_DECISION_ID}#pin`;

type GraphProps = React.ComponentProps<typeof TrailGraph>;

const renderGraph = async (props: GraphProps) => {
  const onPinChange = jest.fn();
  const onOnlyPathChange = jest.fn();
  const element = (next: GraphProps) => (
    <TrailGraph onPinChange={onPinChange} onOnlyPathChange={onOnlyPathChange} {...next} />
  );
  const utils = renderWithProviders(element(props));
  await waitFor(() =>
    expect(screen.getAllByTestId('trailNode-classification').length).toBeGreaterThan(0)
  );
  return {
    ...utils,
    onPinChange,
    onOnlyPathChange,
    update: (next: GraphProps) => utils.rerender(element(next)),
  };
};

/** The cards of a node type, with the id of the alert rows each lists. */
const cardsOf = (type: string): string[][] =>
  screen
    .getAllByTestId(`trailNode-${type}`)
    .map((card) =>
      [...card.querySelectorAll('[data-test-subj^="trailAlertRow-"]')].map((row) =>
        (row.getAttribute('data-test-subj') ?? '').replace('trailAlertRow-', '')
      )
    );

const cardWithAlerts = (type: string, alertIds: string[]): HTMLElement => {
  const index = cardsOf(type).findIndex(
    (ids) => ids.length === alertIds.length && alertIds.every((id) => ids.includes(id))
  );
  if (index < 0) throw new Error(`no ${type} card lists exactly ${alertIds.join(', ')}`);
  return screen.getAllByTestId(`trailNode-${type}`)[index];
};

/** The ids of the nodes the canvas drew. */
const drawnNodeIds = (): string[] =>
  [...document.querySelectorAll('.react-flow__node')].map(
    (node) => node.getAttribute('data-id') ?? ''
  );

/** Ids of the edges the canvas drew as the path of the pinned alert. */
const pathEdgeIds = (container: HTMLElement): string[] =>
  [...container.querySelectorAll('[data-edge-path="true"]')]
    .map((path) => path.closest('[data-testid^="rf__edge-"]')?.getAttribute('data-testid') ?? '')
    .map((testId) => testId.replace('rf__edge-', ''))
    .sort();

const drawnEdgeIds = (container: HTMLElement): string[] =>
  [...container.querySelectorAll('[data-testid^="rf__edge-"]')]
    .map((edge) => (edge.getAttribute('data-testid') ?? '').replace('rf__edge-', ''))
    .sort();

/** The expected path of PIN_ALERT_B of the split two-alert trail, from the pure function. */
const expectedPathEdgeIds = (pinnedAlertId: string): string[] => {
  const split = splitPinnedAlert(twoAlertGroupTrail(), pinnedAlertId);
  const path = getPinnedPath(split, pinnedAlertId);
  const contextIds = new Set(
    split.edges.filter(({ kind }) => kind === 'context').map(({ id }) => id)
  );
  return [...(path?.edgeIds ?? [])].filter((id) => !contextIds.has(id)).sort();
};

const anyDimming = (container: HTMLElement): boolean =>
  container.querySelectorAll('[data-dimmed], [data-edge-dimmed]').length > 0 ||
  [
    ...container.querySelectorAll<HTMLElement>(
      '[data-test-subj="alertzeroGraphNode"], .react-flow__edge'
    ),
  ].some(
    (element) =>
      window.getComputedStyle(element).opacity !== '1' &&
      window.getComputedStyle(element).opacity !== ''
  );

describe('TrailGraph pin', () => {
  beforeEach(() => {
    mockFitView.mockClear();
    mockCanvasProps.mockClear();
  });

  describe('the split', () => {
    it('draws the pinned alert as its own classification and decision card, and the rest in the others', async () => {
      await renderGraph({ trail: twoAlertGroupTrail(), pinnedAlertId: PIN_ALERT_B });

      expect(cardsOf('classification').sort()).toEqual([[PIN_ALERT_A], [PIN_ALERT_B]]);
      expect(cardsOf('triage_decision').sort()).toEqual([[PIN_ALERT_A], [PIN_ALERT_B]]);
      expect(screen.getAllByTestId('trailNode-investigation')).toHaveLength(1);
    });

    it('draws the trail as it is without a pin', async () => {
      await renderGraph({ trail: twoAlertGroupTrail() });

      expect(cardsOf('classification')).toEqual(
        [[PIN_ALERT_A, PIN_ALERT_B].sort()].map((ids) => expect.arrayContaining(ids))
      );
      expect(screen.queryByTestId('trailPinChip')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodePinMark')).not.toBeInTheDocument();
      expect(document.querySelectorAll('[data-edge-path]')).toHaveLength(0);
    });

    it('marks the pinned piece cards with a pin and no other card', async () => {
      await renderGraph({ trail: twoAlertGroupTrail(), pinnedAlertId: PIN_ALERT_B });

      const marks = screen.getAllByTestId('trailNodePinMark');
      expect(marks).toHaveLength(2);
      expect(marks.every((mark) => mark.getAttribute('aria-label') === 'Pinned alert')).toBe(true);
      expect(
        within(cardWithAlerts('classification', [PIN_ALERT_B])).getByTestId('trailNodePinMark')
      ).toBeInTheDocument();
      expect(
        within(cardWithAlerts('triage_decision', [PIN_ALERT_B])).getByTestId('trailNodePinMark')
      ).toBeInTheDocument();
      expect(
        within(cardWithAlerts('classification', [PIN_ALERT_A])).queryByTestId('trailNodePinMark')
      ).not.toBeInTheDocument();
    });

    it('does not split an alert that is alone in its group, and pins its own cards', async () => {
      await renderGraph({ trail: forkedTrail('a1'), pinnedAlertId: 'a4' });

      expect(cardsOf('classification').filter((ids) => ids.includes('a4'))).toEqual([['a4']]);
      expect(screen.getAllByTestId('trailNode-classification')).toHaveLength(2);
      expect(screen.getAllByTestId('trailNodePinMark')).toHaveLength(2);
    });
  });

  describe('the highlight', () => {
    it('draws the edges of the path of the pinned alert as the path, and only those', async () => {
      const { container } = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
      });

      await waitFor(() => expect(pathEdgeIds(container).length).toBeGreaterThan(0));
      expect(pathEdgeIds(container)).toEqual(expectedPathEdgeIds(PIN_ALERT_B));
      // The other chain (the rest piece of the group) has edges that are drawn but are not the path.
      const others = drawnEdgeIds(container).filter((id) => !pathEdgeIds(container).includes(id));
      expect(others.length).toBeGreaterThan(0);
      expect(others.some((id) => id.includes(PIN_CLASSIFICATION_ID) || id.includes('#pin'))).toBe(
        true
      );
    });

    it('draws the chain of the other alert as it is, and the pinned one only on its own pieces', async () => {
      const { container } = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
      });

      await waitFor(() => expect(pathEdgeIds(container).length).toBeGreaterThan(0));
      const path = pathEdgeIds(container);
      const restEdges = drawnEdgeIds(container).filter(
        (id) => id.includes(PIN_DECISION_ID) && !id.includes('#pin')
      );
      expect(restEdges.length).toBeGreaterThan(0);
      restEdges.forEach((id) => expect(path).not.toContain(id));
    });

    it('never draws the evidence note edge as the path', async () => {
      const { container } = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
      });

      await waitFor(() => expect(pathEdgeIds(container).length).toBeGreaterThan(0));
      const contextIds = twoAlertGroupTrail()
        .edges.filter(({ kind }) => kind === 'context')
        .map(({ id }) => id);
      expect(contextIds.length).toBeGreaterThan(0);
      expect(drawnEdgeIds(container)).toEqual(expect.arrayContaining(contextIds));
      contextIds.forEach((id) => expect(pathEdgeIds(container)).not.toContain(id));
    });

    it('dims nothing: every node and edge is drawn at full opacity', async () => {
      const { container } = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
      });

      await waitFor(() => expect(pathEdgeIds(container).length).toBeGreaterThan(0));
      expect(anyDimming(container)).toBe(false);
    });

    it('keeps a card operable: its pin button still pins that alert', async () => {
      const { onPinChange } = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
      });

      fireEvent.click(
        within(cardWithAlerts('classification', [PIN_ALERT_A])).getByTestId(
          `trailAlertPin-${PIN_ALERT_A}`
        )
      );

      expect(onPinChange).toHaveBeenCalledWith(PIN_ALERT_A);
    });

    it('draws no path without a pin, or with a pin that names no alert of the trail', async () => {
      const first = await renderGraph({ trail: twoAlertGroupTrail() });
      await waitFor(() =>
        expect(first.container.querySelectorAll('[data-edge-state]').length).toBeGreaterThan(0)
      );
      expect(pathEdgeIds(first.container)).toEqual([]);
      first.unmount();

      const second = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: 'not-an-alert',
      });
      await waitFor(() =>
        expect(second.container.querySelectorAll('[data-edge-state]').length).toBeGreaterThan(0)
      );
      expect(pathEdgeIds(second.container)).toEqual([]);
    });

    it('stops drawing the path when the pin is removed', async () => {
      const trail = twoAlertGroupTrail();
      const { update, container } = await renderGraph({ trail, pinnedAlertId: PIN_ALERT_B });
      await waitFor(() => expect(pathEdgeIds(container).length).toBeGreaterThan(0));

      update({ trail });

      await waitFor(() => expect(pathEdgeIds(container)).toEqual([]));
      expect(screen.getAllByTestId('trailNode-classification')).toHaveLength(1);
    });

    it('hands the canvas the same list while the path is the same', async () => {
      const trail = twoAlertGroupTrail();
      const { update, container } = await renderGraph({ trail, pinnedAlertId: PIN_ALERT_B });
      await waitFor(() => expect(pathEdgeIds(container).length).toBeGreaterThan(0));
      const before = mockCanvasProps.mock.calls.length;

      update({ trail, pinnedAlertId: PIN_ALERT_B });
      update({ trail, pinnedAlertId: PIN_ALERT_B });

      const lists = mockCanvasProps.mock.calls
        .slice(before - 1)
        .map(([props]) => props.highlightedEdgeIds);
      expect(lists.length).toBeGreaterThan(1);
      lists.forEach((list) => expect(list).toBe(lists[0]));
    });
  });

  describe('show only the path', () => {
    it('hides the other chains of the trail', async () => {
      await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
        onlyPath: true,
      });

      expect(cardsOf('classification')).toEqual([[PIN_ALERT_B]]);
      expect(cardsOf('triage_decision')).toEqual([[PIN_ALERT_B]]);
      expect(screen.getByTestId('trailNode-evidence')).toBeInTheDocument();
      expect(screen.getByTestId('trailNode-investigation')).toBeInTheDocument();
    });

    it('still draws the edges of the path as the path', async () => {
      const { container } = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
        onlyPath: true,
      });

      await waitFor(() => expect(pathEdgeIds(container).length).toBeGreaterThan(0));
      expect(pathEdgeIds(container)).toEqual(expectedPathEdgeIds(PIN_ALERT_B));
      expect(anyDimming(container)).toBe(false);
    });

    it('draws every card of the trail again when it is turned off', async () => {
      const trail = twoAlertGroupTrail();
      const { update } = await renderGraph({
        trail,
        pinnedAlertId: PIN_ALERT_B,
        onlyPath: true,
      });
      expect(screen.getAllByTestId('trailNode-classification')).toHaveLength(1);

      update({ trail, pinnedAlertId: PIN_ALERT_B, onlyPath: false });

      await waitFor(() =>
        expect(screen.getAllByTestId('trailNode-classification')).toHaveLength(2)
      );
    });

    it('is ignored when the pin names no alert of the trail', async () => {
      await renderGraph({ trail: twoAlertGroupTrail(), pinnedAlertId: 'nope', onlyPath: true });

      expect(cardsOf('classification')).toHaveLength(1);
      expect(cardsOf('classification')[0]).toEqual(
        expect.arrayContaining([PIN_ALERT_A, PIN_ALERT_B])
      );
      expect(screen.queryByTestId('trailPinChip')).not.toBeInTheDocument();
    });
  });

  describe('the header chip', () => {
    it('names the pinned alert with a copy button and a link to it', async () => {
      await renderGraph({ trail: twoAlertGroupTrail(), pinnedAlertId: PIN_ALERT_B });

      const chip = screen.getByTestId('trailPinChip');
      expect(chip.closest('.react-flow__panel')).toHaveClass('top', 'right');
      expect(within(chip).getByRole('img', { name: 'Pinned alert' })).toBeInTheDocument();
      const id = within(chip).getByTestId(`trailPinChipAlertId-${PIN_ALERT_B}`);
      expect(id).toHaveTextContent(PIN_ALERT_B);
      expect(id).toHaveAttribute('title', PIN_ALERT_B);
      expect(id).toHaveAttribute('target', '_blank');
      expect(id.getAttribute('href')).toMatch(/\/alerts\?.*ids:\(values:!\(f95802e8/);
      expect(within(chip).getByRole('button', { name: 'Copy alert ID' })).toBeInTheDocument();
    });

    it('unpins from its button', async () => {
      const { onPinChange } = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
      });

      fireEvent.click(
        within(screen.getByTestId('trailPinChip')).getByRole('button', { name: 'Unpin alert' })
      );

      expect(onPinChange).toHaveBeenCalledTimes(1);
      expect(onPinChange).toHaveBeenCalledWith(undefined);
    });

    it('has the switch for the path only, off by default, and reports its changes', async () => {
      const { onOnlyPathChange, update } = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
      });

      // The jest id mock gives the switch and its label one id, so the name is read from the chip text.
      const toggle = screen.getByRole('switch');
      expect(toggle).toBe(screen.getByTestId('trailPinOnlySwitch'));
      expect(screen.getByTestId('trailPinChip')).toHaveTextContent("Show only this alert's path");
      expect(toggle).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(toggle);
      expect(onOnlyPathChange).toHaveBeenCalledWith(true);

      update({ trail: twoAlertGroupTrail(), pinnedAlertId: PIN_ALERT_B, onlyPath: true });
      await waitFor(() =>
        expect(screen.getByTestId('trailPinOnlySwitch')).toHaveAttribute('aria-checked', 'true')
      );
      fireEvent.click(screen.getByTestId('trailPinOnlySwitch'));
      expect(onOnlyPathChange).toHaveBeenLastCalledWith(false);
    });

    it('shows no chip without a pin or when the pin names no alert of the trail', async () => {
      const first = await renderGraph({ trail: twoAlertGroupTrail() });
      expect(screen.queryByTestId('trailPinChip')).not.toBeInTheDocument();
      first.unmount();

      await renderGraph({ trail: twoAlertGroupTrail(), pinnedAlertId: 'not-an-alert' });
      expect(screen.queryByTestId('trailPinChip')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailPinOnlySwitch')).not.toBeInTheDocument();
    });
  });

  describe('the rows', () => {
    it('pin the alert of a row and unpin the pinned one', async () => {
      const { onPinChange } = await renderGraph({
        trail: twoAlertGroupTrail(),
        pinnedAlertId: PIN_ALERT_B,
      });

      const pinnedRowButtons = screen.getAllByTestId(`trailAlertPin-${PIN_ALERT_B}`);
      expect(
        pinnedRowButtons.every((button) => button.getAttribute('aria-pressed') === 'true')
      ).toBe(true);
      fireEvent.click(pinnedRowButtons[0]);
      expect(onPinChange).toHaveBeenLastCalledWith(undefined);

      const otherButtons = screen.getAllByTestId(`trailAlertPin-${PIN_ALERT_A}`);
      expect(otherButtons.every((button) => button.getAttribute('aria-pressed') === 'false')).toBe(
        true
      );
      fireEvent.click(otherButtons[0]);
      expect(onPinChange).toHaveBeenLastCalledWith(PIN_ALERT_A);
    });

    it('have no pin button when the graph is not given a way to pin', async () => {
      await renderGraph({ trail: twoAlertGroupTrail(), onPinChange: undefined });

      expect(screen.queryAllByTestId(/^trailAlertPin-/)).toHaveLength(0);
    });
  });

  describe('the focus after a pin or an unpin', () => {
    /** Applies the pin the graph asks for, like the flyout and the page do. */
    const PinHarness: React.FC<{ initialPin?: string; trail?: Trail }> = ({
      initialPin,
      trail,
    }) => {
      const [pinnedAlertId, setPinnedAlertId] = React.useState<string | undefined>(initialPin);
      const [shownTrail] = React.useState(() => trail ?? twoAlertGroupTrail());
      return (
        <TrailGraph
          trail={shownTrail}
          pinnedAlertId={pinnedAlertId}
          onPinChange={setPinnedAlertId}
        />
      );
    };

    const renderHarness = async (initialPin?: string, trail?: Trail) => {
      renderWithProviders(<PinHarness initialPin={initialPin} trail={trail} />);
      await waitFor(() =>
        expect(screen.getAllByTestId('trailNode-classification').length).toBeGreaterThan(0)
      );
    };

    /** The pin button of an alert inside the graph node with that id. */
    const pinButtonIn = (nodeId: string, alertId: string): HTMLElement => {
      const node = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${nodeId}"]`);
      if (!node) throw new Error(`no node ${nodeId}`);
      return within(node).getByTestId(`trailAlertPin-${alertId}`);
    };

    /** A click as a user makes it: the button has the focus first, which `fireEvent.click` does not give. */
    const activate = (button: HTMLElement) => {
      act(() => button.focus());
      fireEvent.click(button);
    };

    it('moves the focus to the pin button in the new card after a pin', async () => {
      await renderHarness();
      activate(pinButtonIn(PIN_CLASSIFICATION_ID, PIN_ALERT_B));

      await waitFor(() => expect(pinButtonIn(CLASSIFICATION_PIN, PIN_ALERT_B)).toHaveFocus());
      expect(pinButtonIn(CLASSIFICATION_PIN, PIN_ALERT_B)).toHaveAttribute('aria-pressed', 'true');
      expect(document.body).not.toHaveFocus();
    });

    it('follows the card the pin was made in: a pin from the decision card lands in the decision card', async () => {
      await renderHarness();
      activate(pinButtonIn(PIN_DECISION_ID, PIN_ALERT_B));

      await waitFor(() => expect(pinButtonIn(DECISION_PIN, PIN_ALERT_B)).toHaveFocus());
    });

    it('moves the focus back to the alert in the merged card after an unpin', async () => {
      await renderHarness(PIN_ALERT_B);
      activate(pinButtonIn(CLASSIFICATION_PIN, PIN_ALERT_B));

      await waitFor(() => expect(pinButtonIn(PIN_CLASSIFICATION_ID, PIN_ALERT_B)).toHaveFocus());
      expect(pinButtonIn(PIN_CLASSIFICATION_ID, PIN_ALERT_B)).toHaveAttribute(
        'aria-pressed',
        'false'
      );
    });

    it('moves the focus to the alert in its card after the chip unpins it', async () => {
      await renderHarness(PIN_ALERT_B);
      activate(screen.getByTestId('trailPinChipUnpin'));

      await waitFor(() => expect(screen.queryByTestId('trailPinChip')).not.toBeInTheDocument());
      await waitFor(() =>
        expect(screen.getAllByTestId(`trailAlertPin-${PIN_ALERT_B}`)[0]).toHaveFocus()
      );
    });

    it('keeps trying while the new button cannot take the focus yet (React Flow hides a node until it is measured)', async () => {
      await renderHarness();
      const realFocus = HTMLElement.prototype.focus;
      let isShown = false;
      const focusSpy = jest.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
        this: HTMLElement,
        options?: FocusOptions
      ) {
        const isInNewCard =
          this.closest('.react-flow__node')?.getAttribute('data-id') === CLASSIFICATION_PIN;
        if (isInNewCard && !isShown) return;
        realFocus.call(this, options);
      });
      activate(pinButtonIn(PIN_CLASSIFICATION_ID, PIN_ALERT_B));

      const newButton = await waitFor(() => pinButtonIn(CLASSIFICATION_PIN, PIN_ALERT_B));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(newButton).not.toHaveFocus();

      isShown = true;
      act(() => {
        const node = newButton.closest<HTMLElement>('.react-flow__node');
        if (node) node.style.visibility = 'visible';
      });

      await waitFor(() => expect(newButton).toHaveFocus());
      focusSpy.mockRestore();
    });

    it('leaves the focus on the button that was activated when it stays drawn, though another card gets a new button', async () => {
      // `z` is alone in its decision card, which a pin does not split, and listed with others in the classification, which it does.
      await renderHarness(undefined, mixedDecisionTrail());
      const button = pinButtonIn('decision:d2', 'z');
      // Some browsers do not focus a button on a click, so the page has the focus: it must not be given to the new button.
      act(() => button.focus());
      act(() => button.blur());
      fireEvent.click(button);

      await waitFor(() =>
        expect(
          document.querySelector('.react-flow__node[data-id="class:false_positive#pin"]')
        ).not.toBeNull()
      );
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

      expect(button.isConnected).toBe(true);
      expect(document.body).toHaveFocus();
    });

    it('asks for the focus once: a later change of the pin from outside moves none', async () => {
      const { update } = await renderGraph({ trail: twoAlertGroupTrail() });
      activate(pinButtonIn(PIN_CLASSIFICATION_ID, PIN_ALERT_B));

      update({ trail: twoAlertGroupTrail(), pinnedAlertId: PIN_ALERT_B });
      await waitFor(() => expect(pinButtonIn(CLASSIFICATION_PIN, PIN_ALERT_B)).toHaveFocus());

      const focusSpy = jest.spyOn(HTMLElement.prototype, 'focus');
      act(() => (document.activeElement as HTMLElement).blur());
      update({ trail: twoAlertGroupTrail(), pinnedAlertId: undefined });
      await waitFor(() => expect(cardsOf('classification')).toHaveLength(1));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

      expect(focusSpy).not.toHaveBeenCalled();
      expect(document.body).toHaveFocus();
      focusSpy.mockRestore();
    });

    it('moves no focus on the first render, with or without a pin', async () => {
      await renderHarness(PIN_ALERT_B);
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

      expect(document.body).toHaveFocus();
    });

    it('moves no focus when the pin changes without a pin control (the URL, a poll)', async () => {
      const { update } = await renderGraph({ trail: twoAlertGroupTrail() });

      update({ trail: twoAlertGroupTrail(), pinnedAlertId: PIN_ALERT_B });
      await waitFor(() => expect(cardsOf('classification')).toHaveLength(2));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

      expect(document.body).toHaveFocus();
    });

    it('leaves the focus where the user moved it before the new card was drawn', async () => {
      await renderHarness();
      activate(pinButtonIn(PIN_CLASSIFICATION_ID, PIN_ALERT_B));
      const other = document.createElement('button');
      document.body.appendChild(other);
      act(() => other.focus());

      await waitFor(() => expect(cardsOf('classification')).toHaveLength(2));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

      expect(other).toHaveFocus();
      other.remove();
    });
  });

  describe('the initial view and the focus cycle', () => {
    const lastFit = () => mockFitView.mock.calls[mockFitView.mock.calls.length - 1][0];
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    const fitIds = (): string[] => lastFit().nodes.map(({ id }: { id: string }) => id);

    it("opens on the pinned alert's group, not on the group of the server's focus alert", async () => {
      // The server focus alert a1 is a candidate whose proposal is in progress: that pipeline would open.
      await renderGraph({ trail: forkedTrail('a1'), pinnedAlertId: 'a4' });
      await waitFor(() => expect(mockFitView).toHaveBeenCalled());
      await settle();

      expect(fitIds()).toEqual(['class:true_positive', 'decision:tp', 'investigation:inv-2']);
    });

    it('opens on the split nodes of the pinned alert, not on nodes that are not drawn', async () => {
      await renderGraph({ trail: forkedTrail('a1'), pinnedAlertId: 'a3' });
      await waitFor(() => expect(mockFitView).toHaveBeenCalled());
      await settle();

      // decision:fp-below lists the alert alone, so it is the pinned piece without being split.
      expect(fitIds().sort()).toEqual(
        ['class:false_positive#pin', 'decision:fp-below', 'investigation:inv-1'].sort()
      );
      fitIds().forEach((id) => expect(drawnNodeIds()).toContain(id));
    });

    it('cycles to the group of the pinned alert from the start of the trail', async () => {
      await renderGraph({ trail: forkedTrail('a1'), pinnedAlertId: 'a4' });
      await settle();
      mockFitView.mockClear();

      fireEvent.click(screen.getByTestId('alertzeroGraphControlsFocusNext'));
      fireEvent.click(screen.getByTestId('alertzeroGraphControlsFocusNext'));

      expect(fitIds()).toContain('class:true_positive');
    });

    it('keeps the server focus alert when the pin names no alert of the trail', async () => {
      await renderGraph({ trail: forkedTrail('a1'), pinnedAlertId: 'nope' });
      await waitFor(() => expect(mockFitView).toHaveBeenCalled());
      await settle();

      expect(fitIds()).toEqual(['investigation:inv-1', 'proposal:prop-1', 'review:review-exec-1']);
    });

    it('opens on the pinned alert group when only its path is drawn', async () => {
      await renderGraph({ trail: forkedTrail('a1'), pinnedAlertId: 'a4', onlyPath: true });
      await waitFor(() => expect(mockFitView).toHaveBeenCalled());
      await settle();

      fitIds().forEach((id) =>
        expect(screen.queryAllByTestId(/^trailNode-/).length > 0 || id === '').toBe(true)
      );
      expect(fitIds()).toEqual(['class:true_positive', 'decision:tp', 'investigation:inv-2']);
    });
  });

  describe('opened from a proposal', () => {
    const PROPOSAL_ID = 'prop-1';
    const PIPELINE = [
      'investigation:inv-1',
      'creation:creation-exec-1',
      'proposal:prop-1',
      'review:review-exec-1',
    ];
    const lastFit = () => mockFitView.mock.calls[mockFitView.mock.calls.length - 1][0];
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    const lastCanvasProps = () =>
      mockCanvasProps.mock.calls[mockCanvasProps.mock.calls.length - 1][0];

    /** The proposal has been decided (closed), so only the opened proposal can make its pipeline first. */
    const decidedProposalTrail = (): Trail => {
      const trail = twoAlertGroupTrail();
      return {
        ...trail,
        nodes: trail.nodes.map((node) =>
          node.type === 'proposal' ? { ...node, status: 'completed' } : node
        ),
      };
    };

    /** The rows that are drawn as the focus alert: bold and shaded. */
    const focusRows = (): Element[] => [...document.querySelectorAll('[data-focus="true"]')];

    it('draws the trail as it is: no pin chip, no pin mark, no split node', async () => {
      const { container } = await renderGraph({
        trail: twoAlertGroupTrail(),
        openedFromProposalId: PROPOSAL_ID,
      });

      expect(screen.queryByTestId('trailPinChip')).not.toBeInTheDocument();
      expect(screen.queryByTestId('trailNodePinMark')).not.toBeInTheDocument();
      expect(drawnNodeIds().filter((id) => id.includes('#pin'))).toEqual([]);
      expect(cardsOf('classification')).toEqual([
        expect.arrayContaining([PIN_ALERT_A, PIN_ALERT_B]),
      ]);
      expect(cardsOf('triage_decision')).toEqual([
        expect.arrayContaining([PIN_ALERT_A, PIN_ALERT_B]),
      ]);
      await waitFor(() =>
        expect(container.querySelectorAll('[data-edge-state]').length).toBeGreaterThan(0)
      );
      expect(pathEdgeIds(container)).toEqual([]);
      expect(anyDimming(container)).toBe(false);
    });

    it('highlights no alert row: the server focus alert is only the lookup key', async () => {
      // Baseline: the same trail without the proposal marks the focus alert (B) in its rows.
      const baseline = await renderGraph({ trail: twoAlertGroupTrail() });
      expect(focusRows().length).toBeGreaterThan(0);
      baseline.unmount();

      await renderGraph({ trail: twoAlertGroupTrail(), openedFromProposalId: PROPOSAL_ID });

      expect(focusRows()).toEqual([]);
      expect(document.querySelectorAll('[aria-current="true"]')).toHaveLength(0);
    });

    it('opens on the pipeline of that proposal, also when it is not in progress', async () => {
      await renderGraph({ trail: decidedProposalTrail(), openedFromProposalId: PROPOSAL_ID });
      await waitFor(() => expect(mockFitView).toHaveBeenCalled());
      await settle();

      expect(lastFit().nodes.map(({ id }: { id: string }) => id)).toEqual(PIPELINE);
      const [first, ...rest] = lastCanvasProps().focusTargets;
      expect(first).toMatchObject({ kind: 'proposal', nodeIds: PIPELINE });
      expect(rest.map(({ kind }: { kind: string }) => kind)).toEqual(['origin']);
      expect(lastCanvasProps().initialFitNodeIds).toEqual(PIPELINE);
    });

    it('has no alert group target: nothing is the focus alert', async () => {
      await renderGraph({ trail: twoAlertGroupTrail(), openedFromProposalId: PROPOSAL_ID });

      const kinds = lastCanvasProps().focusTargets.map(({ kind }: { kind: string }) => kind);
      expect(kinds).not.toContain('alert_group');
      expect(kinds[0]).toBe('proposal');
    });

    it('opens on the start of the trail for a proposal the trail does not have', async () => {
      await renderGraph({ trail: decidedProposalTrail(), openedFromProposalId: 'ghost' });

      expect(lastCanvasProps().focusTargets.map(({ kind }: { kind: string }) => kind)).toEqual([
        'origin',
      ]);
      expect(focusRows()).toEqual([]);
    });

    it('lets a row pin its alert', async () => {
      const { onPinChange } = await renderGraph({
        trail: twoAlertGroupTrail(),
        openedFromProposalId: PROPOSAL_ID,
      });

      fireEvent.click(
        within(cardWithAlerts('classification', [PIN_ALERT_A, PIN_ALERT_B])).getByTestId(
          `trailAlertPin-${PIN_ALERT_A}`
        )
      );

      expect(onPinChange).toHaveBeenCalledWith(PIN_ALERT_A);
    });

    it('pins an explicit pin as usual: the split, the chip and the path come back', async () => {
      const { container } = await renderGraph({
        trail: twoAlertGroupTrail(),
        openedFromProposalId: PROPOSAL_ID,
        pinnedAlertId: PIN_ALERT_A,
      });

      expect(screen.getByTestId('trailPinChip')).toBeInTheDocument();
      expect(cardsOf('classification').sort()).toEqual([[PIN_ALERT_A], [PIN_ALERT_B]]);
      await waitFor(() => expect(pathEdgeIds(container).length).toBeGreaterThan(0));
      expect(pathEdgeIds(container)).toEqual(expectedPathEdgeIds(PIN_ALERT_A));
    });

    it('still marks the alert a trail opened from an alert pins', async () => {
      await renderGraph({ trail: twoAlertGroupTrail(), pinnedAlertId: PIN_ALERT_B });

      expect(screen.getByTestId('trailPinChip')).toBeInTheDocument();
    });
  });

  describe('an open panel', () => {
    const withRecordedInvestigation = (): Trail => {
      const trail = forkedTrail('a1');
      const recorded = recordedInvestigationNode('inv-1', {}, { id: 'investigation:inv-1' });
      return {
        ...trail,
        nodes: trail.nodes.map((node) => (node.id === recorded.id ? recorded : node)),
      };
    };

    it('closes when the pin hides its node and does not open again when the node returns', async () => {
      const trail = withRecordedInvestigation();
      const { update } = await renderGraph({ trail, pinnedAlertId: 'a4' });
      fireEvent.click(screen.getByRole('button', { name: 'Show details of Investigation' }));
      expect(await screen.findByRole('dialog', { name: 'Investigation' })).toBeInTheDocument();

      update({ trail, pinnedAlertId: 'a4', onlyPath: true });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      update({ trail, pinnedAlertId: 'a4', onlyPath: false });
      await waitFor(() => expect(screen.getAllByTestId('trailNode-investigation')).toHaveLength(2));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('stays open when the pin keeps its node on the path', async () => {
      const trail = withRecordedInvestigation();
      const { update } = await renderGraph({ trail, pinnedAlertId: 'a1' });
      fireEvent.click(screen.getByRole('button', { name: 'Show details of Investigation' }));
      await screen.findByRole('dialog', { name: 'Investigation' });

      update({ trail, pinnedAlertId: 'a1', onlyPath: true });

      await waitFor(() =>
        expect(screen.getAllByTestId('trailNode-classification')).toHaveLength(1)
      );
      expect(screen.getByRole('dialog', { name: 'Investigation' })).toBeInTheDocument();
    });

    it('opens the Investigation panel from a split trail', async () => {
      await renderGraph({ trail: withRecordedInvestigation(), pinnedAlertId: 'a3' });

      fireEvent.click(screen.getByRole('button', { name: 'Show details of Investigation' }));

      expect(await screen.findByRole('dialog', { name: 'Investigation' })).toBeInTheDocument();
    });
  });
});

// The node ids of the pieces are the ones the canvas draws.
describe('the ids of the split trail', () => {
  it('draws the pinned pieces under their ids', async () => {
    await renderGraph({ trail: twoAlertGroupTrail(), pinnedAlertId: PIN_ALERT_B });

    expect(drawnNodeIds()).toEqual(
      expect.arrayContaining([
        CLASSIFICATION_PIN,
        DECISION_PIN,
        PIN_CLASSIFICATION_ID,
        PIN_DECISION_ID,
      ])
    );
  });
});
