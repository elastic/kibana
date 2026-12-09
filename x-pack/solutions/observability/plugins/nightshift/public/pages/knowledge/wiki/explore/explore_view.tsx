/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EuiIcon, EuiPanel, EuiText, useEuiTheme, type IconType } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { KnowledgeGraph, KnowledgeNode, KnowledgeNodeKind } from '../knowledge_graph';
import { useKindColors } from '../kind_style';
import { getKindLabel } from '../kind_labels';
import { PopoverSelect } from '../../popover_select';
import {
  bubblesKey,
  deriveBubbles,
  layoutBubbles,
  prefersReducedMotion,
  shouldFlourish,
  type ArrivalClock,
  type ExploreLayout,
  type BubbleGrouping,
  type PlacedBubble,
  type Point,
} from './explore_model';
import { withAlpha, type SourceBadge } from './explore_draw';
import { ExploreCanvas, type ExploreCanvasHandle } from './explore_canvas';
import { useFullScreen } from './explore_full_screen';
import {
  KindRail,
  SourceLogo,
  SourcesStrip,
  TitleChip,
  type KindRow,
  type SourceStatus,
} from './explore_chrome';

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
  /** Still finding things: a spinner on the title chip. */
  busy?: boolean;
  /** Everything is in: a green check on the title chip. */
  done?: boolean;
  /** The real counts per type (a scan's own), when the graph holds fewer than were found. */
  kindCounts?: Partial<Record<KnowledgeNodeKind, number>>;
  kindLabel?: (kind: KnowledgeNodeKind) => string;
  grouping?: BubbleGrouping;
  /** When each node arrived: they sparkle and say their name. */
  clock?: ArrivalClock;
  colorOf?: (node: KnowledgeNode) => string;
  stateColor?: (node: KnowledgeNode) => string | undefined;
  /** A thin ring around a dot: a second source found it too. */
  ringOf?: (node: KnowledgeNode) => string | undefined;
  sourceInfo: (source: string) => SourceInfo;
  /** The connected sources and how their scans are doing, shown on the title chip. */
  sources?: SourceStatus[];
  /** A quiet note in the canvas's corner, e.g. that the map shows only the first part. */
  note?: string;
  /** Under the title chip, e.g. the wiki's Group by and Colour by. */
  controls?: React.ReactNode;
  selectedId?: string;
  /** explore: open the node's entry. */
  onOpen?: (id: string) => void;
  /** onboarding: the small read-only card of a node. */
  renderCard?: (node: KnowledgeNode) => React.ReactNode;
  /** Kept for callers: the layout no longer reorders by arrival, so nothing reads it. */
  arrivalsKey?: unknown;
  /** explore: full screen, held by the page (the URL) so it survives filter changes. */
  fullScreen?: boolean;
  onFullScreenChange?: (fullScreen: boolean) => void;
  /** explore: shown above the canvas in full screen, the same toolbar as the page. */
  toolbar?: React.ReactNode;
}

const KIND_ORDER: KnowledgeNodeKind[] = ['team', 'service', 'alert', 'postmortem', 'topic'];
const NO_KINDS: ReadonlySet<KnowledgeNodeKind> = new Set();

export type OnboardingGroup = 'team' | 'service' | 'type' | 'source';
export const ONBOARDING_GROUPS: OnboardingGroup[] = ['team', 'service', 'type', 'source'];
const ONBOARDING_GROUP_LABELS: Record<OnboardingGroup, string> = {
  team: i18n.translate('xpack.nightshift.knowledge.explore.groupTeam', { defaultMessage: 'Team' }),
  service: i18n.translate('xpack.nightshift.knowledge.explore.groupService', {
    defaultMessage: 'Service',
  }),
  type: i18n.translate('xpack.nightshift.knowledge.explore.groupType', { defaultMessage: 'Type' }),
  source: i18n.translate('xpack.nightshift.knowledge.explore.groupSource', {
    defaultMessage: 'Source',
  }),
};
const SEVERAL_SOURCES = 'several';

/**
 * How onboarding's four groupings sort a node into one group. Every node is one item, so a thing
 * several sources found is placed once (under "Several sources" when grouped by source) and its
 * bubble still shows every source's logo. Team is the map's own grouping (none here).
 */
