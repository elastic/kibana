/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import {
  EuiBadge,
  EuiIcon,
  EuiText,
  euiCanAnimate,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css, keyframes } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import {
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  getBezierPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
  type XYPosition,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { CSSProperties } from 'react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AGENTS_GAP,
  JOIN_GAP,
  ROW_GAP,
  TOP_DOWN_AGENTS_GAP,
  TOP_DOWN_COLUMN_GAP,
  TOP_DOWN_LABELED_ROW_GAP,
  TOP_DOWN_LABEL_OFFSET,
  getLayout,
  type BoxSize,
  type DiagramLayout,
} from './get_started_diagram_layout';

const texts = {
  conversations: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.conversations', {
      defaultMessage: 'Agent conversations',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.memory', {
      defaultMessage: 'Memory',
    }),
  },
  dreaming: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.dreaming', {
    defaultMessage: 'Dreaming',
  }),
  data: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.data', {
      defaultMessage: 'Your data and apps',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.sources', {
      defaultMessage: 'Sources',
    }),
  },
  automations: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.automations', {
    defaultMessage: 'Automations',
  }),
  knowledge: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.knowledge', {
      defaultMessage: 'Knowledge documents',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.storedHere', {
      defaultMessage: 'Stored in this AI index',
    }),
  },
  agents: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.agents', {
      defaultMessage: 'Your agents',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.searchFirst', {
      defaultMessage: 'Search before answering',
    }),
  },
};

// The picture shows a flow that the boxes' words alone don't tell, so screen readers get it as one sentence.
const withMemoryLabel = i18n.translate(
  'xpack.contextEngine.setupWizard.getStarted.diagram.withMemoryLabel',
  {
    defaultMessage:
      'Agent conversations go through dreaming, and your data and apps go through automations. Both become knowledge documents stored in this AI index. Your agents search them before answering.',
  }
);

const withoutMemoryLabel = i18n.translate(
  'xpack.contextEngine.setupWizard.getStarted.diagram.withoutMemoryLabel',
  {
    defaultMessage:
      'Your data and apps go through automations and become knowledge documents stored in this AI index. Your agents search them before answering.',
  }
);

/** How fast a dot moves along an edge. Every edge takes the time its length needs. */
const DOT_SPEED_PX_PER_S = 160;
const DOT_PAUSE_MS = 250;
/** Runs before the dots stop, so the motion ends within 5 seconds (WCAG 2.2.2, Pause, Stop, Hide). */
export const DOT_RUNS = 2;
/** The dot hides right after it arrives, instead of fading out over the rest of the cycle. */
const HIDE_STEP_PERCENT = 0.01;

type DiagramNodeId = 'memory' | 'sources' | 'knowledge' | 'agents';

interface DiagramNodeData extends Record<string, unknown> {
  icon: IconType;
  title: string;
  subtitle: string;
  layout: DiagramLayout;
}

/** The dot moves on an edge from `startMs` for `lengthMs`, and again every `periodMs`. */
interface DotTiming {
  startMs: number;
  lengthMs: number;
  periodMs: number;
  /** After the dots stop, this dot waits at the start of its edge. Else it is hidden. */
  restsAtStart: boolean;
}

interface DiagramEdgeData extends Record<string, unknown> {
  dot: DotTiming;
  label?: string;
  labelTestSubj?: string;
  /** Top-down, the label sits right under its source box, so the two labels don't touch. */
  isLabelUnderSource: boolean;
}

interface DiagramFlowEdgeData extends DiagramEdgeData {
  /** Off: the dots stopped and rest. */
  isPlaying: boolean;
}

type DiagramNode = Node<DiagramNodeData, 'diagramBox'>;
type DiagramEdge = Edge<DiagramEdgeData, 'diagramFlow'>;
type DiagramFlowEdge = Edge<DiagramFlowEdgeData, 'diagramFlow'>;

interface BoxPositions {
  /** Without memory, there is no memory box. */
  memory?: XYPosition;
  sources: XYPosition;
  knowledge: XYPosition;
  agents: XYPosition;
}

const boxTexts: Record<DiagramNodeId, { icon: IconType; title: string; subtitle: string }> = {
  memory: { icon: 'comment', ...texts.conversations },
  sources: { icon: 'database', ...texts.data },
  knowledge: { icon: 'document', ...texts.knowledge },
  agents: { icon: 'sparkles', ...texts.agents },
};

