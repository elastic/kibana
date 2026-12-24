/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { EdgeTypes, NodeTypes, ReactFlowInstance, Viewport } from '@xyflow/react';
import { getViewportForBounds, Panel, Position, ReactFlow, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  DIGITAL_EXPERIENCE_EBT_ELEMENTS,
} from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import type { JourneyCardNodeType } from './journey_card_node';
import { HANDLE_WIDTH, JourneyCardNode } from './journey_card_node';
import type { JourneyColumnNodeType } from './journey_column_node';
import { JourneyColumnNode } from './journey_column_node';
import type { JourneyLinkEdgeType } from './journey_link_edge';
import { JourneyLinkEdge } from './journey_link_edge';
import { getJourneyKind, getJourneyKindColor } from './journey_colors';
import type { JourneyColumn, JourneyLink, JourneyNode } from './journey_layout';
import { CARD_WIDTH, computeJourneyLayout, getNodeKey } from './journey_layout';

/** Does nothing: see where it is used. */
const ignoreEdgeClick = () => undefined;

/** What was clicked: a place in the journey, and the column it is in. */
export interface JourneyElementEvent {
  node: JourneyNode;
  column: JourneyColumn;
}

export interface JourneyChartProps {
  /** From the earliest step to the latest, each with its nodes from the top. */
  columns: readonly JourneyColumn[];
  /** The sessions that went from a node to a node of a column after it. */
  links: readonly JourneyLink[];
  /** A number of pixels, or a size such as `100%` of a parent that has one. */
  height?: number | string;
  /** Whether the chart fills the screen: it opens its view again when this changes. */
  isFullScreen?: boolean;
  /** Shows a button that switches full screen on and off, and is called when it is clicked. */
  onToggleFullScreen?: () => void;
  /** Makes the cards buttons, and is called when one is clicked. */
  onNodeClick?: (event: JourneyElementEvent) => void;
  /**
   * Links to show as if the pointer were on them while it is not on the chart, such as those of the
   * row of a table that the pointer is on: one link, or the links of a path.
   */
  highlightedLinks?: ReadonlyArray<
    Pick<JourneyLink, 'sourceColumn' | 'source' | 'targetColumn' | 'target'>
  >;
  /**
   * For a node, the links its sessions took before and after it: the paths through it, which light
   * up with it when the pointer is on it. A node without them lights up the links next to it.
   */
  nodePaths?: ReadonlyArray<{
    column: string;
    node: string;
    links: ReadonlyArray<Pick<JourneyLink, 'sourceColumn' | 'source' | 'targetColumn' | 'target'>>;
  }>;
  'aria-label': string;
  'data-test-subj'?: string;
}

const DEFAULT_HEIGHT = 560;
const NODE_TYPES: NodeTypes = { journeyCard: JourneyCardNode, journeyColumn: JourneyColumnNode };
const EDGE_TYPES: EdgeTypes = { journeyLink: JourneyLinkEdge };
const PRO_OPTIONS = { hideAttribution: true } as const;
const FIT_PADDING = 0.06;
const MIN_ZOOM = 0.1;
const MAX_FIT_ZOOM = 1;
/**
 * The least zoom a chart opens at: a journey that only fits smaller opens at it on the side of its
 * anchor, where its cards' text can still be read, and fits whole with the fit button.
 */
export const READABLE_ZOOM = 0.75;
const VIEW_MARGIN = 24;

/** Where the pointer is: on a card, or on a link between two. */
interface Hover {
  nodeKey?: string;
  linkId?: string;
}

interface Size {
  width: number;
  height: number;
}

/**
 * The viewport that shows a whole layout in a space of `width` by `height`. React Flow's own fit
 * reads the sizes it measured of the nodes, which a chart that renders its nodes again can lose, so
 * the chart fits the layout, whose size it knows.
 */
const fitViewportOf = ({ width, height }: { width: number; height: number }, space: Size) =>
  getViewportForBounds(
    { x: 0, y: 0, width, height },
    space.width,
    space.height,
    MIN_ZOOM,
    MAX_FIT_ZOOM,
    FIT_PADDING
  );

