/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPanel,
  EuiText,
  useEuiTheme,
  useIsWithinMaxBreakpoint,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { KnowledgeGraph, KnowledgeNode, KnowledgeNodeKind } from '../knowledge_graph';
import { KIND_ICONS, useKindColors } from '../kind_style';
import { getKindLabel } from '../kind_labels';
import {
  biggestBubbleFor,
  deriveBubbles,
  layoutBubbles,
  recencyOf,
  recentOfKinds,
  tickerOf,
  type ArrivalClock,
  type BubbleGrouping,
  type PlacedBubble,
  type Point,
} from './explore_model';
import { withAlpha, type SourceBadge } from './explore_draw';
import { ExploreCanvas, type ExploreCanvasHandle } from './explore_canvas';
import { ExploreRail, SourceLogo, type KindRow } from './explore_rail';

export interface SourceInfo {
  label: string;
  icon?: IconType;
  badge: SourceBadge;
}

export interface ExploreViewProps {
  /**
   * explore: the wiki's view; a click opens the entry's flyout. onboarding: read-only; a click
   * shows a small card and nothing else.
   */
  mode: 'explore' | 'onboarding';
  graph: KnowledgeGraph;
  height: number;
  title: string;
  /** Still finding things: a spinner on the title card. */
  busy?: boolean;
  /** Everything is in: a green check on the title card. */
  done?: boolean;
  /** The real counts per type (a scan's own), when the graph holds fewer than were found. */
  kindCounts?: Partial<Record<KnowledgeNodeKind, number>>;
  kindLabel?: (kind: KnowledgeNodeKind) => string;
  grouping?: BubbleGrouping;
  /** When each node arrived: they sparkle, say their name and fill the Just found list. */
  clock?: ArrivalClock;
  colorOf?: (node: KnowledgeNode) => string;
  stateColor?: (node: KnowledgeNode) => string | undefined;
  /** A thin ring around a dot: the second source that found it. */
  ringOf?: (node: KnowledgeNode) => string | undefined;
  sourceInfo: (source: string) => SourceInfo;
  /** The sources' rows under the types in the rail. */
  sourceRows?: React.ReactNode;
  /** Under the title card, e.g. the wiki's Group by and Colour by. */
  controls?: React.ReactNode;
  selectedId?: string;
  /** explore: open the node's entry. */
  onOpen?: (id: string) => void;
  /** onboarding: the small read-only card of a node. */
  renderCard?: (node: KnowledgeNode) => React.ReactNode;
  /** Changes when the clock gains arrivals, so the ticker is read again. */
  arrivalsKey?: unknown;
}

const KIND_ORDER: KnowledgeNodeKind[] = ['team', 'service', 'alert', 'postmortem', 'topic'];
const NO_KINDS: ReadonlySet<KnowledgeNodeKind> = new Set();

/** "just now", "12s ago", "3m ago". */
export const agoText = (at: number, now: number): string => {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  return seconds < 10
    ? i18n.translate('xpack.nightshift.knowledge.explore.justNow', { defaultMessage: 'just now' })
    : seconds < 60
      ? i18n.translate('xpack.nightshift.knowledge.explore.secondsAgo', {
          defaultMessage: '{seconds}s ago',
          values: { seconds },
        })
      : i18n.translate('xpack.nightshift.knowledge.explore.minutesAgo', {
          defaultMessage: '{minutes}m ago',
          values: { minutes: Math.round(seconds / 60) },
        });
};

/** What a bubble's caption says under its name. */
export const bubbleCountText = (bubble: Pick<PlacedBubble, 'count' | 'countOf'>): string =>
  bubble.countOf === 'services'
    ? i18n.translate('xpack.nightshift.knowledge.explore.bubbleServices', {
        defaultMessage: '{count, plural, one {# service} other {# services}}',
        values: { count: bubble.count },
      })
    : bubble.countOf === 'teams'
      ? i18n.translate('xpack.nightshift.knowledge.explore.bubbleTeams', {
          defaultMessage: '{count, plural, one {# team} other {# teams}}',
          values: { count: bubble.count },
        })
      : i18n.translate('xpack.nightshift.knowledge.explore.bubbleEntries', {
          defaultMessage: '{count, plural, one {# entry} other {# entries}}',
          values: { count: bubble.count },
        });

