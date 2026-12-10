/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useCallback, useState } from 'react';
import type { RefObject } from 'react';
import { i18n } from '@kbn/i18n';
import {
  isServiceGroupBoxNode,
  isServiceGroupNode,
  type ServiceMapNode,
  type ServiceMapEdge,
} from '../../../../common/service_map';
import { NODE_HEIGHT, NODE_WIDTH } from '../../../../common/service_map/constants';
import { DIRECTION_THRESHOLD } from './constants';
import { findElementByDataId } from './find_element_by_data_id';
import { getAbsoluteNodePosition } from './get_absolute_node_position';

type ArrowDirection = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

interface UseKeyboardNavigationOptions {
  nodes: ServiceMapNode[];
  edges: ServiceMapEdge[];
  selectedNodeId: string | null;
  selectedNodeForPopover: ServiceMapNode | null;
  selectedEdgeForFlyout: ServiceMapEdge | null;
  onNodeSelect: (node: ServiceMapNode | null) => void;
  onEdgeSelect: (edge: ServiceMapEdge | null) => void;
  onPopoverClose: () => void;
  /** When false, disables keyboard selection to match mouse click + drag being disabled. */
  isInteractive?: boolean;
  /**
   * The element of this map. Keys only act on the map when the focus is inside it, so that several
   * maps in the same page (the panels of a dashboard) each react to their own keyboard only.
   */
  containerRef: RefObject<HTMLElement | null>;
}

interface UseKeyboardNavigationResult {
  screenReaderAnnouncement: string;
  /** Replaces the screen reader announcement, for things that happen outside the keyboard. */
  announce: (message: string) => void;
  findNodeInDirection: (currentNodeId: string, direction: ArrowDirection) => ServiceMapNode | null;
}

/** The box of the open group a node is the box of, or a member of. */
const getOpenGroupBox = (
  node: ServiceMapNode,
  nodes: ServiceMapNode[]
): ServiceMapNode | undefined =>
  isServiceGroupBoxNode(node)
    ? node
    : nodes.find((candidate) => candidate.id === node.parentId && isServiceGroupBoxNode(candidate));

/**
 * Hook that provides keyboard navigation for the service map.
 *
 * Supports:
 * - Arrow keys: Spatial navigation between nodes
 * - Enter/Space: Open popover for focused node; open a group, or close an open one
 * - Escape: Close popover; close the open group the focus is in
 *
 * Only acts on keys pressed inside `containerRef`, so each map of a page reacts on its own.
 *
 * Also manages screen reader announcements for navigation events. Opening and closing a group is
 * announced by the graph once it has happened, however it was done.
 */
