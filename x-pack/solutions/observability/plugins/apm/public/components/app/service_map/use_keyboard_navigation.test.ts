/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createElement } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { renderHook, act, render, screen } from '@testing-library/react';
import { MarkerType } from '@xyflow/react';
import { useKeyboardNavigation } from './use_keyboard_navigation';
import type { ServiceMapNode, ServiceMapEdge } from '../../../../common/service_map';
import { DIRECTION_THRESHOLD } from './constants';
import { DEFAULT_EDGE_COLOR } from '../../../../common/service_map/constants';
import { SPAN_DESTINATION_SERVICE_RESOURCE, SPAN_TYPE, SPAN_SUBTYPE } from '@kbn/apm-types';

function createNode(id: string, x: number, y: number, label?: string): ServiceMapNode {
  return {
    id,
    position: { x, y },
    data: {
      id,
      label: label || id,
    },
    type: 'service',
  } as ServiceMapNode;
}

function createEdge(source: string, target: string): ServiceMapEdge {
  return {
    id: `${source}->${target}`,
    source,
    target,
    type: 'default',
    style: { stroke: DEFAULT_EDGE_COLOR, strokeWidth: 1 },
    markerEnd: {
      type: MarkerType.ArrowClosed,
      width: 12,
      height: 12,
      color: DEFAULT_EDGE_COLOR,
    },
    data: {
      isBidirectional: false,
      sourceData: {
        label: source,
        id: source,
        [SPAN_DESTINATION_SERVICE_RESOURCE]: source,
        [SPAN_TYPE]: 'external',
        [SPAN_SUBTYPE]: 'http',
      },
      targetData: {
        label: target,
        id: target,
        [SPAN_DESTINATION_SERVICE_RESOURCE]: target,
        [SPAN_TYPE]: 'external',
        [SPAN_SUBTYPE]: 'http',
      },
    },
  };
}

// The element of the map: keys only act on it while the focus is inside.
const container = document.createElement('div');
container.tabIndex = 0;

// A key is pressed on the element that has the focus, and bubbles up to the document.
const dispatchKey = (event: KeyboardEvent) =>
  (document.activeElement ?? document).dispatchEvent(event);

const defaultProps = {
  containerRef: { current: container },
  nodes: [] as ServiceMapNode[],
  edges: [] as ServiceMapEdge[],
  selectedNodeId: null,
  selectedNodeForPopover: null,
  selectedEdgeForFlyout: null,
  onNodeSelect: jest.fn(),
  onEdgeSelect: jest.fn(),
  onPopoverClose: jest.fn(),
};

