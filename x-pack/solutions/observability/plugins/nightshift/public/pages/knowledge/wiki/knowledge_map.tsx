/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EuiButtonIcon, EuiPanel, EuiText, useEuiTheme } from '@elastic/eui';
import { css, keyframes } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { UNOWNED_CLUSTER, type KnowledgeGraph, type KnowledgeNode } from './knowledge_graph';
import type { GraphLayout } from './graph_layout';
import { useKindColors } from './kind_style';

interface Transform {
  x: number;
  y: number;
  k: number;
}

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 6;
/** Service names appear once you zoom in far enough to read them. */
const LABEL_ZOOM = 1.6;
/** A hub with dozens of services would bury the map in labels. */
const MAX_NEIGHBOUR_LABELS = 16;

const pulse = keyframes`
  0% { stroke-opacity: 0.9; stroke-width: 2px; }
  70% { stroke-opacity: 0; stroke-width: 14px; }
  100% { stroke-opacity: 0; stroke-width: 14px; }
`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const fitTransform = (layout: GraphLayout, width: number, height: number): Transform => {
  // Labels hang below and beside their nodes, so leave room for them inside the panel.
  const margin = 70;
  const minX = layout.bounds.minX - margin;
  const minY = layout.bounds.minY - margin / 2;
  const maxX = layout.bounds.maxX + margin;
  const maxY = layout.bounds.maxY + margin;
  const k = clamp(Math.min(width / (maxX - minX), height / (maxY - minY)) * 0.92, MIN_ZOOM, 1.4);
  return {
    k,
    x: width / 2 - ((minX + maxX) / 2) * k,
    y: height / 2 - ((minY + maxY) / 2) * k,
  };
};

export interface KnowledgeMapProps {
  graph: KnowledgeGraph;
  layout: GraphLayout;
  /** Nodes left out by the type and certainty filters. */
  hidden: Set<string>;
  /** Nodes matching the search, when there is one. */
  matches?: Set<string>;
  selectedId?: string;
  /** Changes whenever the map should move to the selected node. */
  focusKey?: number;
  onSelect: (id: string | undefined) => void;
  height: number;
}