const ZoomControls = ({
  onFit,
  isFullScreen = false,
  onToggleFullScreen,
}: {
  onFit: (fit: (viewport: Viewport) => void) => void;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
}) => {
  const { zoomIn, zoomOut, setViewport } = useReactFlow();
  const fullScreenButton = onToggleFullScreen
    ? [
        {
          iconType: isFullScreen ? 'fullScreenExit' : 'fullScreen',
          label: isFullScreen
            ? i18n.translate('xpack.digitalExperience.journeyChart.exitFullScreen', {
                defaultMessage: 'Exit full screen (Esc)',
              })
            : i18n.translate('xpack.digitalExperience.journeyChart.enterFullScreen', {
                defaultMessage: 'Show in full screen',
              }),
          onClick: onToggleFullScreen,
          testSubj: 'journeyChartFullScreen',
          element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.JOURNEY_FULL_SCREEN,
        },
      ]
    : [];
  const buttons = [
    {
      iconType: 'plusCircle',
      label: i18n.translate('xpack.digitalExperience.journeyChart.zoomIn', {
        defaultMessage: 'Zoom in',
      }),
      onClick: () => zoomIn(),
      testSubj: 'journeyChartZoomIn',
      element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.JOURNEY_ZOOM_IN,
    },
    {
      iconType: 'minusCircle',
      label: i18n.translate('xpack.digitalExperience.journeyChart.zoomOut', {
        defaultMessage: 'Zoom out',
      }),
      onClick: () => zoomOut(),
      testSubj: 'journeyChartZoomOut',
      element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.JOURNEY_ZOOM_OUT,
    },
    {
      iconType: 'crosshair',
      label: i18n.translate('xpack.digitalExperience.journeyChart.fitToView', {
        defaultMessage: 'Fit the whole journey in view',
      }),
      onClick: () => onFit((viewport) => setViewport(viewport)),
      testSubj: 'journeyChartFitView',
      element: DIGITAL_EXPERIENCE_EBT_ELEMENTS.JOURNEY_FIT_VIEW,
    },
    ...fullScreenButton,
  ];
  return (
    <Panel position="bottom-right">
      <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
        {buttons.map(({ iconType, label, onClick, testSubj, element }) => (
          <EuiToolTip key={testSubj} content={label} position="left" disableScreenReaderOutput>
            <EuiButtonIcon
              display="base"
              size="s"
              iconType={iconType}
              aria-label={label}
              onClick={onClick}
              data-test-subj={testSubj}
              {...getEbtProps({ action: DIGITAL_EXPERIENCE_EBT_ACTIONS.ZOOM_JOURNEY, element })}
            />
          </EuiToolTip>
        ))}
      </EuiFlexGroup>
    </Panel>
  );
};

/**
 * The places that sessions went through before and after a step, in columns of cards, with a link as
 * thick as the sessions that took it between the cards. Hovering or focusing a card, or hovering a
 * link, fades everything it has nothing to do with.
 *
 * It is a React Flow graph: this is a graph of many to many links, which can be wider and taller than
 * the space it has, so it can be panned and zoomed. The positions are worked out in
 * `computeJourneyLayout`, so nothing in it can be moved. React Flow is large: load the chart with
 * `React.lazy` where it is not needed at once.
 */