export const onboardingGroupingOf = (
  group: Exclude<OnboardingGroup, 'team'>,
  graph: Pick<KnowledgeGraph, 'byId'> & Partial<Pick<KnowledgeGraph, 'neighbours'>>,
  kindLabel: (kind: KnowledgeNodeKind) => string,
  sourceLabel: (source: string) => string
): BubbleGrouping => ({
  assign: (node) => {
    if (group === 'type') {
      return node.kind;
    }
    if (group === 'source') {
      const sources = node.sources ?? [];
      return sources.length > 1 ? SEVERAL_SOURCES : (sources[0] ?? 'none');
    }
    // Service: a service is its own group, an entry sits with the service it is about.
    if (node.kind === 'service') {
      return node.id;
    }
    const about = [...(graph.neighbours?.get(node.id) ?? [])]
      .map((id) => graph.byId.get(id))
      .find((other) => other?.kind === 'service');
    return about ? about.id : `kind:${node.kind}`;
  },
  labelOf: (value) => {
    if (group === 'type') {
      return kindLabel(value as KnowledgeNodeKind);
    }
    if (group === 'source') {
      return value === SEVERAL_SOURCES
        ? i18n.translate('xpack.nightshift.knowledge.explore.severalSources', {
            defaultMessage: 'Several sources',
          })
        : value === 'none'
          ? i18n.translate('xpack.nightshift.knowledge.explore.noSource', {
              defaultMessage: 'No source',
            })
          : sourceLabel(value);
    }
    return value.startsWith('kind:')
      ? kindLabel(value.slice('kind:'.length) as KnowledgeNodeKind)
      : (graph.byId.get(value)?.label ?? value);
  },
});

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
      ? i18n.translate('xpack.nightshift.knowledge.explore.notTiedToTeam', {
          defaultMessage: 'Not tied to a team',
        })
      : bubble.kind === 'more'
        ? i18n.translate('xpack.nightshift.knowledge.explore.more', {
            defaultMessage: '+{count} more',
            values: { count: bubble.count },
          })
        : bubble.label;

/** The types found, the scans' own counts where given, in a fixed order. */
export const kindRowsOf = (
  nodes: readonly KnowledgeNode[],
  kindCounts: Partial<Record<KnowledgeNodeKind, number>> | undefined,
  labelOf: (kind: KnowledgeNodeKind) => string,
  colors: Record<KnowledgeNodeKind, string>
): KindRow[] => {
  const counts = new Map<KnowledgeNodeKind, number>();
  for (const node of nodes) {
    counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
  }
  for (const [kind, count] of Object.entries(kindCounts ?? {})) {
    const key = kind as KnowledgeNodeKind;
    counts.set(key, Math.max(count ?? 0, counts.get(key) ?? 0));
  }
  return [...counts]
    .filter(([, count]) => count > 0)
    .sort(
      ([a, ca], [b, cb]) =>
        (KIND_ORDER.indexOf(a) + 1 || 99) - (KIND_ORDER.indexOf(b) + 1 || 99) || cb - ca
    )
    .map(([kind, count]) => ({ kind, count, label: labelOf(kind), color: colors[kind] }));
};

/**
 * Explore: everything as team bubbles that open into named chips as you zoom, the canvas front
 * and centre. A title chip with what was found, a slim rail of types to highlight, and the zoom
 * buttons float on it. The wiki shows it as a third view; onboarding embeds it read-only, fed live
 * by the scans.
 */
