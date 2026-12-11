/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useRef } from 'react';
import {
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  type EdgeTypes,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { withDefaultFormatters } from './default_formatters';
import { layoutFlow } from './flow_layout';
import {
  FlowEdgeView,
  FlowHeaderView,
  FlowNodeView,
  useKindColors,
  type FlowEdgeType,
  type FlowHeaderType,
  type FlowNodeType,
} from './flow_parts';
import type { FlowChartProps } from './types';

const NODE_WIDTH_PX = 170;
const COLUMN_GAP_PX = 110;
const LAYOUT_HEIGHT_PX = 380;
const NODE_PADDING_PX = 14;
const MIN_NODE_HEIGHT_PX = 34;
const HEADER_PX = 28;
const MIN_ZOOM = 0.3;

/**
 * Keeps the previous reference while the value is structurally unchanged. React Flow drops what it
 * measured for a node whenever the node object is replaced, so inputs that are rebuilt on every
 * render by a caller must not produce new node objects.
 */
function useStructuralMemo<T>(value: T): T {
  const ref = useRef<{ key: string; value: T }>({ key: JSON.stringify(value), value });
  const key = JSON.stringify(value);
  if (ref.current.key !== key) {
    ref.current = { key, value };
  }
  return ref.current.value;
}

const nodeTypes: NodeTypes = { flowNode: FlowNodeView, flowHeader: FlowHeaderView };
const edgeTypes: EdgeTypes = { flowEdge: FlowEdgeView };

function Flow({
  nodes: nodesProp,
  links: linksProp,
  onNodeClick,
  columnLabels: columnLabelsProp,
  showMiniMap = false,
  height,
  'aria-label': ariaLabel,
  'data-test-subj': dataTestSubj = 'flowChartsFlow',
  ...formatters
}: FlowChartProps) {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const nodes = useStructuralMemo(nodesProp);
  const links = useStructuralMemo(linksProp);
  const columnLabels = useStructuralMemo(columnLabelsProp ?? []);
  const onNodeClickRef = useRef(onNodeClick);
  onNodeClickRef.current = onNodeClick;
  const { formatValue, formatPercent } = withDefaultFormatters(formatters);

  const layout = useMemo(
    () =>
      layoutFlow(nodes, links, {
        nodeWidth: NODE_WIDTH_PX,
        columnGap: COLUMN_GAP_PX,
        height: LAYOUT_HEIGHT_PX,
        nodePadding: NODE_PADDING_PX,
        minNodeHeight: MIN_NODE_HEIGHT_PX,
      }),
    [nodes, links]
  );
  const total = Math.max(
    1,
    ...Array.from({ length: layout.columns }, (_, column) =>
      nodes.filter((node) => node.column === column).reduce((sum, node) => sum + node.value, 0)
    )
  );

  const flowNodes = useMemo(
    (): Array<FlowNodeType | FlowHeaderType> => [
      ...layout.boxes.map(({ node, x, y, width, height: boxHeight }): FlowNodeType => ({
        id: node.id,
        type: 'flowNode',
        position: { x, y },
        draggable: false,
        connectable: false,
        data: {
          width,
          height: boxHeight,
          label: node.label,
          figures: `${formatValue(node.value)} • ${formatPercent(node.value / total)}`,
          kind: node.kind ?? 'default',
          onActivate: () => onNodeClickRef.current?.(node.id),
        },
      })),
      ...columnLabels.flatMap((label, column): FlowHeaderType[] =>
        column < layout.columns
          ? [
              {
                id: `__column-${column}`,
                type: 'flowHeader',
                position: { x: column * (NODE_WIDTH_PX + COLUMN_GAP_PX), y: -HEADER_PX },
                draggable: false,
                connectable: false,
                selectable: false,
                focusable: false,
                data: { label },
              },
            ]
          : []
      ),
    ],
    // The formatters are plain functions of the caller; the layout and total carry what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, total, columnLabels]
  );
  const kindOf = (id: string) => nodes.find((node) => node.id === id)?.kind ?? 'default';
  const labelOf = (id: string) => nodes.find((node) => node.id === id)?.label ?? id;
  const flowEdges = useMemo(
    (): FlowEdgeType[] =>
      layout.ribbons.map(({ link, path, thickness }) => ({
        id: `${link.source}>${link.target}`,
        type: 'flowEdge',
        source: link.source,
        target: link.target,
        focusable: false,
        data: {
          path,
          thickness,
          kind: kindOf(link.target) === 'exit' ? 'exit' : kindOf(link.source),
          title: i18n.translate('xpack.digitalExperience.flowCharts.flow.ribbonTitle', {
            defaultMessage: '{from} to {to}: {value}',
            values: {
              from: labelOf(link.source),
              to: labelOf(link.target),
              value: formatValue(link.value),
            },
          }),
        },
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, nodes]
  );

  const chartHeight = height ?? Math.max(layout.height + HEADER_PX + 2 * NODE_PADDING_PX, 240);

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-test-subj={dataTestSubj}
      css={{
        height: chartHeight,
        border: euiTheme.border.thin,
        borderRadius: euiTheme.border.radius.medium,
      }}
    >
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        fitView
        fitViewOptions={{ padding: 0.05 }}
        minZoom={MIN_ZOOM}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        zoomOnScroll={false}
        preventScrolling={false}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_event, node) => {
          if (!node.id.startsWith('__column-')) {
            onNodeClickRef.current?.(node.id);
          }
        }}
      >
        <Controls showInteractive={false} position="bottom-right" />
        {showMiniMap && (
          <MiniMap
            pannable
            zoomable
            bgColor={euiTheme.colors.backgroundBasePlain}
            maskColor={euiTheme.colors.backgroundBaseSubdued}
            nodeColor={(node) => colors[kindOf(node.id)]}
          />
        )}
      </ReactFlow>
    </div>
  );
}

/** A weighted flow between nodes in columns, with pan and zoom: the shape of a journey. */
export function FlowChart(props: FlowChartProps) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}