describe('useKeyboardNavigation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    document.body.appendChild(container);
    container.focus();
  });

  afterEach(() => {
    container.replaceChildren();
    container.remove();
  });

  describe('findNodeInDirection', () => {
    describe('with no nodes', () => {
      it('returns null when nodes array is empty', () => {
        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes: [],
          })
        );

        expect(result.current.findNodeInDirection('nonexistent', 'ArrowRight')).toBeNull();
      });
    });

    describe('with single node', () => {
      it('returns null when only one node exists', () => {
        const nodes = [createNode('a', 100, 100)];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        expect(result.current.findNodeInDirection('a', 'ArrowRight')).toBeNull();
        expect(result.current.findNodeInDirection('a', 'ArrowLeft')).toBeNull();
        expect(result.current.findNodeInDirection('a', 'ArrowUp')).toBeNull();
        expect(result.current.findNodeInDirection('a', 'ArrowDown')).toBeNull();
      });

      it('returns null when current node does not exist', () => {
        const nodes = [createNode('a', 100, 100)];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        expect(result.current.findNodeInDirection('nonexistent', 'ArrowRight')).toBeNull();
      });
    });

    describe('horizontal navigation (ArrowRight/ArrowLeft)', () => {
      it('finds node to the right', () => {
        const nodes = [
          createNode('a', 0, 100),
          createNode('b', 200, 100), // To the right of 'a'
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        const nextNode = result.current.findNodeInDirection('a', 'ArrowRight');
        expect(nextNode?.id).toBe('b');
      });

      it('finds node to the left', () => {
        const nodes = [
          createNode('a', 200, 100),
          createNode('b', 0, 100), // To the left of 'a'
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        const nextNode = result.current.findNodeInDirection('a', 'ArrowLeft');
        expect(nextNode?.id).toBe('b');
      });

      it('does not find node when horizontal distance is below threshold', () => {
        const nodes = [
          createNode('a', 100, 100),
          createNode('b', 100 + DIRECTION_THRESHOLD - 1, 100), // Just below threshold
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        expect(result.current.findNodeInDirection('a', 'ArrowRight')).toBeNull();
      });

      it('finds node when horizontal distance is at threshold', () => {
        const nodes = [
          createNode('a', 100, 100),
          createNode('b', 100 + DIRECTION_THRESHOLD + 1, 100), // Just above threshold
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        const nextNode = result.current.findNodeInDirection('a', 'ArrowRight');
        expect(nextNode?.id).toBe('b');
      });

      it('prefers horizontal movement over diagonal when dx > dy', () => {
        const nodes = [
          createNode('a', 0, 100),
          createNode('b', 200, 120), // Slightly down and to the right
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        // Should find 'b' when going right because dx (200) > dy (20)
        const nextNode = result.current.findNodeInDirection('a', 'ArrowRight');
        expect(nextNode?.id).toBe('b');
      });

      it('does not find node horizontally when dy >= dx', () => {
        const nodes = [
          createNode('a', 0, 0),
          createNode('b', 100, 150), // More vertical than horizontal
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        expect(result.current.findNodeInDirection('a', 'ArrowRight')).toBeNull();
      });
    });

    describe('vertical navigation (ArrowUp/ArrowDown)', () => {
      it('finds node below', () => {
        const nodes = [
          createNode('a', 100, 0),
          createNode('b', 100, 200), // Below 'a'
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        const nextNode = result.current.findNodeInDirection('a', 'ArrowDown');
        expect(nextNode?.id).toBe('b');
      });

      it('finds node above', () => {
        const nodes = [
          createNode('a', 100, 200),
          createNode('b', 100, 0), // Above 'a'
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        const nextNode = result.current.findNodeInDirection('a', 'ArrowUp');
        expect(nextNode?.id).toBe('b');
      });

      it('does not find node when vertical distance is below threshold', () => {
        const nodes = [
          createNode('a', 100, 100),
          createNode('b', 100, 100 + DIRECTION_THRESHOLD - 1), // Just below threshold
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        expect(result.current.findNodeInDirection('a', 'ArrowDown')).toBeNull();
      });

      it('prefers vertical movement over diagonal when dy > dx', () => {
        const nodes = [
          createNode('a', 100, 0),
          createNode('b', 120, 200), // Slightly right and below
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        // Should find 'b' when going down because dy (200) > dx (20)
        const nextNode = result.current.findNodeInDirection('a', 'ArrowDown');
        expect(nextNode?.id).toBe('b');
      });
    });

    describe('distance-based selection', () => {
      it('selects the closest node in the direction', () => {
        const nodes = [
          createNode('a', 0, 100),
          createNode('b', 150, 100), // Closer
          createNode('c', 300, 100), // Further
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        const nextNode = result.current.findNodeInDirection('a', 'ArrowRight');
        expect(nextNode?.id).toBe('b');
      });

      it('navigates through multiple nodes correctly', () => {
        const nodes = [
          createNode('a', 0, 100),
          createNode('b', 200, 100),
          createNode('c', 400, 100),
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        // From 'a', go right to 'b'
        let nextNode = result.current.findNodeInDirection('a', 'ArrowRight');
        expect(nextNode?.id).toBe('b');

        // From 'b', go right to 'c'
        nextNode = result.current.findNodeInDirection('b', 'ArrowRight');
        expect(nextNode?.id).toBe('c');

        // From 'c', go left to 'b'
        nextNode = result.current.findNodeInDirection('c', 'ArrowLeft');
        expect(nextNode?.id).toBe('b');
      });
    });

    describe('complex graph navigation', () => {
      it('navigates in a grid-like layout', () => {
        //  A --- B
        //  |     |
        //  C --- D
        const nodes = [
          createNode('a', 0, 0),
          createNode('b', 200, 0),
          createNode('c', 0, 200),
          createNode('d', 200, 200),
        ];

        const { result } = renderHook(() =>
          useKeyboardNavigation({
            ...defaultProps,
            nodes,
          })
        );

        // From A
        expect(result.current.findNodeInDirection('a', 'ArrowRight')?.id).toBe('b');
        expect(result.current.findNodeInDirection('a', 'ArrowDown')?.id).toBe('c');
        expect(result.current.findNodeInDirection('a', 'ArrowLeft')).toBeNull();
        expect(result.current.findNodeInDirection('a', 'ArrowUp')).toBeNull();

        // From D
        expect(result.current.findNodeInDirection('d', 'ArrowLeft')?.id).toBe('c');
        expect(result.current.findNodeInDirection('d', 'ArrowUp')?.id).toBe('b');
        expect(result.current.findNodeInDirection('d', 'ArrowRight')).toBeNull();
        expect(result.current.findNodeInDirection('d', 'ArrowDown')).toBeNull();
      });
    });
  });

  describe('screen reader announcements', () => {
    it('initializes with empty announcement', () => {
      const { result } = renderHook(() => useKeyboardNavigation(defaultProps));

      expect(result.current.screenReaderAnnouncement).toBe('');
    });

    it('announces when a node is selected via Enter', () => {
      const nodes = [createNode('test-node', 100, 100, 'Test Service')];
      const nodeElement = document.createElement('div');
      nodeElement.setAttribute('data-id', 'test-node');
      nodeElement.tabIndex = 0;
      container.appendChild(nodeElement);

      const { result } = renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
          onNodeSelect: jest.fn(),
        })
      );

      nodeElement.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
        dispatchKey(event);
      });

      expect(result.current.screenReaderAnnouncement).toBe(
        'Selected Test Service. Press Escape to close.'
      );

      container.removeChild(nodeElement);
    });

    it('announces when a node is selected via Space', () => {
      const nodes = [createNode('test-node', 100, 100, 'Test Service')];
      const nodeElement = document.createElement('div');
      nodeElement.setAttribute('data-id', 'test-node');
      nodeElement.tabIndex = 0;
      container.appendChild(nodeElement);

      const { result } = renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
          onNodeSelect: jest.fn(),
        })
      );

      nodeElement.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true });
        dispatchKey(event);
      });

      expect(result.current.screenReaderAnnouncement).toBe(
        'Selected Test Service. Press Escape to close.'
      );

      container.removeChild(nodeElement);
    });

    it('announces when navigating to a node via Arrow keys', () => {
      const nodes = [
        createNode('node-a', 0, 100, 'Service A'),
        createNode('node-b', 200, 100, 'Service B'),
      ];

      const nodeElementA = document.createElement('div');
      nodeElementA.setAttribute('data-id', 'node-a');
      nodeElementA.tabIndex = 0;
      container.appendChild(nodeElementA);

      const nodeElementB = document.createElement('div');
      nodeElementB.setAttribute('data-id', 'node-b');
      nodeElementB.tabIndex = 0;
      container.appendChild(nodeElementB);

      const { result } = renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
        })
      );

      nodeElementA.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
        dispatchKey(event);
      });

      expect(result.current.screenReaderAnnouncement).toBe('Focused on Service B');

      container.removeChild(nodeElementA);
      container.removeChild(nodeElementB);
    });
  });

  describe('keyboard event handling', () => {
    it('calls onPopoverClose when Escape is pressed with open node popover', () => {
      const onPopoverClose = jest.fn();
      const selectedNode = createNode('a', 100, 100);

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          selectedNodeForPopover: selectedNode,
          onPopoverClose,
        })
      );

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
        dispatchKey(event);
      });

      expect(onPopoverClose).toHaveBeenCalledTimes(1);
    });

    it('leaves closing the edge flyout to the flyout itself on Escape', () => {
      const onPopoverClose = jest.fn();
      const selectedEdge = createEdge('a', 'b');

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          selectedEdgeForFlyout: selectedEdge,
          onPopoverClose,
        })
      );

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
        dispatchKey(event);
      });

      expect(onPopoverClose).not.toHaveBeenCalled();
    });

    it('does not call onPopoverClose when Escape is pressed without open popover', () => {
      const onPopoverClose = jest.fn();

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          onPopoverClose,
        })
      );

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
        dispatchKey(event);
      });

      expect(onPopoverClose).not.toHaveBeenCalled();
    });
  });

  describe('open groups', () => {
    const closedGroup = {
      ...createNode('shop', 0, 0, 'shop'),
      type: 'serviceGroup',
      data: { id: 'shop', label: 'shop', isService: false, isServiceGroup: true },
    } as ServiceMapNode;
    const box = {
      ...createNode('shop', 0, 0, 'shop'),
      type: 'serviceGroupBox',
      data: { id: 'shop', label: 'shop', isService: false, isServiceGroupBox: true },
    } as ServiceMapNode;
    const member = { ...createNode('cart', 24, 72, 'cart'), parentId: 'shop' } as ServiceMapNode;

    let focusedElement: HTMLDivElement;

    const focusNode = (id: string) => {
      focusedElement = document.createElement('div');
      focusedElement.setAttribute('data-id', id);
      focusedElement.tabIndex = 0;
      container.appendChild(focusedElement);
      focusedElement.focus();
    };

    const press = (key: string) =>
      act(() => {
        const event = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
        });
        dispatchKey(event);
      });

    afterEach(() => {
      focusedElement?.remove();
    });

    it('closes the group on Escape when its box has the focus', () => {
      const onNodeSelect = jest.fn();
      renderHook(() =>
        useKeyboardNavigation({ ...defaultProps, nodes: [box, member], onNodeSelect })
      );
      focusNode('shop');

      press('Escape');

      expect(onNodeSelect).toHaveBeenCalledWith(box);
    });

    it('closes the group on Escape when one of its members has the focus', () => {
      const onNodeSelect = jest.fn();
      renderHook(() =>
        useKeyboardNavigation({ ...defaultProps, nodes: [box, member], onNodeSelect })
      );
      focusNode('cart');

      press('Escape');

      expect(onNodeSelect).toHaveBeenCalledWith(box);
    });

    it('leaves Escape to what is open for a selected member', () => {
      const onNodeSelect = jest.fn();
      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes: [box, member],
          selectedNodeId: 'cart',
          onNodeSelect,
        })
      );
      focusNode('cart');

      press('Escape');

      expect(onNodeSelect).not.toHaveBeenCalled();
    });

    it('does nothing on Escape for a closed group or a node outside any group', () => {
      const onNodeSelect = jest.fn();
      const outside = createNode('outside', 500, 0);
      renderHook(() =>
        useKeyboardNavigation({ ...defaultProps, nodes: [closedGroup, outside], onNodeSelect })
      );

      focusNode('shop');
      press('Escape');
      focusedElement.remove();
      focusNode('outside');
      press('Escape');

      expect(onNodeSelect).not.toHaveBeenCalled();
    });

    it('claims the Escape, so the map does not leave fullscreen with it', () => {
      renderHook(() => useKeyboardNavigation({ ...defaultProps, nodes: [box, member] }));
      focusNode('shop');
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });

      act(() => {
        dispatchKey(event);
      });

      expect(event.defaultPrevented).toBe(true);
    });

    // The graph announces a group that opened or closed, once it has, whatever way it was done.
    it('does not announce a selection when Enter is pressed on a group', () => {
      const onNodeSelect = jest.fn();
      const { result } = renderHook(() =>
        useKeyboardNavigation({ ...defaultProps, nodes: [closedGroup], onNodeSelect })
      );
      focusNode('shop');

      press('Enter');

      expect(onNodeSelect).toHaveBeenCalledWith(closedGroup);
      expect(result.current.screenReaderAnnouncement).toBe('');
    });

    it('does not announce a selection when Enter is pressed on the box of a group', () => {
      const onNodeSelect = jest.fn();
      const { result } = renderHook(() =>
        useKeyboardNavigation({ ...defaultProps, nodes: [box], onNodeSelect })
      );
      focusNode('shop');

      press('Enter');

      expect(onNodeSelect).toHaveBeenCalledWith(box);
      expect(result.current.screenReaderAnnouncement).toBe('');
    });

    it('announces what the graph says through announce', () => {
      const { result } = renderHook(() => useKeyboardNavigation({ ...defaultProps }));

      act(() => result.current.announce('Opened group shop.'));

      expect(result.current.screenReaderAnnouncement).toBe('Opened group shop.');
    });
  });

  describe('arrow keys with an open group', () => {
    // The members are placed relative to the box: `cart` is at (524, 72) and `pay` at (760, 72)
    // on the map. `left` and `right` are outside the group.
    const box = {
      ...createNode('shop', 500, 0, 'shop'),
      type: 'serviceGroupBox',
      width: 400,
      height: 300,
      data: { id: 'shop', label: 'shop', isService: false, isServiceGroupBox: true },
    } as ServiceMapNode;
    const cart = { ...createNode('cart', 24, 72, 'cart'), parentId: 'shop' } as ServiceMapNode;
    const pay = { ...createNode('pay', 260, 72, 'pay'), parentId: 'shop' } as ServiceMapNode;
    const left = createNode('left', 100, 72);
    const right = createNode('right', 1200, 72);
    const nodes = [box, cart, pay, left, right];

    const findNext = (
      currentNodeId: string,
      direction: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
      mapNodes: ServiceMapNode[] = nodes
    ) => {
      const { result } = renderHook(() =>
        useKeyboardNavigation({ ...defaultProps, nodes: mapNodes })
      );
      return result.current.findNodeInDirection(currentNodeId, direction)?.id;
    };

    it('moves between the members of the group', () => {
      expect(findNext('cart', 'ArrowRight')).toBe('pay');
      expect(findNext('pay', 'ArrowLeft')).toBe('cart');
    });

    it('moves from a member to a node outside the group, on either side', () => {
      expect(findNext('cart', 'ArrowLeft')).toBe('left');
      expect(findNext('pay', 'ArrowRight')).toBe('right');
    });

    it('moves from a node outside the group to the member next to it', () => {
      expect(findNext('left', 'ArrowRight')).toBe('cart');
      expect(findNext('right', 'ArrowLeft')).toBe('pay');
    });

    it('does not stop on the box', () => {
      expect(findNext('left', 'ArrowRight')).not.toBe('shop');
      expect(findNext('cart', 'ArrowUp')).toBeUndefined();
    });

    it('goes into the group from its box', () => {
      expect(findNext('shop', 'ArrowRight')).toBe('pay');
      expect(findNext('shop', 'ArrowLeft')).toBe('cart');
    });

    it('skips a hidden member', () => {
      const hiddenCart = { ...cart, hidden: true };

      expect(findNext('left', 'ArrowRight', [box, hiddenCart, pay, left, right])).toBe('pay');
    });

    it('moves between members of two open groups', () => {
      const otherBox = {
        ...box,
        id: 'other',
        position: { x: 500, y: 600 },
        data: { ...box.data, id: 'other', label: 'other' },
      } as ServiceMapNode;
      const stock = {
        ...createNode('stock', 24, 72, 'stock'),
        parentId: 'other',
      } as ServiceMapNode;

      expect(findNext('cart', 'ArrowDown', [...nodes, otherBox, stock])).toBe('stock');
      expect(findNext('stock', 'ArrowUp', [...nodes, otherBox, stock])).toBe('cart');
    });

    describe('with the focus on a node', () => {
      const elements: HTMLDivElement[] = [];

      const addElement = (id: string) => {
        const element = document.createElement('div');
        element.setAttribute('data-id', id);
        element.tabIndex = 0;
        container.appendChild(element);
        elements.push(element);
        return element;
      };

      afterEach(() => {
        elements.splice(0).forEach((element) => element.remove());
      });

      const pressArrowRight = () =>
        act(() => {
          dispatchKey(
            new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
          );
        });

      it('focuses the next member and says which group it is in', () => {
        const { result } = renderHook(() => useKeyboardNavigation({ ...defaultProps, nodes }));
        addElement('cart').focus();
        const payElement = addElement('pay');

        pressArrowRight();

        expect(document.activeElement).toBe(payElement);
        expect(result.current.screenReaderAnnouncement).toBe('Focused on pay, in group shop');
      });

      it('moves to a node whose id would break a selector', () => {
        const quoted = createNode('say "hi"]', 400, 0);
        const { result } = renderHook(() =>
          useKeyboardNavigation({ ...defaultProps, nodes: [createNode('a', 0, 0), quoted] })
        );
        addElement('a').focus();
        const quotedElement = addElement('say "hi"]');

        pressArrowRight();

        expect(document.activeElement).toBe(quotedElement);
        expect(result.current.screenReaderAnnouncement).toBe('Focused on say "hi"]');
      });

      it('does not mention a group for a node outside it', () => {
        const { result } = renderHook(() => useKeyboardNavigation({ ...defaultProps, nodes }));
        addElement('pay').focus();
        const rightElement = addElement('right');

        pressArrowRight();

        expect(document.activeElement).toBe(rightElement);
        expect(result.current.screenReaderAnnouncement).toBe('Focused on right');
      });
    });
  });

  describe('Enter/Space on node elements', () => {
    let nodeElement: HTMLDivElement;

    beforeEach(() => {
      nodeElement = document.createElement('div');
      nodeElement.setAttribute('data-id', 'test-node');
      nodeElement.tabIndex = 0;
      container.appendChild(nodeElement);
    });

    afterEach(() => {
      container.removeChild(nodeElement);
    });

    it('calls onNodeSelect when Enter is pressed on a focused node', () => {
      const onNodeSelect = jest.fn();
      const nodes = [createNode('test-node', 100, 100, 'Test Node')];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
          onNodeSelect,
        })
      );

      nodeElement.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
        dispatchKey(event);
      });

      expect(onNodeSelect).toHaveBeenCalledWith(nodes[0]);
    });

    it('calls onNodeSelect when Space is pressed on a focused node', () => {
      const onNodeSelect = jest.fn();
      const nodes = [createNode('test-node', 100, 100, 'Test Node')];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
          onNodeSelect,
        })
      );

      nodeElement.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true });
        dispatchKey(event);
      });

      expect(onNodeSelect).toHaveBeenCalledWith(nodes[0]);
    });

    it('calls onPopoverClose when Enter is pressed on already selected node', () => {
      const onPopoverClose = jest.fn();
      const nodes = [createNode('test-node', 100, 100, 'Test Node')];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
          selectedNodeId: 'test-node',
          onPopoverClose,
        })
      );

      nodeElement.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
        dispatchKey(event);
      });

      expect(onPopoverClose).toHaveBeenCalled();
    });

    it('does not call onNodeSelect when node is not found in nodes array', () => {
      const onNodeSelect = jest.fn();
      const nodes = [createNode('other-node', 100, 100)];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
          onNodeSelect,
        })
      );

      nodeElement.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
        dispatchKey(event);
      });

      expect(onNodeSelect).not.toHaveBeenCalled();
    });
  });

  describe('Enter/Space on edge elements', () => {
    let edgeElement: HTMLDivElement;

    beforeEach(() => {
      edgeElement = document.createElement('div');
      edgeElement.classList.add('react-flow__edge');
      edgeElement.setAttribute('data-id', 'a->b');
      edgeElement.tabIndex = 0;
      container.appendChild(edgeElement);
    });

    afterEach(() => {
      container.removeChild(edgeElement);
    });

    const pressKeyOnEdge = (key: string) => {
      edgeElement.focus();
      act(() => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true });
        dispatchKey(event);
      });
    };

    it('calls onEdgeSelect when Enter is pressed on a focused edge', () => {
      const onEdgeSelect = jest.fn();
      const edges = [createEdge('a', 'b')];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          edges,
          onEdgeSelect,
        })
      );

      pressKeyOnEdge('Enter');

      expect(onEdgeSelect).toHaveBeenCalledWith(edges[0]);
    });

    it('calls onEdgeSelect when Space is pressed on a focused edge', () => {
      const onEdgeSelect = jest.fn();
      const edges = [createEdge('a', 'b')];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          edges,
          onEdgeSelect,
        })
      );

      pressKeyOnEdge(' ');

      expect(onEdgeSelect).toHaveBeenCalledWith(edges[0]);
    });

    it('calls onPopoverClose when Enter is pressed on already selected edge', () => {
      const onPopoverClose = jest.fn();
      const edges = [createEdge('a', 'b')];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          edges,
          selectedEdgeForFlyout: edges[0],
          onPopoverClose,
        })
      );

      pressKeyOnEdge('Enter');

      expect(onPopoverClose).toHaveBeenCalled();
    });

    it('does not call onEdgeSelect when edge data-id is missing', () => {
      const onEdgeSelect = jest.fn();
      const edges = [createEdge('a', 'b')];
      edgeElement.removeAttribute('data-id');

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          edges,
          onEdgeSelect,
        })
      );

      pressKeyOnEdge('Enter');

      expect(onEdgeSelect).not.toHaveBeenCalled();
    });

    it('does not call onEdgeSelect when edge is not found in edges array', () => {
      const onEdgeSelect = jest.fn();
      const edges = [createEdge('x', 'y')];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          edges,
          onEdgeSelect,
        })
      );

      pressKeyOnEdge('Enter');

      expect(onEdgeSelect).not.toHaveBeenCalled();
    });
  });

  describe('Arrow key navigation with DOM elements', () => {
    let nodeElementA: HTMLDivElement;
    let nodeElementB: HTMLDivElement;

    beforeEach(() => {
      nodeElementA = document.createElement('div');
      nodeElementA.setAttribute('data-id', 'a');
      nodeElementA.tabIndex = 0;
      container.appendChild(nodeElementA);

      nodeElementB = document.createElement('div');
      nodeElementB.setAttribute('data-id', 'b');
      nodeElementB.tabIndex = 0;
      container.appendChild(nodeElementB);
    });

    afterEach(() => {
      container.removeChild(nodeElementA);
      container.removeChild(nodeElementB);
    });

    it('focuses next node when ArrowRight is pressed on a node', () => {
      const nodes = [createNode('a', 0, 100), createNode('b', 200, 100)];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
        })
      );

      nodeElementA.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
        dispatchKey(event);
      });

      expect(document.activeElement).toBe(nodeElementB);
    });

    it('focuses next node when ArrowLeft is pressed', () => {
      const nodes = [createNode('a', 200, 100), createNode('b', 0, 100)];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
        })
      );

      nodeElementA.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true });
        dispatchKey(event);
      });

      expect(document.activeElement).toBe(nodeElementB);
    });

    it('does not change focus when no node is in the arrow direction', () => {
      const nodes = [createNode('a', 100, 100), createNode('b', 100, 100)];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
        })
      );

      nodeElementA.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
        dispatchKey(event);
      });

      expect(document.activeElement).toBe(nodeElementA);
    });

    it('does not navigate when modifier keys are pressed', () => {
      const nodes = [createNode('a', 0, 100), createNode('b', 200, 100)];

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
        })
      );

      nodeElementA.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', {
          key: 'ArrowRight',
          shiftKey: true,
          bubbles: true,
        });
        dispatchKey(event);
      });

      expect(document.activeElement).toBe(nodeElementA);
    });

    it('does nothing when node element has no data-id', () => {
      const nodes = [createNode('a', 0, 100), createNode('b', 200, 100)];
      nodeElementA.removeAttribute('data-id');

      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
        })
      );

      nodeElementA.focus();

      act(() => {
        const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
        dispatchKey(event);
      });

      expect(document.activeElement).toBe(nodeElementA);
    });
  });

  // Two panels of a dashboard show the same map: same node ids, and the same keys.
  describe('with several maps in the page', () => {
    const nodes = [createNode('a', 0, 100), createNode('b', 200, 100)];
    const group = {
      ...createNode('shop', 0, 0, 'shop'),
      type: 'serviceGroupBox',
      data: { id: 'shop', label: 'shop', isService: false, isServiceGroupBox: true },
    } as ServiceMapNode;

    let otherContainer: HTMLDivElement;
    let otherElements: Record<string, HTMLDivElement>;
    let elements: Record<string, HTMLDivElement>;

    const addNodeElements = (parent: HTMLElement, ids: string[]) =>
      Object.fromEntries(
        ids.map((id) => {
          const element = document.createElement('div');
          element.setAttribute('data-id', id);
          element.tabIndex = 0;
          parent.appendChild(element);
          return [id, element];
        })
      );

    const press = (key: string) =>
      act(() => {
        dispatchKey(new KeyboardEvent('keydown', { key, bubbles: true }));
      });

    beforeEach(() => {
      // The other map comes first in the page, so a search of the whole page finds its nodes first.
      otherContainer = document.createElement('div');
      otherContainer.tabIndex = 0;
      document.body.insertBefore(otherContainer, container);
      otherElements = addNodeElements(otherContainer, ['a', 'b', 'shop']);
      elements = addNodeElements(container, ['a', 'b', 'shop']);
    });

    afterEach(() => {
      otherContainer.remove();
    });

    it('selects the node in the map that has the focus only', () => {
      const onNodeSelect = jest.fn();
      const onNodeSelectOther = jest.fn();
      renderHook(() => useKeyboardNavigation({ ...defaultProps, nodes, onNodeSelect }));
      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          containerRef: { current: otherContainer },
          nodes,
          onNodeSelect: onNodeSelectOther,
        })
      );

      elements.a.focus();
      press('Enter');

      expect(onNodeSelect).toHaveBeenCalledTimes(1);
      expect(onNodeSelectOther).not.toHaveBeenCalled();
    });

    it('announces the selection in the map that has the focus only', () => {
      const { result } = renderHook(() => useKeyboardNavigation({ ...defaultProps, nodes }));
      const { result: otherResult } = renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          containerRef: { current: otherContainer },
          nodes,
        })
      );

      elements.a.focus();
      press('Enter');

      expect(result.current.screenReaderAnnouncement).toBe('Selected a. Press Escape to close.');
      expect(otherResult.current.screenReaderAnnouncement).toBe('');
    });

    it('moves the focus inside the map that has it, and announces it there only', () => {
      const { result } = renderHook(() => useKeyboardNavigation({ ...defaultProps, nodes }));
      const { result: otherResult } = renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          containerRef: { current: otherContainer },
          nodes,
        })
      );

      elements.a.focus();
      press('ArrowRight');

      expect(document.activeElement).toBe(elements.b);
      expect(result.current.screenReaderAnnouncement).toBe('Focused on b');
      expect(otherResult.current.screenReaderAnnouncement).toBe('');
    });

    it('closes the popover of the map that has the focus only on Escape', () => {
      const onPopoverClose = jest.fn();
      const onPopoverCloseOther = jest.fn();
      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
          selectedNodeForPopover: nodes[0],
          onPopoverClose,
        })
      );
      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          containerRef: { current: otherContainer },
          nodes,
          selectedNodeForPopover: nodes[0],
          onPopoverClose: onPopoverCloseOther,
        })
      );

      elements.a.focus();
      press('Escape');

      expect(onPopoverClose).toHaveBeenCalledTimes(1);
      expect(onPopoverCloseOther).not.toHaveBeenCalled();
    });

    it('closes the open group of the map that has the focus only on Escape', () => {
      const onNodeSelect = jest.fn();
      const onNodeSelectOther = jest.fn();
      renderHook(() => useKeyboardNavigation({ ...defaultProps, nodes: [group], onNodeSelect }));
      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          containerRef: { current: otherContainer },
          nodes: [group],
          onNodeSelect: onNodeSelectOther,
        })
      );

      otherElements.shop.focus();
      press('Escape');

      expect(onNodeSelectOther).toHaveBeenCalledWith(group);
      expect(onNodeSelect).not.toHaveBeenCalled();
    });

    it('acts in the map the key was pressed in, even if something moves the focus meanwhile', () => {
      const onNodeSelect = jest.fn();
      const onNodeSelectOther = jest.fn();
      // Registered first, so it runs before the handlers of the maps.
      const moveFocus = () => otherElements.a.focus();
      document.addEventListener('keydown', moveFocus);
      renderHook(() => useKeyboardNavigation({ ...defaultProps, nodes, onNodeSelect }));
      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          containerRef: { current: otherContainer },
          nodes,
          onNodeSelect: onNodeSelectOther,
        })
      );

      elements.a.focus();
      press('Enter');
      document.removeEventListener('keydown', moveFocus);

      expect(onNodeSelect).toHaveBeenCalledTimes(1);
      expect(onNodeSelectOther).not.toHaveBeenCalled();
    });

    it('does nothing when the focus is outside every map', () => {
      const onNodeSelect = jest.fn();
      const onPopoverClose = jest.fn();
      const outside = document.createElement('button');
      document.body.appendChild(outside);
      renderHook(() =>
        useKeyboardNavigation({
          ...defaultProps,
          nodes,
          selectedNodeForPopover: nodes[0],
          onNodeSelect,
          onPopoverClose,
        })
      );

      outside.focus();
      press('Escape');
      press('Enter');
      press('ArrowRight');

      expect(onNodeSelect).not.toHaveBeenCalled();
      expect(onPopoverClose).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(outside);
      outside.remove();
    });
  });

  // The badges of a node stop the key in React, so that Enter on them does not select the node.
  describe('with controls inside a node that handle their own keys', () => {
    it('leaves Enter on the control to the control', () => {
      const onNodeSelect = jest.fn();
      const MapWithBadge = () => {
        useKeyboardNavigation({ ...defaultProps, nodes: [createNode('a', 0, 0)], onNodeSelect });
        return createElement(
          'div',
          { 'data-id': 'a', tabIndex: 0 },
          createElement(
            'span',
            { onKeyDown: (event: ReactKeyboardEvent<HTMLSpanElement>) => event.stopPropagation() },
            createElement('button', null, 'badge')
          )
        );
      };
      const { unmount } = render(createElement(MapWithBadge), { container });
      const badge = screen.getByText('badge');
      badge.focus();
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });

      act(() => {
        dispatchKey(event);
      });

      expect(onNodeSelect).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
      unmount();
    });
  });

  describe('cleanup', () => {
    it('removes event listener on unmount', () => {
      const removeEventListenerSpy = jest.spyOn(document, 'removeEventListener');

      const { unmount } = renderHook(() => useKeyboardNavigation(defaultProps));

      unmount();

      expect(removeEventListenerSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
      removeEventListenerSpy.mockRestore();
    });
  });
});