export const ExploreView = ({
  mode,
  graph,
  height,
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
  sources,
  note,
  controls,
  selectedId,
  onOpen,
  renderCard,
  fullScreen = false,
  onFullScreenChange,
  toolbar,
}: ExploreViewProps) => {
  const { euiTheme } = useEuiTheme();
  const kindColors = useKindColors();
  const canvas = useRef<ExploreCanvasHandle>(null);
  const showcase = mode === 'onboarding';
  const [reducedMotion] = useState(prefersReducedMotion);
  // The finish flourish: once, when the scans go from busy to all done.
  const wasBusy = useRef(Boolean(busy));
  const flourished = useRef(false);
  useEffect(() => {
    if (
      showcase &&
      shouldFlourish(wasBusy.current, Boolean(done), flourished.current, reducedMotion)
    ) {
      flourished.current = true;
      canvas.current?.flourish();
    }
    wasBusy.current = wasBusy.current || Boolean(busy);
  }, [showcase, busy, done, reducedMotion]);
  // The onboarding showcase holds its own full-screen state: it has no URL to keep it in.
  const [showcaseFull, setShowcaseFull] = useState(false);
  const full = useFullScreen(
    showcase ? showcaseFull : mode === 'explore' && fullScreen,
    showcase ? setShowcaseFull : onFullScreenChange
  );
  const [selected, setSelected] = useState<ReadonlySet<KnowledgeNodeKind>>(NO_KINDS);
  const [card, setCard] = useState<{ id: string; at: Point }>();

  // Onboarding's own Group by, in full screen only: four ways to regroup what the scans found.
  const [groupKey, setGroupKey] = useState<OnboardingGroup>('team');
  const onboardingGrouping = useMemo(
    () =>
      showcase && full.active && groupKey !== 'team'
        ? onboardingGroupingOf(groupKey, graph, kindLabel, (source) => sourceInfo(source).label)
        : undefined,
    // The labels only name groups; a new source colour must not regroup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showcase, full.active, groupKey, graph, kindLabel]
  );
  const effectiveGrouping = grouping ?? onboardingGrouping;
  // Picked kinds are all that is drawn; the bubbles pack again around them (and ease there). The
  // layout is stable: bubbles and members keep their places as things arrive, and when nothing
  // about the bubbles changed the same layout object is kept, so nothing downstream recomputes.
  const lastLayout = useRef<{ key: string; layout: ExploreLayout }>();
  const layout = useMemo(() => {
    const bubbles = deriveBubbles(graph, {
      grouping: effectiveGrouping,
      show: selected.size > 0 ? (node) => selected.has(node.kind) : undefined,
    });
    const key = bubblesKey(bubbles);
    if (lastLayout.current?.key === key) {
      return lastLayout.current.layout;
    }
    const next = layoutBubbles(bubbles, lastLayout.current?.layout);
    lastLayout.current = { key, layout: next };
    return next;
  }, [graph, effectiveGrouping, selected]);
  const colorOf = useCallback(
    (node: KnowledgeNode) => colorOfProp?.(node) ?? kindColors[node.kind] ?? kindColors.topic,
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

  // Picking or dropping a kind frames what is left, easing there.
  const lastSelected = useRef(selected);
  useEffect(() => {
    if (lastSelected.current !== selected) {
      lastSelected.current = selected;
      canvas.current?.fit();
    }
  }, [selected, layout]);

  // Regrouping frames the new picture, easing there (the dots tween to their new places).
  const lastGroupKey = useRef(groupKey);
  useEffect(() => {
    if (lastGroupKey.current !== groupKey) {
      lastGroupKey.current = groupKey;
      canvas.current?.fit();
    }
  }, [groupKey, layout]);

  const kinds = useMemo(
    () => kindRowsOf(graph.nodes, kindCounts, kindLabel, kindColors),
    [graph, kindCounts, kindLabel, kindColors]
  );
  const total = kinds.reduce((sum, { count }) => sum + count, 0);
  const cardNode = card ? graph.byId.get(card.id) : undefined;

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
        {/* Every source that found it: one thing, however many sources know it. */}
        {bubble.sources.slice(0, 5).map((source) => {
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
                color: ${euiTheme.colors.textInverse};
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

  const body = (
    <div data-test-subj="nightshiftExploreView" data-mode={mode}>
      <ExploreCanvas
        ref={canvas}
        layout={layout}
        byId={graph.byId}
        edges={graph.edges}
        height={full.active ? full.canvasHeight : height}
        controls={showcase ? 'fit' : 'full'}
        extraControls={
          showcase || (mode === 'explore' && onFullScreenChange) ? full.button : undefined
        }
        autoCamera={showcase}
        ambient={showcase && !reducedMotion}
        showcase={showcase}
        colorOf={colorOf}
        bubbleColorOf={bubbleColorOf}
        sourceBadge={sourceBadge}
        stateColor={stateColor}
        ringOf={ringOf}
        selectedId={selectedId ?? card?.id}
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
          <div
            className={css`
              display: flex;
              flex-wrap: wrap;
              align-items: center;
              gap: ${euiTheme.size.s};
            `}
          >
            <TitleChip total={total} busy={busy} done={done} />
            {showcase && full.active ? (
              <EuiPanel paddingSize="xs" hasShadow data-test-subj="nightshiftExploreControls">
                <PopoverSelect<OnboardingGroup>
                  label={i18n.translate('xpack.nightshift.knowledge.explore.groupBy', {
                    defaultMessage: 'Group by',
                  })}
                  options={ONBOARDING_GROUPS.map((value) => ({
                    value,
                    label: ONBOARDING_GROUP_LABELS[value],
                  }))}
                  value={groupKey}
                  onChange={setGroupKey}
                  testSubject="nightshiftExploreOnboardingGroupBy"
                />
              </EuiPanel>
            ) : null}
            {mode === 'explore' && controls ? (
              <EuiPanel paddingSize="xs" hasShadow data-test-subj="nightshiftExploreControls">
                {controls}
              </EuiPanel>
            ) : null}
          </div>
        }
        overlay={
          <>
            {kinds.length > 0 ? (
              <KindRail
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
              />
            ) : null}
            {showcase && sources && sources.length > 0 ? (
              <SourcesStrip sources={sources} note={note} />
            ) : null}
            {!showcase && note ? (
              <EuiText
                size="xs"
                color="subdued"
                data-test-subj="nightshiftExploreNote"
                className={css`
                  position: absolute;
                  left: 64px;
                  bottom: ${euiTheme.size.m};
                  pointer-events: none;
                `}
              >
                {note}
              </EuiText>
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
  );
  return full.render(body, toolbar);
};
