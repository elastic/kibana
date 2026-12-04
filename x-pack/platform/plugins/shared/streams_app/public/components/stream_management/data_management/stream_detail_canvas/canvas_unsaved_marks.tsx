/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext, useMemo, type ReactNode } from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiPanel, EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { Edge, Node } from '@xyflow/react';
import { buildUnitGraph } from '../../../../services/unit_graph';
import { getUnsavedMarks, NO_UNSAVED_MARKS, type UnsavedMarks } from './unsaved_marks';
import {
  useCanvasSavingSourceIds,
  useCanvasUnitChanges,
  useCanvasUnitDefinition,
} from './state_management/use_canvas_state';

const UnsavedMarksContext = createContext<UnsavedMarks>(NO_UNSAVED_MARKS);

export const UnsavedMarksProvider = UnsavedMarksContext.Provider;

export const CanvasUnsavedMarksProvider = ({ children }: { children: ReactNode }) => {
  const changes = useCanvasUnitChanges();
  const unitDefinition = useCanvasUnitDefinition();
  const savingSourceIds = useCanvasSavingSourceIds();
  const marks = useMemo(
    () => getUnsavedMarks(changes, buildUnitGraph(unitDefinition), savingSourceIds),
    [changes, unitDefinition, savingSourceIds]
  );
  return <UnsavedMarksProvider value={marks}>{children}</UnsavedMarksProvider>;
};

export const useIsUnsaved = (id: string, kind: 'node' | 'edge'): boolean => {
  const { nodeIds, edgeIds } = useContext(UnsavedMarksContext);
  return (kind === 'node' ? nodeIds : edgeIds).has(id);
};

export const UNSAVED_LABEL = i18n.translate('xpack.streams.canvas.unsavedMark.label', {
  defaultMessage: 'Unsaved',
});

/** Dash pattern of unsaved lines, also drawn in the legend. */
export const UNSAVED_EDGE_DASH = '4 3';

const withUnsavedLabel = (label: string | undefined): string =>
  label
    ? i18n.translate('xpack.streams.canvas.unsavedMark.ariaLabel', {
        defaultMessage: 'Unsaved. {label}',
        values: { label },
      })
    : UNSAVED_LABEL;

const getNodeName = (node: Node | undefined): string | undefined => {
  const title = node?.data.title;
  return typeof title === 'string' && title.length > 0 ? title : undefined;
};

const unsavedEdgeLabel = (edge: Edge, nodesById: ReadonlyMap<string, Node>): string =>
  edge.ariaLabel
    ? withUnsavedLabel(edge.ariaLabel)
    : i18n.translate('xpack.streams.canvas.unsavedMark.edgeAriaLabel', {
        defaultMessage: 'Unsaved line from {source} to {target}',
        values: {
          source: getNodeName(nodesById.get(edge.source)) ?? edge.source,
          target: getNodeName(nodesById.get(edge.target)) ?? edge.target,
        },
      });

/** Puts "Unsaved" into the accessible name React Flow gives each marked node and line. */
export const useUnsavedAriaLabels = <N extends Node, E extends Edge>(
  nodes: N[],
  edges: E[]
): { nodes: N[]; edges: E[] } => {
  const { nodeIds, edgeIds } = useContext(UnsavedMarksContext);
  const markedEdges = useMemo(() => {
    if (edgeIds.size === 0) {
      return edges;
    }
    const nodesById = new Map<string, Node>(nodes.map((node) => [node.id, node]));
    return edges.map((edge) =>
      edgeIds.has(edge.id) && edge.ariaLabel !== null
        ? { ...edge, ariaLabel: unsavedEdgeLabel(edge, nodesById) }
        : edge
    );
  }, [edgeIds, edges, nodes]);
  const markedNodes = useMemo(
    () =>
      nodeIds.size === 0
        ? nodes
        : nodes.map((node) =>
            nodeIds.has(node.id) ? { ...node, ariaLabel: withUnsavedLabel(node.ariaLabel) } : node
          ),
    [nodeIds, nodes]
  );
  return useMemo(() => ({ nodes: markedNodes, edges: markedEdges }), [markedEdges, markedNodes]);
};

export const CanvasUnsavedLegend = () => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiPanel
      paddingSize="s"
      hasShadow={false}
      hasBorder
      aria-hidden={true}
      data-test-subj="streamsCanvasUnsavedLegend"
      css={css`
        position: absolute;
        top: ${euiTheme.size.l};
        left: ${euiTheme.size.l};
        width: auto;
        pointer-events: none;
      `}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <svg width="24" height="8" viewBox="0 0 24 8">
            <line
              x1="0"
              y1="4"
              x2="24"
              y2="4"
              stroke={euiTheme.colors.borderStrongText}
              strokeDasharray={UNSAVED_EDGE_DASH}
            />
          </svg>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs">{UNSAVED_LABEL}</EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