export function KnowledgeMap({
  graph,
  layout,
  hidden,
  matches,
  selectedId,
  focusKey,
  onSelect,
  height,
}: KnowledgeMapProps) {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(900);
  const [transform, setTransform] = useState<Transform | undefined>();
  const [hoverId, setHoverId] = useState<string | undefined>();
  const drag = useRef<{ x: number; y: number; moved: boolean } | undefined>();
  // Until someone pans or zooms, the map keeps fitting itself as teams and services load in.
  const interacted = useRef(false);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width || 900));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fit = useCallback(
    () => setTransform(fitTransform(layout, width, height)),
    [layout, width, height]
  );
  useEffect(() => {
    if (!interacted.current) {
      fit();
    }
  }, [fit]);

  // A search frames its matches, wherever the map was looking.
  useEffect(() => {
    if (!matches || matches.size === 0) {
      return;
    }
    const points = [...matches]
      .map((id) => layout.positions.get(id))
      .filter((position): position is NonNullable<typeof position> => position !== undefined);
    if (points.length === 0) {
      return;
    }
    interacted.current = true;
    const minX = Math.min(...points.map((p) => p.x - p.r)) - 90;
    const maxX = Math.max(...points.map((p) => p.x + p.r)) + 90;
    const minY = Math.min(...points.map((p) => p.y - p.r)) - 60;
    const maxY = Math.max(...points.map((p) => p.y + p.r)) + 60;
    const k = clamp(Math.min(width / (maxX - minX), height / (maxY - minY)), MIN_ZOOM, 2.5);
    setTransform({
      k,
      x: width / 2 - ((minX + maxX) / 2) * k,
      y: height / 2 - ((minY + maxY) / 2) * k,
    });
  }, [matches, layout, width, height]);

  // Follow the selection: a team fills the map with its cluster, anything else is zoomed in on.
  useEffect(() => {
    const position = selectedId ? layout.positions.get(selectedId) : undefined;
    if (!position || focusKey === undefined) {
      return;
    }
    interacted.current = true;
    const cluster = layout.clusters.find((candidate) => candidate.id === selectedId);
    setTransform((current) => {
      const k = cluster
        ? clamp(height / (cluster.r * 2.3), 0.4, 3)
        : Math.max(current?.k ?? 1, 2.2);
      const x = cluster?.x ?? position.x;
      const y = cluster?.y ?? position.y;
      return { k, x: width / 2 - x * k, y: height / 2 - y * k };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const zoomAt = useCallback((factor: number, px: number, py: number) => {
    interacted.current = true;
    setTransform((current) => {
      if (!current) {
        return current;
      }
      const k = clamp(current.k * factor, MIN_ZOOM, MAX_ZOOM);
      const ratio = k / current.k;
      return { k, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
    });
  }, []);

  // React registers wheel listeners as passive, so the page would scroll as well as the map zoom.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const focusId = hoverId ?? selectedId;
  const focusSet = useMemo(() => {
    if (!focusId) {
      return undefined;
    }
    return new Set([focusId, ...(graph.neighbours.get(focusId) ?? [])]);
  }, [focusId, graph]);

  const isDimmed = (id: string) =>
    (focusSet !== undefined && !focusSet.has(id)) ||
    (focusSet === undefined && matches !== undefined && !matches.has(id));

  const t = transform ?? { x: 0, y: 0, k: 1 };
  const labelSize = 11 / t.k;
  const textHalo = css`
    paint-order: stroke;
    stroke: ${euiTheme.colors.backgroundBasePlain};
    stroke-width: ${3 / t.k}px;
    stroke-linejoin: round;
    pointer-events: none;
  `;

  const visibleNodes = graph.nodes.filter((node) => !hidden.has(node.id));
  const teamOf = (clusterId: string) => graph.byId.get(clusterId);

  // While searching, only the matches (and what you point at) are named, so they stand out.
  const showLabel = (node: KnowledgeNode) =>
    node.id === focusId ||
    ((focusSet?.size ?? 0) <= MAX_NEIGHBOUR_LABELS && (focusSet?.has(node.id) ?? false)) ||
    (matches ? matches.has(node.id) : node.kind === 'team' || t.k >= LABEL_ZOOM);

  return (
    <div
      ref={containerRef}
      className={css`
        position: relative;
        height: ${height}px;
        border-radius: ${euiTheme.border.radius.medium};
        overflow: hidden;
        background: radial-gradient(
          circle at 50% 45%,
          ${euiTheme.colors.backgroundBasePlain} 0%,
          ${euiTheme.colors.backgroundBaseSubdued} 100%
        );
        cursor: ${drag.current ? 'grabbing' : 'grab'};
        user-select: none;
      `}
      data-test-subj="nightshiftKnowledgeMap"
    >
      <svg
        ref={svgRef}
        width="100%"
        height={height}
        role="img"
        aria-label={i18n.translate('xpack.nightshift.knowledge.map.ariaLabel', {
          defaultMessage: 'Knowledge map',
        })}
        onPointerDown={(event) => {
          drag.current = { x: event.clientX, y: event.clientY, moved: false };
          (event.target as Element).setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start) {
            return;
          }
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          if (!start.moved && Math.hypot(dx, dy) < 3) {
            return;
          }
          start.moved = true;
          interacted.current = true;
          drag.current = { x: event.clientX, y: event.clientY, moved: true };
          setTransform(
            (current) => current && { ...current, x: current.x + dx, y: current.y + dy }
          );
        }}
        onPointerUp={(event) => {
          const start = drag.current;
          drag.current = undefined;
          if (start?.moved) {
            return;
          }
          const id = (event.target as Element)
            .closest?.('[data-node-id]')
            ?.getAttribute('data-node-id');
          onSelect(id ?? undefined);
        }}
      >
        <defs>
          {Object.entries(colors).map(([kind, color]) => (
            <radialGradient key={kind} id={`nightshift-halo-${kind}`}>
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="70%" stopColor={color} stopOpacity={0.08} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </radialGradient>
          ))}
        </defs>
        <g transform={`translate(${t.x},${t.y}) scale(${t.k})`}>
          {layout.clusters.map((cluster) => {
            const hub = teamOf(cluster.id);
            const unowned = cluster.id === UNOWNED_CLUSTER;
            return (
              <g key={cluster.id} opacity={focusSet && !focusSet.has(cluster.id) ? 0.4 : 1}>
                <circle
                  cx={cluster.x}
                  cy={cluster.y}
                  r={cluster.r}
                  fill={`url(#nightshift-halo-${hub?.kind ?? 'service'})`}
                  stroke={unowned ? euiTheme.colors.borderBaseSubdued : 'none'}
                  strokeDasharray={unowned ? `${6 / t.k} ${6 / t.k}` : undefined}
                  strokeWidth={1 / t.k}
                />
                {!hub && (
                  <text
                    x={cluster.x}
                    y={cluster.y - cluster.r - 6 / t.k}
                    textAnchor="middle"
                    fontSize={12 / t.k}
                    fontWeight={600}
                    fill={euiTheme.colors.textSubdued}
                    className={textHalo}
                  >
                    {unowned
                      ? i18n.translate('xpack.nightshift.knowledge.map.unowned', {
                          defaultMessage: 'No owner',
                        })
                      : i18n.translate('xpack.nightshift.knowledge.map.otherKnowledge', {
                          defaultMessage: 'Other knowledge',
                        })}
                  </text>
                )}
              </g>
            );
          })}
          <g>
            {graph.edges.map((edge) => {
              if (hidden.has(edge.source) || hidden.has(edge.target)) {
                return null;
              }
              const a = layout.positions.get(edge.source);
              const b = layout.positions.get(edge.target);
              if (!a || !b) {
                return null;
              }
              const lit =
                focusId !== undefined && (edge.source === focusId || edge.target === focusId);
              return (
                <line
                  key={edge.id}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={lit ? euiTheme.colors.primary : euiTheme.colors.borderBasePlain}
                  strokeOpacity={lit ? 0.9 : focusSet ? 0.06 : 0.22}
                  strokeWidth={(lit ? 1.6 : 0.8) / t.k}
                  strokeDasharray={
                    edge.certainty === 'unconfirmed' ? `${3 / t.k} ${3 / t.k}` : undefined
                  }
                />
              );
            })}
          </g>
          <g>
            {visibleNodes.map((node) => {
              const position = layout.positions.get(node.id);
              if (!position) {
                return null;
              }
              const color = colors[node.kind];
              const confirmed = node.certainty === 'confirmed';
              const unconfirmed = node.certainty === 'unconfirmed';
              const isRound = node.kind === 'team' || node.kind === 'service';
              const shape = {
                fill: color,
                fillOpacity: confirmed
                  ? 0.95
                  : unconfirmed
                    ? node.kind === 'team'
                      ? 0.7
                      : 0.4
                    : 0.7,
                stroke: unconfirmed ? color : euiTheme.colors.backgroundBasePlain,
                strokeWidth: (unconfirmed ? 1.2 : 1.5) / t.k,
                // Dashes on a dot a few pixels wide read as noise, so only big nodes get them.
                strokeDasharray:
                  !unconfirmed || position.r * t.k < 7 ? undefined : `${3 / t.k} ${2 / t.k}`,
                strokeOpacity: unconfirmed ? 0.9 : 1,
              };
              const dimmed = isDimmed(node.id);
              const selected = node.id === selectedId;
              return (
                <g
                  key={node.id}
                  data-node-id={node.id}
                  data-test-subj={`nightshiftKnowledgeMapNode-${node.id}`}
                  opacity={dimmed ? (matches && !focusSet ? 0.08 : 0.18) : 1}
                  className={css`
                    cursor: pointer;
                    transition: opacity 150ms;
                  `}
                  onPointerEnter={() => setHoverId(node.id)}
                  onPointerLeave={() => setHoverId(undefined)}
                >
                  <title>{node.label}</title>
                  {selected && (
                    <circle
                      cx={position.x}
                      cy={position.y}
                      r={position.r + 3 / t.k}
                      fill="none"
                      stroke={color}
                      className={css`
                        animation: ${pulse} 1.8s ease-out infinite;
                      `}
                    />
                  )}
                  {matches?.has(node.id) && !selected && (
                    <circle
                      cx={position.x}
                      cy={position.y}
                      r={position.r + 3 / t.k}
                      fill="none"
                      stroke={euiTheme.colors.warning}
                      strokeWidth={2 / t.k}
                    />
                  )}
                  {isRound ? (
                    <circle cx={position.x} cy={position.y} r={position.r} {...shape} />
                  ) : (
                    // Memories, trees and wiki pages are diamonds, so they read apart from services.
                    <polygon
                      points={[
                        [position.x, position.y - position.r * 1.25],
                        [position.x + position.r * 1.25, position.y],
                        [position.x, position.y + position.r * 1.25],
                        [position.x - position.r * 1.25, position.y],
                      ]
                        .map((point) => point.join(','))
                        .join(' ')}
                      {...shape}
                    />
                  )}
                  {node.kind === 'team' && confirmed && (
                    <circle
                      cx={position.x}
                      cy={position.y}
                      r={position.r * 0.35}
                      fill={euiTheme.colors.backgroundBasePlain}
                    />
                  )}
                  {showLabel(node) && (
                    <text
                      x={position.x}
                      y={position.y + position.r + labelSize * 1.15}
                      textAnchor="middle"
                      fontSize={node.kind === 'team' ? labelSize * 1.15 : labelSize}
                      fontWeight={node.kind === 'team' ? 700 : 400}
                      fill={euiTheme.colors.textParagraph}
                      className={textHalo}
                    >
                      {node.label.length > 32 ? `${node.label.slice(0, 31)}…` : node.label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </g>
      </svg>
      <EuiPanel
        paddingSize="xs"
        hasShadow
        className={css`
          position: absolute;
          left: ${euiTheme.size.m};
          bottom: ${euiTheme.size.m};
          display: flex;
          flex-direction: column;
          gap: 2px;
        `}
      >
        <EuiButtonIcon
          iconType="plus"
          aria-label={i18n.translate('xpack.nightshift.knowledge.map.zoomIn', {
            defaultMessage: 'Zoom in',
          })}
          onClick={() => zoomAt(1.4, width / 2, height / 2)}
          data-test-subj="nightshiftKnowledgeMapZoomIn"
        />
        <EuiButtonIcon
          iconType="minus"
          aria-label={i18n.translate('xpack.nightshift.knowledge.map.zoomOut', {
            defaultMessage: 'Zoom out',
          })}
          onClick={() => zoomAt(1 / 1.4, width / 2, height / 2)}
        />
        <EuiButtonIcon
          iconType="fullScreen"
          aria-label={i18n.translate('xpack.nightshift.knowledge.map.fit', {
            defaultMessage: 'Fit to screen',
          })}
          onClick={fit}
          data-test-subj="nightshiftKnowledgeMapFit"
        />
      </EuiPanel>
      <LegendCard />
    </div>
  );
}

/** How to read certainty on the map: solid is confirmed, faded and dashed is not yet. */
const LegendCard = () => {
  const { euiTheme } = useEuiTheme();
  const color = euiTheme.colors.textSubdued;
  return (
    <EuiPanel
      paddingSize="s"
      hasShadow
      className={css`
        position: absolute;
        right: ${euiTheme.size.m};
        bottom: ${euiTheme.size.m};
      `}
    >
      <EuiText size="xs" color="subdued">
        <svg width={12} height={12} aria-hidden>
          <circle cx={6} cy={6} r={5} fill={color} />
        </svg>{' '}
        {i18n.translate('xpack.nightshift.knowledge.map.legendConfirmed', {
          defaultMessage: 'Confirmed',
        })}
        {'   '}
        <svg width={12} height={12} aria-hidden>
          <circle
            cx={6}
            cy={6}
            r={5}
            fill={color}
            fillOpacity={0.3}
            stroke={color}
            strokeDasharray="2 1.5"
          />
        </svg>{' '}
        {i18n.translate('xpack.nightshift.knowledge.map.legendUnconfirmed', {
          defaultMessage: 'Not confirmed',
        })}
        {'   '}
        <svg width={12} height={12} aria-hidden>
          <circle cx={6} cy={6} r={5} fill={color} fillOpacity={0.7} />
        </svg>{' '}
        {i18n.translate('xpack.nightshift.knowledge.map.legendLearned', {
          defaultMessage: 'Learned',
        })}
      </EuiText>
    </EuiPanel>
  );
};