export const JourneyChart = ({
  columns,
  links,
  height = DEFAULT_HEIGHT,
  isFullScreen = false,
  onToggleFullScreen,
  onNodeClick,
  highlightedLinks,
  nodePaths,
  'aria-label': ariaLabel,
  'data-test-subj': dataTestSubj = 'journeyChart',
}: JourneyChartProps) => {
  const euiThemeContext = useEuiTheme();
  const { colorMode, euiTheme } = euiThemeContext;
  const { formatNumber, formatKpiPercent } = useFormatters();
  const [hover, setHover] = useState<Hover | null>(null);
  const isInteractive = onNodeClick !== undefined;
  const containerRef = useRef<HTMLDivElement>(null);
  // Whether the chart opened on a part of the journey, too large to read whole.
  const [isPartial, setIsPartial] = useState(false);
  const chartId = useGeneratedHtmlId({ prefix: 'journeyChart' });

  const layout = useMemo(() => computeJourneyLayout(columns, links), [columns, links]);

  /** The ids of the links of the layout that draw links given by their columns and nodes. */
  const linkIdsOf = useCallback(
    (
      refs: ReadonlyArray<Pick<JourneyLink, 'sourceColumn' | 'source' | 'targetColumn' | 'target'>>
    ) => {
      const keyOf = (columnId: string, nodeId: string) => {
        const index = columns.findIndex(({ id }) => id === columnId);
        return index < 0 ? undefined : getNodeKey(index, nodeId);
      };
      return refs.flatMap((given) => {
        const source = keyOf(given.sourceColumn, given.source);
        const target = keyOf(given.targetColumn, given.target);
        const link = layout.links.find(
          (candidate) => candidate.source === source && candidate.target === target
        );
        return link ? [link.id] : [];
      });
    },
    [columns, layout.links]
  );

  /** The ids of the links highlighted from outside the chart that it draws. */
  const highlightedLinkIds = useMemo(
    () => linkIdsOf(highlightedLinks ?? []),
    [highlightedLinks, linkIdsOf]
  );

  /** By node key, the links of the paths through it that it draws. */
  const pathLinkIds = useMemo(() => {
    const byNode = new Map<string, string[]>();
    (nodePaths ?? []).forEach(({ column, node, links: pathLinks }) => {
      const index = columns.findIndex(({ id }) => id === column);
      if (index >= 0) {
        byNode.set(getNodeKey(index, node), linkIdsOf(pathLinks));
      }
    });
    return byNode;
  }, [nodePaths, columns, linkIdsOf]);

  /**
   * The cards and links that are what the pointer is on, or next to it; without the pointer on the
   * chart, the links highlighted from outside it and their cards.
   */
  const active = useMemo(() => {
    const linkIds = new Set<string>();
    const nodeKeys = new Set<string>();
    const addLink = (linkId: string) => {
      const link = layout.links.find(({ id }) => id === linkId);
      if (link) {
        linkIds.add(link.id);
        nodeKeys.add(link.source);
        nodeKeys.add(link.target);
      }
    };
    if (!hover) {
      highlightedLinkIds.forEach(addLink);
      return linkIds.size > 0 ? { linkIds, nodeKeys } : null;
    }
    if (hover.linkId) {
      addLink(hover.linkId);
    } else if (hover.nodeKey && pathLinkIds.has(hover.nodeKey)) {
      nodeKeys.add(hover.nodeKey);
      pathLinkIds.get(hover.nodeKey)?.forEach(addLink);
    } else if (hover.nodeKey) {
      nodeKeys.add(hover.nodeKey);
      layout.links.forEach(({ id, source, target }) => {
        if (source === hover.nodeKey || target === hover.nodeKey) {
          linkIds.add(id);
          nodeKeys.add(source);
          nodeKeys.add(target);
        }
      });
    }
    return { linkIds, nodeKeys };
  }, [hover, highlightedLinkIds, pathLinkIds, layout.links]);

  const nodesByKey = useMemo(
    () => new Map(layout.nodes.map((nodeLayout) => [nodeLayout.key, nodeLayout.node])),
    [layout.nodes]
  );

  /** The color of a link is that of the place the sessions came from. */
  const linkColors = useMemo(() => {
    const colors: Record<string, string> = {};
    layout.links.forEach(({ id, source }) => {
      const sourceNode = nodesByKey.get(source);
      colors[id] = getJourneyKindColor(sourceNode ? getJourneyKind(sourceNode) : 'page', {
        euiTheme,
      });
    });
    return colors;
  }, [layout.links, nodesByKey, euiTheme]);

  /** Above the other cards: the card the pointer is on, then the cards next to it. */
  const hoverLayerOf = useCallback(
    (nodeKey: string) => {
      if (hover?.nodeKey === nodeKey) return 2;
      return active?.nodeKeys.has(nodeKey) ? 1 : 0;
    },
    [hover, active]
  );

  const handleHighlight = useCallback(
    (nodeKey: string | null) => setHover(nodeKey === null ? null : { nodeKey }),
    []
  );

  const handleNodeClick = useCallback(
    (nodeKey: string) => {
      const nodeLayout = layout.nodes.find(({ key }) => key === nodeKey);
      const column = nodeLayout ? columns[nodeLayout.columnIndex] : undefined;
      if (nodeLayout && column && onNodeClick) {
        onNodeClick({ node: nodeLayout.node, column });
      }
    },
    [layout.nodes, columns, onNodeClick]
  );

  const nodes = useMemo<Array<JourneyCardNodeType | JourneyColumnNodeType>>(
    () => [
      ...layout.columns.map(({ column, header }): JourneyColumnNodeType => ({
        id: `column-${column.id}`,
        type: 'journeyColumn',
        position: { x: header.x, y: header.y },
        width: header.width,
        height: header.height,
        draggable: false,
        selectable: false,
        focusable: false,
        data: {
          columnId: column.id,
          isAnchor: column.isAnchor === true,
          title: column.title,
          value: column.value,
          formattedValue: formatNumber(column.value),
        },
      })),
      ...layout.nodes.map((nodeLayout): JourneyCardNodeType => {
        const { node, rect, outgoing, incoming, columnIndex } = nodeLayout;
        const columnValue = columns[columnIndex]?.value ?? 0;
        const shareRatio = columnValue > 0 ? node.value / columnValue : 0;
        const nodeLinkColors: Record<string, string> = {};
        [...outgoing, ...incoming].forEach(({ linkId }) => {
          nodeLinkColors[linkId] = linkColors[linkId];
        });
        return {
          id: nodeLayout.key,
          type: 'journeyCard',
          position: { x: rect.x, y: rect.y },
          width: rect.width,
          height: rect.height,
          draggable: false,
          selectable: false,
          focusable: false,
          // A card that grows when highlighted is drawn over the cards around it.
          zIndex: hoverLayerOf(nodeLayout.key),
          // React Flow ignores the pointer on a node that cannot be dragged or selected, and has no
          // handler of its own: the card has them, and pointer events on it also keep it from panning.
          style: { pointerEvents: 'all' },
          // React Flow draws a link once it has measured the handles at its ends: these draw it at once.
          handles: [
            ...outgoing.map(({ linkId, y, height: handleHeight }) => ({
              id: linkId,
              type: 'source' as const,
              position: Position.Right,
              x: CARD_WIDTH,
              y,
              width: HANDLE_WIDTH,
              height: handleHeight,
            })),
            ...incoming.map(({ linkId, y, height: handleHeight }) => ({
              id: linkId,
              type: 'target' as const,
              position: Position.Left,
              x: -HANDLE_WIDTH,
              y,
              width: HANDLE_WIDTH,
              height: handleHeight,
            })),
          ],
          data: {
            layout: nodeLayout,
            columnValue,
            share: formatKpiPercent(shareRatio),
            value: formatNumber(node.value),
            isAnchor: columns[columnIndex]?.isAnchor === true,
            isInteractive,
            isHighlighted: active?.nodeKeys.has(nodeLayout.key) ?? false,
            isFocused: hover?.nodeKey === nodeLayout.key,
            isDimmed: active !== null && !active.nodeKeys.has(nodeLayout.key),
            linkColors: nodeLinkColors,
            onHighlight: handleHighlight,
            onNodeClick: handleNodeClick,
          },
        };
      }),
    ],
    [
      layout,
      columns,
      formatNumber,
      formatKpiPercent,
      isInteractive,
      active,
      hover,
      hoverLayerOf,
      linkColors,
      handleHighlight,
      handleNodeClick,
    ]
  );

  const edges = useMemo<JourneyLinkEdgeType[]>(
    () =>
      layout.links.map(({ id, source, target, value, thickness }, index) => ({
        id,
        source,
        target,
        sourceHandle: id,
        targetHandle: id,
        type: 'journeyLink',
        selectable: false,
        focusable: false,
        // React Flow reads the two places by their ids when it has no label, which are not words, and
        // the ids are the caller's. The words are the text of the link, which the link points at: clicks
        // are reported with all the attributes of what was clicked, and a place is named after a page.
        ariaLabel: i18n.translate('xpack.digitalExperience.journeyChart.linkFallbackAriaLabel', {
          defaultMessage: 'Link between two places',
        }),
        domAttributes: { 'aria-labelledby': `${chartId}-link-${index}` },
        data: {
          label: i18n.translate('xpack.digitalExperience.journeyChart.linkAriaLabel', {
            defaultMessage:
              '{source} to {target}, {count, plural, one {{value} session} other {{value} sessions}}',
            values: {
              source: nodesByKey.get(source)?.label ?? '',
              target: nodesByKey.get(target)?.label ?? '',
              count: value,
              value: formatNumber(value),
            },
          }),
          labelId: `${chartId}-link-${index}`,
          thickness,
          color: linkColors[id],
          isHighlighted: active?.linkIds.has(id) ?? false,
          isDimmed: active !== null && !active.linkIds.has(id),
        },
      })),
    [layout.links, nodesByKey, formatNumber, linkColors, active, chartId]
  );

  // Fits the journey when its cards can still be read at the zoom that takes; otherwise opens at
  // `READABLE_ZOOM` from its top, with the anchor's column at the side it is on.
  const handleInit = useCallback(
    (
      instance: ReactFlowInstance<JourneyCardNodeType | JourneyColumnNodeType, JourneyLinkEdgeType>
    ) => {
      const spaceWidth = containerRef.current?.clientWidth ?? 0;
      const spaceHeight = containerRef.current?.clientHeight ?? 0;
      const fitZoom = Math.min(
        (spaceWidth - 2 * VIEW_MARGIN) / layout.width,
        (spaceHeight - 2 * VIEW_MARGIN) / layout.height
      );
      // A chart that has no size yet, e.g. in a test, keeps React Flow's viewport.
      if (spaceWidth === 0 || spaceHeight === 0) {
        return;
      }
      if (fitZoom >= READABLE_ZOOM) {
        instance.setViewport(fitViewportOf(layout, { width: spaceWidth, height: spaceHeight }));
        setIsPartial(false);
        return;
      }
      const anchorIndex = Math.max(
        0,
        layout.columns.findIndex(({ column }) => column.isAnchor)
      );
      const anchorX = layout.columns[anchorIndex]?.header.x ?? 0;
      const isOnTheRight = anchorIndex > (layout.columns.length - 1) / 2;
      instance.setViewport({
        x: isOnTheRight
          ? spaceWidth - VIEW_MARGIN - (anchorX + CARD_WIDTH) * READABLE_ZOOM
          : VIEW_MARGIN - anchorX * READABLE_ZOOM,
        y: VIEW_MARGIN,
        zoom: READABLE_ZOOM,
      });
      setIsPartial(true);
    },
    [layout]
  );

  if (layout.nodes.length === 0) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      data-test-subj={dataTestSubj}
      css={{ width: '100%', height }}
    >
      <ReactFlow
        // A new set of cards, or a switch in or out of full screen, changes the space the journey
        // takes or has, so the view opens again.
        key={`${layout.width}x${layout.height}${isFullScreen ? ' full screen' : ''}`}
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        colorMode={colorMode === 'DARK' ? 'dark' : 'light'}
        onInit={handleInit}
        minZoom={MIN_ZOOM}
        maxZoom={1.5}
        // The cards are where the layout puts them. The chart is moved with the pointer or the
        // buttons, and the page keeps the wheel.
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        zoomOnScroll={false}
        zoomOnDoubleClick={false}
        preventScrolling={false}
        disableKeyboardA11y
        // React Flow ignores the pointer on a link that cannot be selected and has no click handler,
        // which would keep a link from being hovered: this handler does nothing, but keeps the pointer.
        onEdgeClick={ignoreEdgeClick}
        onEdgeMouseEnter={(_, edge) => setHover({ linkId: edge.id })}
        onEdgeMouseLeave={() => setHover(null)}
        proOptions={PRO_OPTIONS}
        css={{ '--xy-background-color': 'transparent' }}
      >
        <ZoomControls
          isFullScreen={isFullScreen}
          onToggleFullScreen={onToggleFullScreen}
          onFit={(fit) => {
            fit(
              fitViewportOf(layout, {
                width: containerRef.current?.clientWidth ?? 0,
                height: containerRef.current?.clientHeight ?? 0,
              })
            );
            setIsPartial(false);
          }}
        />
        {isPartial && (
          <Panel position="bottom-left">
            <EuiText size="xs" color="subdued" data-test-subj="journeyChartPartialHint">
              {i18n.translate('xpack.digitalExperience.journeyChart.partialHint', {
                defaultMessage:
                  'Drag to see the rest of the journey, or fit it all with the button on the right.',
              })}
            </EuiText>
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
};