export function useKeyboardNavigation({
  nodes,
  edges,
  selectedNodeId,
  selectedNodeForPopover,
  selectedEdgeForFlyout,
  onNodeSelect,
  onEdgeSelect,
  onPopoverClose,
  isInteractive = true,
  containerRef,
}: UseKeyboardNavigationOptions): UseKeyboardNavigationResult {
  const [screenReaderAnnouncement, setScreenReaderAnnouncement] = useState<string>('');

  /**
   * Find the closest node in a given direction from the current node.
   * Uses spatial positioning and distance calculation, from the centre of each node on the map
   * (members of an open group are placed relative to their box). Hidden nodes and boxes are not
   * targets: a box is reached with Tab, and its members are the nodes inside it.
   */
  const findNodeInDirection = useCallback(
    (currentNodeId: string, direction: ArrowDirection): ServiceMapNode | null => {
      const currentNode = nodes?.find((n) => n.id === currentNodeId);
      if (!currentNode) return null;

      const nodesById = new Map(nodes.map((node) => [node.id, node] as const));
      const getCentre = (node: ServiceMapNode): { x: number; y: number } => {
        const { x, y } = getAbsoluteNodePosition(node, nodesById);
        return { x: x + (node.width ?? NODE_WIDTH) / 2, y: y + (node.height ?? NODE_HEIGHT) / 2 };
      };

      const current = getCentre(currentNode);
      const candidates: Array<{ node: ServiceMapNode; distance: number }> = [];

      nodes.forEach((node) => {
        if (node.id === currentNodeId || node.hidden || isServiceGroupBoxNode(node)) return;

        const pos = getCentre(node);
        const dx = pos.x - current.x;
        const dy = pos.y - current.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        const isInDirection =
          (direction === 'ArrowRight' && dx > DIRECTION_THRESHOLD && Math.abs(dy) < Math.abs(dx)) ||
          (direction === 'ArrowLeft' && dx < -DIRECTION_THRESHOLD && Math.abs(dy) < Math.abs(dx)) ||
          (direction === 'ArrowDown' && dy > DIRECTION_THRESHOLD && Math.abs(dx) < Math.abs(dy)) ||
          (direction === 'ArrowUp' && dy < -DIRECTION_THRESHOLD && Math.abs(dx) < Math.abs(dy));

        if (isInDirection) {
          candidates.push({ node, distance });
        }
      });

      candidates.sort((a, b) => a.distance - b.distance);
      return candidates[0]?.node || null;
    },
    [nodes]
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isInteractive) {
        return;
      }
      // The key is for the element it was pressed on: another map of the page, or anything else
      // outside this one, is not for this map.
      const { target } = event;
      const container = containerRef.current;
      if (!container || !(target instanceof Element) || !container.contains(target)) {
        return;
      }
      // The flyouts close themselves on Escape (EUI), also when a child flyout is focused.
      if (event.key === 'Escape' && selectedNodeForPopover) {
        event.preventDefault();
        onPopoverClose();
        setScreenReaderAnnouncement(
          i18n.translate('xpack.apm.serviceMap.popoverClosed', {
            defaultMessage: 'Popover closed',
          })
        );
        return;
      }
      // Escape on the box of an open group, or on one of its members, closes the group. Not while a
      // node is selected: then Escape is for what is open for it (a flyout closes itself on Escape).
      if (event.key === 'Escape' && !selectedNodeId) {
        const focusedNodeId = target.closest('[data-id]')?.getAttribute('data-id');
        const focusedNode = nodes?.find((n) => n.id === focusedNodeId);
        const box = focusedNode && getOpenGroupBox(focusedNode, nodes);
        if (box) {
          event.preventDefault();
          onNodeSelect(box);
          return;
        }
      }
      if (event.key === 'Enter' || event.key === ' ') {
        const edgeElement = target.closest('.react-flow__edge');
        if (edgeElement) {
          const edgeElementId = edgeElement.getAttribute('data-id');
          if (!edgeElementId) return;
          const focusedEdge = edges?.find((e) => e.id === edgeElementId);
          if (!focusedEdge) return;
          event.preventDefault();

          if (selectedEdgeForFlyout?.id === edgeElementId) {
            onPopoverClose();
          } else {
            onEdgeSelect(focusedEdge);
            const sourceLabel = String(focusedEdge.data?.sourceData?.label || focusedEdge.source);
            const targetLabel = String(focusedEdge.data?.targetData?.label || focusedEdge.target);
            setScreenReaderAnnouncement(
              i18n.translate('xpack.apm.serviceMap.edgeSelected', {
                defaultMessage:
                  'Selected connection from {source} to {target}. Press Escape to close.',
                values: { source: sourceLabel, target: targetLabel },
              })
            );
          }
          return;
        }
        const nodeElement = target.closest('[data-id]');
        if (nodeElement && !edgeElement) {
          const nodeId = nodeElement.getAttribute('data-id');
          const focusedNode = nodes?.find((n) => n.id === nodeId);
          if (!focusedNode) return;

          event.preventDefault();

          if (selectedNodeId === nodeId) {
            onPopoverClose();
          } else if (isServiceGroupNode(focusedNode) || isServiceGroupBoxNode(focusedNode)) {
            // Groups open and close instead of being selected, and the graph announces it.
            onNodeSelect(focusedNode);
          } else {
            onNodeSelect(focusedNode);
            setScreenReaderAnnouncement(
              i18n.translate('xpack.apm.serviceMap.nodeSelected', {
                defaultMessage: 'Selected {nodeLabel}. Press Escape to close.',
                values: { nodeLabel: focusedNode.data.label || nodeId },
              })
            );
          }
        }
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
        const currentNodeElement = target.closest('[data-id]');
        if (currentNodeElement && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
          const currentNodeId = currentNodeElement.getAttribute('data-id');
          if (!currentNodeId) return null;

          const nextNode = findNodeInDirection(currentNodeId, event.key as ArrowDirection);
          if (!nextNode) return null;

          event.preventDefault();

          const nextElement = findElementByDataId(container, nextNode.id);
          if (nextElement) {
            nextElement.focus();
            const nextNodeLabel = nextNode.data.label || nextNode.id;
            const nextNodeBox = getOpenGroupBox(nextNode, nodes);
            // A member is not inside its box in the page, so say which group it belongs to.
            setScreenReaderAnnouncement(
              nextNodeBox
                ? i18n.translate('xpack.apm.serviceMap.nodeFocusedInGroup', {
                    defaultMessage: 'Focused on {nodeLabel}, in group {groupLabel}',
                    values: {
                      nodeLabel: nextNodeLabel,
                      groupLabel: nextNodeBox.data.label || nextNodeBox.id,
                    },
                  })
                : i18n.translate('xpack.apm.serviceMap.nodeFocused', {
                    defaultMessage: 'Focused on {nodeLabel}',
                    values: { nodeLabel: nextNodeLabel },
                  })
            );
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    nodes,
    edges,
    selectedNodeId,
    selectedNodeForPopover,
    selectedEdgeForFlyout,
    onNodeSelect,
    onEdgeSelect,
    onPopoverClose,
    findNodeInDirection,
    isInteractive,
    containerRef,
  ]);

  return {
    screenReaderAnnouncement,
    announce: setScreenReaderAnnouncement,
    findNodeInDirection,
  };
}