/** Where each box sits, in diagram px. */
const getPositions = (
  isMemoryEnabled: boolean,
  { isTopDown, box }: DiagramLayout
): BoxPositions => {
  if (isTopDown) {
    const joinX = isMemoryEnabled ? (box.width + TOP_DOWN_COLUMN_GAP) / 2 : 0;
    const knowledgeY = box.height + TOP_DOWN_LABELED_ROW_GAP;
    return {
      ...(isMemoryEnabled && { memory: { x: 0, y: 0 } }),
      sources: { x: isMemoryEnabled ? box.width + TOP_DOWN_COLUMN_GAP : 0, y: 0 },
      knowledge: { x: joinX, y: knowledgeY },
      agents: { x: joinX, y: knowledgeY + box.height + TOP_DOWN_AGENTS_GAP },
    };
  }
  const joinY = isMemoryEnabled ? (box.height + ROW_GAP) / 2 : 0;
  const knowledgeX = box.width + JOIN_GAP;
  return {
    ...(isMemoryEnabled && { memory: { x: 0, y: 0 } }),
    sources: { x: 0, y: isMemoryEnabled ? box.height + ROW_GAP : 0 },
    knowledge: { x: knowledgeX, y: joinY },
    agents: { x: knowledgeX + box.width + AGENTS_GAP, y: joinY },
  };
};

/** Where an edge starts and ends: the middle of a box side. */
const getHandlePoint = (
  { x, y }: XYPosition,
  side: 'source' | 'target',
  { isTopDown, box }: DiagramLayout
): XYPosition => {
  if (isTopDown) {
    return { x: x + box.width / 2, y: side === 'source' ? y + box.height : y };
  }
  return { x: side === 'source' ? x + box.width : x, y: y + box.height / 2 };
};

/** Edges are gentle curves, so their straight length is close enough to time the dots. */
const getEdgeLength = (from: XYPosition, to: XYPosition, layout: DiagramLayout): number => {
  const sourcePoint = getHandlePoint(from, 'source', layout);
  const targetPoint = getHandlePoint(to, 'target', layout);
  return Math.hypot(targetPoint.x - sourcePoint.x, targetPoint.y - sourcePoint.y);
};

const toMs = (px: number): number => Math.round((px / DOT_SPEED_PX_PER_S) * 1000);

/**
 * The boxes and edges. Dots run from the source boxes to Your agents, one edge after another. With
 * memory, both source edges run side by side and their dots meet at Knowledge documents, so one dot
 * goes on. Each run ends with a short pause.
 */
export const getDiagram = ({
  isMemoryEnabled,
  layout,
}: {
  isMemoryEnabled: boolean;
  layout: DiagramLayout;
}): { nodes: DiagramNode[]; edges: DiagramEdge[] } => {
  const { memory, sources, knowledge, agents } = getPositions(isMemoryEnabled, layout);

  const intoKnowledgeMs = toMs(getEdgeLength(sources, knowledge, layout));
  const toAgentsMs = toMs(getEdgeLength(knowledge, agents, layout));
  const periodMs = intoKnowledgeMs + toAgentsMs + DOT_PAUSE_MS;
  const intoKnowledgeDot = { startMs: 0, lengthMs: intoKnowledgeMs, periodMs, restsAtStart: true };
  const isLabelUnderSource = layout.isTopDown;

  const boxPositions: Array<[DiagramNodeId, XYPosition | undefined]> = [
    ['memory', memory],
    ['sources', sources],
    ['knowledge', knowledge],
    ['agents', agents],
  ];
  const nodes = boxPositions.flatMap(([id, position]): DiagramNode[] =>
    position ? [{ id, type: 'diagramBox', position, data: { ...boxTexts[id], layout } }] : []
  );

  const edges: DiagramEdge[] = [
    ...(isMemoryEnabled
      ? [
          {
            id: 'memory-knowledge',
            source: 'memory',
            target: 'knowledge',
            data: {
              dot: intoKnowledgeDot,
              label: texts.dreaming,
              labelTestSubj: 'dreaming',
              isLabelUnderSource,
            },
          },
        ]
      : []),
    {
      id: 'sources-knowledge',
      source: 'sources',
      target: 'knowledge',
      data: {
        dot: intoKnowledgeDot,
        label: texts.automations,
        labelTestSubj: 'automations',
        isLabelUnderSource,
      },
    },
    {
      id: 'knowledge-agents',
      source: 'knowledge',
      target: 'agents',
      data: {
        dot: { startMs: intoKnowledgeMs, lengthMs: toAgentsMs, periodMs, restsAtStart: false },
        isLabelUnderSource,
      },
    },
  ].map((edge) => ({ ...edge, type: 'diagramFlow' }));

  return { nodes, edges };
};