/** A bubble's name: the team, or what the special bubbles hold. */
export const bubbleTitle = (bubble: Pick<PlacedBubble, 'kind' | 'label' | 'count'>): string =>
  bubble.kind === 'unowned'
    ? i18n.translate('xpack.nightshift.knowledge.explore.noOwner', {
        defaultMessage: 'No owner yet',
      })
    : bubble.kind === 'knowledge'
      ? i18n.translate('xpack.nightshift.knowledge.explore.knowledge', {
          defaultMessage: 'Knowledge',
        })
      : bubble.kind === 'more'
        ? i18n.translate('xpack.nightshift.knowledge.explore.more', {
            defaultMessage: '+{count} more',
            values: { count: bubble.count },
          })
        : bubble.label;

/**
 * Explore: everything the wiki knows as team bubbles that open into named chips as you zoom, with
 * a rail of the types (click to highlight) and what was just found. The wiki shows it as a third
 * view; onboarding embeds it read-only, fed live by the scans.
 */
export const ExploreView = ({
  mode,
  graph,
  height,
  title,
  busy,
  done,
  kindCounts,
  kindLabel = getKindLabel,
  grouping,
  clock,
  colorOf: colorOfProp,
  stateColor,
  ringOf,
  sourceInfo,
  sourceRows,
  controls,
  selectedId,
  onOpen,
  renderCard,
  arrivalsKey,
}: ExploreViewProps) => {
  const { euiTheme } = useEuiTheme();
  const kindColors = useKindColors();
  const narrow = useIsWithinMaxBreakpoint('m');
  const canvas = useRef<ExploreCanvasHandle>(null);
  const [selected, setSelected] = useState<ReadonlySet<KnowledgeNodeKind>>(NO_KINDS);
  const [pulseId, setPulseId] = useState<string>();
  const [card, setCard] = useState<{ id: string; at: Point }>();
  const [now, setNow] = useState(() => performance.now());

  const recency = useMemo(
    () => (clock ? recencyOf(clock.arrivals()) : undefined),
    // The clock is mutable: a new arrivals key means new arrivals.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clock, arrivalsKey, graph]
  );
  const layout = useMemo(
    () => layoutBubbles(deriveBubbles(graph, { grouping, recency })),
    [graph, grouping, recency]
  );
  const colorOf = useCallback(
    (node: KnowledgeNode) => colorOfProp?.(node) ?? kindColors[node.kind],
    [colorOfProp, kindColors]
  );
  const bubbleColorOf = useCallback(
    (bubble: PlacedBubble) =>
      bubble.kind === 'team'
        ? kindColors.team
        : bubble.kind === 'unowned'
          ? euiTheme.colors.vis.euiColorVis6
          : bubble.kind === 'knowledge'
            ? kindColors.topic
            : bubble.kind === 'more'
              ? euiTheme.colors.vis.euiColorVis7
              : kindColors.service,
    [kindColors, euiTheme]
  );
  const sourceBadge = useCallback((source: string) => sourceInfo(source).badge, [sourceInfo]);

  // Highlighted: every node of the selected types.
  const highlight = useMemo(
    () =>
      selected.size === 0
        ? undefined
        : new Set(graph.nodes.filter((node) => selected.has(node.kind)).map((node) => node.id)),
    [graph, selected]
  );
  // Picking a type moves gently to the bubble that holds most of it; clearing fits everything.
  const lastSelected = useRef(selected);
  useEffect(() => {
    if (lastSelected.current === selected) {
      return;
    }
    lastSelected.current = selected;
    const best = highlight ? biggestBubbleFor(layout, highlight) : undefined;
    if (best) {
      canvas.current?.frameBubble(best.id);
    } else {
      canvas.current?.fit();
    }
  }, [selected, highlight, layout]);

  const kinds: KindRow[] = useMemo(() => {
    const counts = new Map<KnowledgeNodeKind, number>();
    for (const node of graph.nodes) {
      counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
    }
    for (const [kind, count] of Object.entries(kindCounts ?? {})) {
      counts.set(
        kind as KnowledgeNodeKind,
        Math.max(count ?? 0, counts.get(kind as KnowledgeNodeKind) ?? 0)
      );
    }
    return [...counts]
      .filter(([, count]) => count > 0)
      .sort(
        ([a, ca], [b, cb]) =>
          (KIND_ORDER.indexOf(a) + 1 || 99) - (KIND_ORDER.indexOf(b) + 1 || 99) || cb - ca
      )
      .map(([kind, count]) => ({ kind, count, label: kindLabel(kind), color: kindColors[kind] }));
  }, [graph, kindCounts, kindLabel, kindColors]);
  const total = kinds.reduce((sum, { count }) => sum + count, 0);

  // The ticker and "just now" need the time to move while things arrive.
  const live = Boolean(clock) && (busy || (clock?.isActive(performance.now()) ?? false));
  useEffect(() => {
    if (!clock) {
      return;
    }
    setNow(performance.now());
    if (!live) {
      return;
    }
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [clock, live, arrivalsKey]);
  const ticker = useMemo(
    () => (clock ? tickerOf(clock.arrivals(), graph.byId, now) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clock, graph, now, arrivalsKey]
  );

  const sourcesOfNode = useCallback(
    (node: KnowledgeNode) =>
      (node.sources ?? []).map((source) => {
        const info = sourceInfo(source);
        return { label: info.label, icon: info.icon };
      }),
    [sourceInfo]
  );
  const showNode = (id: string) => {
    if (mode === 'explore') {
      onOpen?.(id);
      return;
    }
    // Onboarding only points at it.
    setPulseId(id);
  };
  const pulseTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    clearTimeout(pulseTimer.current);
    if (pulseId && mode === 'onboarding') {
      pulseTimer.current = setTimeout(() => setPulseId(undefined), 3000);
    }
    return () => clearTimeout(pulseTimer.current);
  }, [pulseId, mode]);

  const cardNode = card ? graph.byId.get(card.id) : undefined;
  const titleCard = (
    <EuiPanel
      paddingSize="s"
      hasShadow
      data-test-subj="nightshiftExploreTitleCard"
      className={css`
        min-inline-size: 200px;
      `}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          {busy ? (
            <EuiLoadingSpinner size="m" data-test-subj="nightshiftExploreBusy" />
          ) : done ? (
            <EuiIcon
              type="checkCircleFill"
              color="success"
              title={i18n.translate('xpack.nightshift.knowledge.explore.allDone', {
                defaultMessage: 'Everything is in',
              })}
              data-test-subj="nightshiftExploreDone"
            />
          ) : (
            <EuiIcon type="sparkles" color="primary" aria-hidden />
          )}
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s">
            <strong>{title}</strong>
          </EuiText>
          <EuiText size="xs" color="subdued" data-test-subj="nightshiftExploreTitleCount">
            {i18n.translate('xpack.nightshift.knowledge.explore.titleCount', {
              defaultMessage: '{total} found · {kinds, plural, one {# kind} other {# kinds}}',
              values: { total: total.toLocaleString(), kinds: kinds.length },
            })}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
  const selectedCount = kinds
    .filter(({ kind }) => selected.has(kind))
    .reduce((sum, { count }) => sum + count, 0);

  const renderCaption = (bubble: PlacedBubble) => (
    <div
      className={css`
        padding: 4px 10px;
        border-radius: 12px;
        background: ${withAlpha(euiTheme.colors.backgroundBasePlain, 0.85)};
        box-shadow: 0 1px 6px rgba(0, 0, 0, 0.12);
        text-align: center;
        line-height: 1.2;
      `}
    >
      <div
        className={css`
          font-size: 13px;
          font-weight: ${euiTheme.font.weight.bold};
          color: ${euiTheme.colors.textHeading};
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        `}
      >
        {bubble.kind === 'team' ? (
          <EuiIcon
            type="users"
            size="s"
            color={kindColors.team}
            aria-hidden
            css={{ marginInlineEnd: 4 }}
          />
        ) : null}
        {bubbleTitle(bubble)}
      </div>
      <div
        className={css`
          font-size: 12px;
          color: ${euiTheme.colors.textSubdued};
          display: flex;
          gap: 4px;
          align-items: center;
          justify-content: center;
        `}
      >
        {bubbleCountText(bubble)}
        {bubble.sources.slice(0, 3).map((source) => {
          const info = sourceInfo(source);
          return info.icon ? (
            <SourceLogo key={source} icon={info.icon} label={info.label} />
          ) : (
            <span
              key={source}
              title={info.label}
              className={css`
                display: inline-block;
                inline-size: 12px;
                block-size: 12px;
                border-radius: 50%;
                background: ${info.badge.color};
                color: #fff;
                font-size: 8px;
                line-height: 12px;
                font-weight: 700;
              `}
            >
              {info.badge.letter}
            </span>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      data-test-subj="nightshiftExploreView"
      data-mode={mode}
      className={css`
        display: flex;
        flex-direction: ${narrow ? 'column' : 'row'};
        gap: ${euiTheme.size.s};
        align-items: stretch;
      `}
    >
      <div
        className={css`
          flex: 1 1 auto;
          min-inline-size: 0;
          position: relative;
        `}
      >
        <ExploreCanvas
          ref={canvas}
          layout={layout}
          byId={graph.byId}
          edges={graph.edges}
          height={height}
          colorOf={colorOf}
          bubbleColorOf={bubbleColorOf}
          sourceBadge={sourceBadge}
          stateColor={stateColor}
          ringOf={ringOf}
          highlight={highlight}
          selectedId={selectedId ?? card?.id}
          pulseId={pulseId}
          clock={clock}
          renderCaption={renderCaption}
          onNodeClick={(id, at) => {
            if (mode === 'explore') {
              onOpen?.(id);
            } else {
              setCard({ id, at });
            }
          }}
          onBackgroundClick={() => setCard(undefined)}
          topLeft={
            <>
              {titleCard}
              {controls ? (
                <EuiPanel paddingSize="xs" hasShadow>
                  {controls}
                </EuiPanel>
              ) : null}
            </>
          }
          overlay={
            <>
              {selected.size > 0 ? (
                <EuiPanel
                  paddingSize="s"
                  hasShadow
                  data-test-subj="nightshiftExploreSelectionCard"
                  className={css`
                    position: absolute;
                    right: ${euiTheme.size.m};
                    bottom: ${euiTheme.size.m};
                    z-index: 2;
                  `}
                >
                  <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
                    {kinds
                      .filter(({ kind }) => selected.has(kind))
                      .map(({ kind, label, color }) => (
                        <EuiFlexItem grow={false} key={kind}>
                          <EuiBadge color={color} iconType={KIND_ICONS[kind]}>
                            {label}
                          </EuiBadge>
                        </EuiFlexItem>
                      ))}
                  </EuiFlexGroup>
                  <EuiText size="m">
                    <strong>{selectedCount.toLocaleString()}</strong>
                  </EuiText>
                  <EuiText size="xs" color="subdued">
                    {i18n.translate('xpack.nightshift.knowledge.explore.ofTotal', {
                      defaultMessage: 'of {total} found',
                      values: { total: total.toLocaleString() },
                    })}
                  </EuiText>
                </EuiPanel>
              ) : null}
              {mode === 'onboarding' && card && cardNode && renderCard ? (
                <div
                  role="dialog"
                  aria-label={cardNode.label}
                  data-test-subj="nightshiftExploreNodeCard"
                  className={css`
                    position: absolute;
                    z-index: 3;
                    left: ${Math.max(8, card.at.x - 130)}px;
                    top: ${card.at.y + 14}px;
                    inline-size: 260px;
                    padding: ${euiTheme.size.s} ${euiTheme.size.m};
                    background: ${euiTheme.colors.backgroundBasePlain};
                    border: ${euiTheme.border.thin};
                    border-radius: ${euiTheme.border.radius.medium};
                    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
                  `}
                >
                  {renderCard(cardNode)}
                </div>
              ) : null}
            </>
          }
        />
      </div>
      <ExploreRail
        total={total}
        kinds={kinds}
        selected={selected}
        onToggle={(kind) =>
          setSelected((current) => {
            const next = new Set(current);
            if (next.has(kind)) {
              next.delete(kind);
            } else {
              next.add(kind);
            }
            return next;
          })
        }
        onClear={() => setSelected(NO_KINDS)}
        recentOf={(kind) =>
          recentOfKinds(graph.nodes, new Set([kind]), recency).map((node) => {
            const arrival = clock?.arrivals().find(({ id }) => id === node.id);
            return {
              node,
              meta: [
                ...sourcesOfNode(node).map(({ label }) => label),
                ...(arrival ? [agoText(arrival.start, now)] : []),
              ].join(' · '),
            };
          })
        }
        onRowClick={showNode}
        onRowHover={setPulseId}
        ticker={ticker}
        colorOf={colorOf}
        sourceIcons={sourcesOfNode}
        agoOf={(at) => agoText(at, now)}
        sources={sourceRows}
        narrow={narrow}
        height={height}
      />
    </div>
  );
};
