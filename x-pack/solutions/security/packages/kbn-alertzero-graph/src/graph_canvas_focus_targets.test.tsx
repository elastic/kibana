/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiProvider } from '@elastic/eui';
import type { NodeProps } from '@xyflow/react';
import { GraphCanvas } from './graph_canvas';
import type { GraphCanvasProps } from './graph_canvas';
import type { CanvasEdge, CanvasFocusTarget, CanvasNode } from './types';

// As in the initial view tests: a jsdom canvas has no size to compute a viewport from, so the tests spy
// on the `fitView` the instance exposes and assert on its options.
const mockFitView = jest.fn().mockResolvedValue(true);

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useReactFlow: () => ({ ...actual.useReactFlow(), fitView: mockFitView }),
  };
});

// React Flow asks a focused node whether it matches `:focus-visible`, which jsdom does not know.
const nativeMatches = globalThis.Element.prototype.matches;
beforeAll(() => {
  Object.defineProperty(globalThis.Element.prototype, 'matches', {
    configurable: true,
    writable: true,
    value(this: Element, selector: string) {
      return selector === ':focus-visible' ? false : nativeMatches.call(this, selector);
    },
  });
});
afterAll(() => {
  Object.defineProperty(globalThis.Element.prototype, 'matches', {
    configurable: true,
    writable: true,
    value: nativeMatches,
  });
});

const Card = ({ id }: NodeProps) => (
  <button type="button" data-test-subj="card">
    {id}
  </button>
);

const nodes: CanvasNode[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, type: 'card', data: {} }));
const edges: CanvasEdge[] = [
  { id: 'a-b', source: 'a', target: 'b' },
  { id: 'b-c', source: 'b', target: 'c' },
  { id: 'c-d', source: 'c', target: 'd' },
];

const THREE_TARGETS: CanvasFocusTarget[] = [
  { id: 'first', label: 'First place', nodeIds: ['a', 'b'] },
  { id: 'second', label: 'Second place', nodeIds: ['c'] },
  { id: 'third', label: 'Third place', nodeIds: ['d'] },
];

const element = (props: Partial<GraphCanvasProps>) => (
  <EuiProvider>
    <GraphCanvas
      nodes={nodes}
      edges={edges}
      nodeTypes={{ card: Card }}
      getNodeSize={() => ({ width: 120, height: 48 })}
      {...props}
    />
  </EuiProvider>
);

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const renderCanvas = async (props: Partial<GraphCanvasProps> = {}) => {
  const utils = render(element(props));
  await waitFor(() => expect(screen.getAllByTestId('card')).toHaveLength(4));
  await settle();
  // The initial fit is not under test here.
  mockFitView.mockClear();
  return {
    ...utils,
    rerenderWith: (next: Partial<GraphCanvasProps>) => utils.rerender(element(next)),
  };
};

/**
 * Whether the canvas handler prevented the default of a key press. React Flow listens for Space on the
 * document (its pan key) and prevents it there too, so the test reads the event on its way up, before
 * it gets there.
 */
const wasDefaultPreventedByTheCanvas = (target: Element, init: KeyboardEventInit): boolean => {
  let prevented = false;
  const spy = (event: Event) => {
    prevented = event.defaultPrevented;
  };
  document.body.addEventListener('keydown', spy);
  fireEvent.keyDown(target, init);
  document.body.removeEventListener('keydown', spy);
  return prevented;
};

const getRoot = () => screen.getByTestId('alertzeroGraphCanvas');
const queryButton = () => screen.queryByTestId('alertzeroGraphControlsFocusNext');
const getButton = () => screen.getByTestId('alertzeroGraphControlsFocusNext');
const space = { key: ' ', code: 'Space' };
const fittedNodes = () => mockFitView.mock.calls.map(([options]) => options.nodes);