/** The size of the boxes and edges together, in diagram px. */
const getContentSize = (nodes: DiagramNode[], { box }: DiagramLayout): BoxSize => ({
  width: Math.max(...nodes.map(({ position }) => position.x)) + box.width,
  height: Math.max(...nodes.map(({ position }) => position.y)) + box.height,
});

/*
 * Edges attach to the box border. A handle with a size would leave a gap before the arrow tip, and
 * React Flow sizes handles in its own stylesheet with no prop for it, so this goes in `style`.
 */
const hiddenHandleStyle: CSSProperties = {
  width: 0,
  height: 0,
  minWidth: 0,
  minHeight: 0,
  border: 0,
  opacity: 0,
};

const DiagramBox = ({ id, data: { icon, title, subtitle, layout } }: NodeProps<DiagramNode>) => {
  const { euiTheme } = useEuiTheme();
  const { isTopDown, box } = layout;
  return (
    <>
      <Handle
        type="target"
        position={isTopDown ? Position.Top : Position.Left}
        isConnectable={false}
        style={hiddenHandleStyle}
      />
      <div
        css={css`
          width: ${box.width}px;
          height: ${box.height}px;
          display: flex;
          flex-direction: column;
          justify-content: center;
          gap: ${euiTheme.size.xs};
          padding: ${isTopDown ? euiTheme.size.s : euiTheme.size.m};
          overflow-wrap: anywhere;
          hyphens: auto;
          overflow: hidden;
          color: ${euiTheme.colors.textParagraph};
          background: ${euiTheme.colors.backgroundBasePlain};
          border: ${euiTheme.border.thin};
          border-radius: ${euiTheme.border.radius.medium};
        `}
        data-test-subj={`contextSetupWizardDiagram-${id}`}
      >
        <EuiIcon type={icon} color="primary" aria-hidden={true} />
        <EuiText size="xs">
          <strong>{title}</strong>
        </EuiText>
        <EuiText size="xs" color="subdued">
          {subtitle}
        </EuiText>
      </div>
      <Handle
        type="source"
        position={isTopDown ? Position.Bottom : Position.Right}
        isConnectable={false}
        style={hiddenHandleStyle}
      />
    </>
  );
};

/** Moves the dot in the first `movingPercent` of the cycle, then hides it until its next turn. */
const getMoveKeyframes = (movingPercent: number) => keyframes`
  0% { opacity: 1; offset-distance: 0%; }
  ${movingPercent}% { opacity: 1; offset-distance: 100%; }
  ${movingPercent + HIDE_STEP_PERCENT}%, 100% { opacity: 0; offset-distance: 100%; }
`;

const DiagramFlow = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  data,
}: EdgeProps<DiagramFlowEdge>) => {
  const { euiTheme } = useEuiTheme();
  const [path, middleX, middleY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });
  const [labelX, labelY] = data?.isLabelUnderSource
    ? [sourceX, sourceY + TOP_DOWN_LABEL_OFFSET]
    : [middleX, middleY];

  const dotStyle = useMemo(() => {
    if (!data) {
      return undefined;
    }
    const { startMs, lengthMs, periodMs, restsAtStart } = data.dot;
    const moveKeyframes = getMoveKeyframes(Number(((lengthMs / periodMs) * 100).toFixed(3)));
    // The dot first moves `startMs` after the start. A negative delay gets there with no empty cycle.
    const delayMs = startMs - periodMs;
    return css`
      position: absolute;
      top: 0;
      left: 0;
      width: ${euiTheme.size.s};
      height: ${euiTheme.size.s};
      border-radius: 50%;
      background-color: ${euiTheme.colors.primary};
      offset-path: path('${path}');
      offset-rotate: 0deg;
      /*
       * At rest (stopped, or reduced motion), the source dots wait just past the box border, ready
       * to go, and the other dot is hidden. A plain style, so every browser shows the same state.
       */
      opacity: ${restsAtStart ? 1 : 0};
      offset-distance: ${euiTheme.size.s};
      pointer-events: none;

      ${euiCanAnimate} {
        ${
          data.isPlaying &&
          css`
            animation: ${moveKeyframes} ${periodMs}ms linear ${delayMs}ms infinite;
          `
        }
      }
    `;
  }, [data, euiTheme, path]);

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} />
      <EdgeLabelRenderer>
        {/* The label comes after the dot, so the dot passes behind it. */}
        <span css={dotStyle} />
        {data?.label && (
          <span
            className="nodrag nopan"
            css={css`
              position: absolute;
              transform: translate(-50%, -50%) translate(${labelX}px, ${labelY}px);
              pointer-events: none;
            `}
            data-test-subj={`contextSetupWizardDiagram-${data.labelTestSubj}`}
          >
            <EuiBadge color="hollow">{data.label}</EuiBadge>
          </span>
        )}
      </EdgeLabelRenderer>
    </>
  );
};

const nodeTypes = { diagramBox: DiagramBox };
const edgeTypes = { diagramFlow: DiagramFlow };

/*
 * Only a picture: no pointer or touch reaches React Flow. Its canvas would otherwise block touch
 * scrolling of the page. Hovering still reaches the wrapper, which replays the dots.
 */
const stillPictureStyle = css`
  pointer-events: none;
`;

/** The width the diagram gets, so it can pick its layout and height. */
const useElementWidth = (element: HTMLElement | null): number => {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
};

/**
 * How an AI index gets its knowledge: memory and sources flow into knowledge documents, which
 * agents search. Only a picture: nothing in it can be clicked, dragged or zoomed.
 */
export const GetStartedDiagram = ({ isMemoryEnabled }: { isMemoryEnabled: boolean }) => {
  const { euiTheme, colorMode } = useEuiTheme();
  // The dots run a few times, then stop. Moving the mouse over the picture plays them again.
  const [isPlaying, setIsPlaying] = useState(true);
  const [diagramElement, setDiagramElement] = useState<HTMLDivElement | null>(null);
  const [flow, setFlow] = useState<ReactFlowInstance<DiagramNode, DiagramFlowEdge>>();
  // React Flow builds its hidden description and marker ids from this, so it must be unique.
  const flowId = useGeneratedHtmlId({ prefix: 'contextSetupWizardDiagram' });
  const width = useElementWidth(diagramElement);
  const {
    isTopDown,
    box: { width: boxWidth, height: boxHeight },
  } = getLayout({ width, isMemoryEnabled });

  const lineColor = euiTheme.colors.borderBaseProminent;
  // Built again only when the layout changes, so a resize doesn't restart the dots every pixel.
  const { layout, nodes, edges } = useMemo(() => {
    const diagramLayout = { isTopDown, box: { width: boxWidth, height: boxHeight } };
    const diagram = getDiagram({ isMemoryEnabled, layout: diagramLayout });
    return {
      layout: diagramLayout,
      nodes: diagram.nodes,
      edges: diagram.edges,
    };
  }, [isMemoryEnabled, isTopDown, boxWidth, boxHeight]);
  const flowEdges = useMemo(
    () =>
      edges.map((edge): DiagramFlowEdge => ({
        ...edge,
        data: edge.data && { ...edge.data, isPlaying },
        markerEnd: { type: MarkerType.ArrowClosed, color: lineColor },
      })),
    [edges, isPlaying, lineColor]
  );

  // A timer stops the dots, so the stop doesn't depend on how a browser ends a CSS animation.
  const runMs = edges[0]?.data?.dot.periodMs ?? 0;
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    const timer = setTimeout(() => setIsPlaying(false), DOT_RUNS * runMs);
    return () => clearTimeout(timer);
  }, [isPlaying, runMs]);
  const content = getContentSize(nodes, layout);
  // The picture shrinks to fit the width, but never grows. Its height follows.
  const scale = width > 0 ? Math.min(1, width / content.width) : 1;
  const height = Math.ceil(content.height * scale);

  // After a resize, React Flow measures its new size first, so the fit waits a frame.
  useEffect(() => {
    const frame = requestAnimationFrame(() => flow?.fitView({ padding: 0, maxZoom: 1 }));
    return () => cancelAnimationFrame(frame);
  }, [flow, width, nodes]);

  const flowStyle = {
    '--xy-background-color': 'transparent',
    '--xy-edge-stroke': lineColor,
    '--xy-edge-stroke-width': euiTheme.border.width.thick,
  } as CSSProperties;

  return (
    // Hovering only replays the dots, so the wrapper needs no role or keyboard access.
    <div onMouseEnter={() => setIsPlaying(true)}>
      <div
        ref={setDiagramElement}
        css={css`
          height: ${height}px;
        `}
        role="img"
        aria-label={isMemoryEnabled ? withMemoryLabel : withoutMemoryLabel}
        data-test-subj="contextSetupWizardDiagram"
      >
        <ReactFlow
          id={flowId}
          css={stillPictureStyle}
          nodes={nodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          forceColorMode={colorMode === 'DARK' ? 'dark' : 'light'}
          style={flowStyle}
          onInit={setFlow}
          fitView
          fitViewOptions={{ padding: 0, maxZoom: 1 }}
          minZoom={0.1}
          maxZoom={1}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          panOnDrag={false}
          panOnScroll={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
          proOptions={{ hideAttribution: true }}
        />
      </div>
    </div>
  );
};