describe('<GraphCanvas /> focus targets', () => {
  beforeEach(() => mockFitView.mockClear());

  describe('the button', () => {
    it.each([
      ['no focus targets', undefined],
      ['no target', []],
      ['one target', THREE_TARGETS.slice(0, 1)],
    ])('is not drawn with %s', async (_name, focusTargets) => {
      await renderCanvas({ focusTargets });

      expect(queryButton()).toBeNull();
    });

    it('is not drawn when only one target has a node in the graph', async () => {
      await renderCanvas({
        focusTargets: [THREE_TARGETS[0], { id: 'ghosts', label: 'Ghosts', nodeIds: ['x', 'y'] }],
      });

      expect(queryButton()).toBeNull();
    });

    it('is drawn with two targets, named "Focus on next"', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS.slice(0, 2) });

      expect(getButton()).toHaveAttribute('aria-label', 'Focus on next');
    });

    it('is not drawn on a static canvas', async () => {
      render(element({ focusTargets: THREE_TARGETS, interactive: false }));
      await waitFor(() => expect(screen.getAllByTestId('card')).toHaveLength(4));

      expect(queryButton()).toBeNull();
    });

    it('does not fit anything until it is used: the first target is where the initial view is', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });
      await settle();

      expect(mockFitView).not.toHaveBeenCalled();
    });

    it('fits the next target with the options of the fit view control, and wraps around', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      fireEvent.click(getButton());
      expect(mockFitView).toHaveBeenLastCalledWith({ duration: 200, nodes: [{ id: 'c' }] });
      fireEvent.click(getButton());
      expect(mockFitView).toHaveBeenLastCalledWith({ duration: 200, nodes: [{ id: 'd' }] });
      fireEvent.click(getButton());
      expect(mockFitView).toHaveBeenLastCalledWith({
        duration: 200,
        nodes: [{ id: 'a' }, { id: 'b' }],
      });
      fireEvent.click(getButton());
      expect(fittedNodes()).toEqual([
        [{ id: 'c' }],
        [{ id: 'd' }],
        [{ id: 'a' }, { id: 'b' }],
        [{ id: 'c' }],
      ]);
    });

    it('wraps between two targets, fitting each time', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS.slice(0, 2) });

      fireEvent.click(getButton());
      fireEvent.click(getButton());
      fireEvent.click(getButton());

      expect(fittedNodes()).toEqual([[{ id: 'c' }], [{ id: 'a' }, { id: 'b' }], [{ id: 'c' }]]);
    });

    it('ignores the nodes of a target that are not in the graph, and skips a target with none', async () => {
      await renderCanvas({
        focusTargets: [
          THREE_TARGETS[0],
          { id: 'ghosts', label: 'Ghosts', nodeIds: ['x'] },
          { id: 'mixed', label: 'Mixed', nodeIds: ['x', 'c', 'y'] },
        ],
      });

      fireEvent.click(getButton());
      expect(fittedNodes()).toEqual([[{ id: 'c' }]]);
      fireEvent.click(getButton());
      expect(fittedNodes()).toEqual([[{ id: 'c' }], [{ id: 'a' }, { id: 'b' }]]);
    });

    it('starts over when the ids of the targets change, and not when only their nodes do', async () => {
      const { rerenderWith } = await renderCanvas({ focusTargets: THREE_TARGETS });
      fireEvent.click(getButton());
      fireEvent.click(getButton());
      mockFitView.mockClear();

      rerenderWith({
        focusTargets: [
          { id: 'one', label: 'One', nodeIds: ['a'] },
          { id: 'two', label: 'Two', nodeIds: ['b'] },
          { id: 'three', label: 'Three', nodeIds: ['c'] },
        ],
      });
      await settle();
      // The rerender is not a jump.
      expect(mockFitView).not.toHaveBeenCalled();
      fireEvent.click(getButton());

      expect(fittedNodes()).toEqual([[{ id: 'b' }]]);
    });

    it('continues where it was when the targets are the same, even as new objects with other nodes', async () => {
      const { rerenderWith } = await renderCanvas({ focusTargets: THREE_TARGETS });
      fireEvent.click(getButton());
      mockFitView.mockClear();

      rerenderWith({
        focusTargets: THREE_TARGETS.map((target) => ({ ...target, nodeIds: [...target.nodeIds] })),
      });
      await settle();
      fireEvent.click(getButton());

      expect(fittedNodes()).toEqual([[{ id: 'd' }]]);
    });

    it('starts over when the initial fit runs again, as the view went back to the first target', async () => {
      const { rerenderWith } = await renderCanvas({ focusTargets: THREE_TARGETS });
      fireEvent.click(getButton());
      expect(screen.getByTestId('alertzeroGraphFocusAnnouncement')).toHaveTextContent(
        'Focused: Second place, 2 of 3'
      );
      mockFitView.mockClear();

      // The same targets, as a poll adds a node to the graph: the canvas fits its initial view again.
      rerenderWith({
        focusTargets: THREE_TARGETS,
        nodes: [...nodes, { id: 'e', type: 'card', data: {} }],
      });
      await waitFor(() => expect(screen.getAllByTestId('card')).toHaveLength(5));
      await settle();
      mockFitView.mockClear();

      expect(screen.getByTestId('alertzeroGraphFocusAnnouncement')).toHaveTextContent('');
      fireEvent.mouseOver(getButton());
      expect(await screen.findByText('Second place, 2 of 3 (Space)')).toBeInTheDocument();
      fireEvent.click(getButton());
      expect(fittedNodes()).toEqual([[{ id: 'c' }]]);
    });

    it('starts over when the initial fit is narrowed to other nodes', async () => {
      const { rerenderWith } = await renderCanvas({
        focusTargets: THREE_TARGETS,
        initialFitNodeIds: ['a', 'b'],
      });
      fireEvent.click(getButton());
      mockFitView.mockClear();

      rerenderWith({ focusTargets: THREE_TARGETS, initialFitNodeIds: ['a', 'b', 'c'] });
      await settle();
      mockFitView.mockClear();
      fireEvent.click(getButton());

      expect(fittedNodes()).toEqual([[{ id: 'c' }]]);
    });

    it('does not bring back an old jump when the targets go away and come back without a click', async () => {
      const { rerenderWith } = await renderCanvas({ focusTargets: THREE_TARGETS });
      fireEvent.click(getButton());
      mockFitView.mockClear();

      rerenderWith({ focusTargets: THREE_TARGETS.slice(1) });
      await settle();
      rerenderWith({ focusTargets: THREE_TARGETS });
      await settle();

      expect(mockFitView).not.toHaveBeenCalled();
      expect(screen.getByTestId('alertzeroGraphFocusAnnouncement')).toHaveTextContent('');
      fireEvent.click(getButton());
      expect(fittedNodes()).toEqual([[{ id: 'c' }]]);
    });

    it('names the next target, its position and the shortcut in its tooltip', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      fireEvent.mouseOver(getButton());

      expect(await screen.findByText('Second place, 2 of 3 (Space)')).toBeInTheDocument();
    });

    it('names the next target after a jump', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      fireEvent.click(getButton());
      fireEvent.click(getButton());
      fireEvent.mouseOver(getButton());

      expect(await screen.findByText('First place, 1 of 3 (Space)')).toBeInTheDocument();
    });
  });

  describe('the announcement', () => {
    const getLiveRegion = () => screen.getByTestId('alertzeroGraphFocusAnnouncement');

    it('is a polite live region, empty until the first jump', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      expect(getLiveRegion()).toHaveAttribute('aria-live', 'polite');
      expect(getLiveRegion()).toHaveTextContent('');
    });

    it('says which target the view jumped to and its position, after each jump', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      fireEvent.click(getButton());
      expect(getLiveRegion()).toHaveTextContent('Focused: Second place, 2 of 3');
      fireEvent.click(getButton());
      expect(getLiveRegion()).toHaveTextContent('Focused: Third place, 3 of 3');
      fireEvent.click(getButton());
      expect(getLiveRegion()).toHaveTextContent('Focused: First place, 1 of 3');
    });

    it('is cleared when the targets change', async () => {
      const { rerenderWith } = await renderCanvas({ focusTargets: THREE_TARGETS });
      fireEvent.click(getButton());

      rerenderWith({ focusTargets: THREE_TARGETS.slice(1) });

      expect(getLiveRegion()).toHaveTextContent('');
    });

    it('is not drawn without a cycle', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS.slice(0, 1) });

      expect(screen.queryByTestId('alertzeroGraphFocusAnnouncement')).toBeNull();
    });
  });

  describe('the Space key', () => {
    it('makes the canvas itself a keyboard stop that announces the shortcut', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      expect(getRoot()).toHaveAttribute('tabindex', '0');
      expect(getRoot()).toHaveAttribute('aria-keyshortcuts', 'Space');
    });

    it('cycles, and wraps, when the canvas has the focus', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      fireEvent.keyDown(getRoot(), space);
      fireEvent.keyDown(getRoot(), space);
      fireEvent.keyDown(getRoot(), space);

      expect(fittedNodes()).toEqual([[{ id: 'c' }], [{ id: 'd' }], [{ id: 'a' }, { id: 'b' }]]);
    });

    it('takes the key by its code or by its value', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      fireEvent.keyDown(getRoot(), { code: 'Space' });
      fireEvent.keyDown(getRoot(), { key: ' ' });

      expect(mockFitView).toHaveBeenCalledTimes(2);
    });

    it('keeps the page from scrolling', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      expect(wasDefaultPreventedByTheCanvas(getRoot(), space)).toBe(true);
    });

    it('shares its position with the button', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      fireEvent.keyDown(getRoot(), space);
      fireEvent.click(getButton());
      fireEvent.keyDown(getRoot(), space);

      expect(fittedNodes()).toEqual([[{ id: 'c' }], [{ id: 'd' }], [{ id: 'a' }, { id: 'b' }]]);
    });

    it.each([
      ['Ctrl', { ctrlKey: true }],
      ['Alt', { altKey: true }],
      ['Meta', { metaKey: true }],
      ['Shift', { shiftKey: true }],
      ['a key repeat', { repeat: true }],
    ])('ignores Space with %s, and leaves its default alone', async (_name, modifier) => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      expect(wasDefaultPreventedByTheCanvas(getRoot(), { ...space, ...modifier })).toBe(false);
      expect(mockFitView).not.toHaveBeenCalled();
    });

    it.each(['Enter', 'ArrowRight', 'Tab', 'a'])('ignores the key %s', async (key) => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      expect(wasDefaultPreventedByTheCanvas(getRoot(), { key, code: key })).toBe(false);
      expect(mockFitView).not.toHaveBeenCalled();
    });

    it('does nothing from a node: a key pressed in it does not reach the canvas handler', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });

      const [card] = screen.getAllByTestId('card');
      expect(wasDefaultPreventedByTheCanvas(card, space)).toBe(false);
      expect(mockFitView).not.toHaveBeenCalled();
    });

    it('does not cycle twice from the button: its own click does, once, and the canvas handler leaves it alone', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });
      const user = userEvent.setup();

      getButton().focus();
      await user.keyboard(' ');

      expect(fittedNodes()).toEqual([[{ id: 'c' }]]);
    });

    it('does not cycle from a focused node either', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });
      const user = userEvent.setup();

      screen.getAllByTestId('card')[0].focus();
      await user.keyboard(' ');

      expect(mockFitView).not.toHaveBeenCalled();
    });

    it('cycles with the real keyboard when the canvas is focused', async () => {
      await renderCanvas({ focusTargets: THREE_TARGETS });
      const user = userEvent.setup();

      getRoot().focus();
      await user.keyboard(' ');

      expect(fittedNodes()).toEqual([[{ id: 'c' }]]);
    });

    it.each([
      ['no target', undefined],
      ['one target', THREE_TARGETS.slice(0, 1)],
    ])(
      'does nothing with %s, leaves the default to scroll the page and is no keyboard stop',
      async (_name, focusTargets) => {
        await renderCanvas({ focusTargets });

        expect(getRoot()).not.toHaveAttribute('tabindex');
        expect(getRoot()).not.toHaveAttribute('aria-keyshortcuts');
        expect(wasDefaultPreventedByTheCanvas(getRoot(), space)).toBe(false);
        expect(mockFitView).not.toHaveBeenCalled();
      }
    );

    it('does nothing on a static canvas', async () => {
      render(element({ focusTargets: THREE_TARGETS, interactive: false }));
      await waitFor(() => expect(screen.getAllByTestId('card')).toHaveLength(4));
      mockFitView.mockClear();

      expect(getRoot()).not.toHaveAttribute('tabindex');
      expect(wasDefaultPreventedByTheCanvas(getRoot(), space)).toBe(false);
      expect(mockFitView).not.toHaveBeenCalled();
    });
  });

  describe('a click on the canvas background', () => {
    const getPane = (container: HTMLElement) =>
      container.querySelector('.react-flow__pane') as Element;

    it('moves the focus to the canvas, and still calls onPaneClick', async () => {
      const onPaneClick = jest.fn();
      const { container } = await renderCanvas({ focusTargets: THREE_TARGETS, onPaneClick });
      screen.getAllByTestId('card')[0].focus();

      fireEvent.click(getPane(container));

      expect(getRoot()).toHaveFocus();
      expect(onPaneClick).toHaveBeenCalledTimes(1);
    });

    it('does not take the focus without a cycle', async () => {
      const onPaneClick = jest.fn();
      const { container } = await renderCanvas({ onPaneClick });
      screen.getAllByTestId('card')[0].focus();

      fireEvent.click(getPane(container));

      expect(getRoot()).not.toHaveFocus();
      expect(onPaneClick).toHaveBeenCalledTimes(1);
    });
  });
});
