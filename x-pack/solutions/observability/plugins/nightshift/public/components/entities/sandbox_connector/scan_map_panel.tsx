/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiAccordion,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  useIsWithinMinBreakpoint,
  type IconType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useHistory } from 'react-router-dom';
import type { ScanSource } from '@kbn/nightshift-investigations-plugin/common';
import { sourceLabel } from '../../../data/source_scan/scan_summary';
import type {
  KnowledgeGraph,
  KnowledgeNode,
  KnowledgeNodeKind,
} from '../../../pages/knowledge/wiki/knowledge_graph';
import { KIND_ICONS, useKindColors } from '../../../pages/knowledge/wiki/kind_style';
import { getKindLabel, getKindSingularLabel } from '../../../pages/knowledge/wiki/kind_labels';
import { useSourceColors } from '../../../pages/knowledge/wiki/source_colors';
import { ExploreView, type SourceInfo } from '../../../pages/knowledge/wiki/explore/explore_view';
import { SourceLogo } from '../../../pages/knowledge/wiki/explore/explore_chrome';
import {
  ArrivalClock,
  prefersReducedMotion,
} from '../../../pages/knowledge/wiki/explore/explore_model';
import { scanSourceIcon } from './connector_type_icon';
import {
  feedToGraph,
  sourcesOf,
  summarizeFeed,
  type FeedSummary,
  type SourceLegend,
  type SourceState,
} from './scan_feed';
import { useScanFeed } from './use_scan_feed';

/** The map is the hero of the step: tall, and taller on wide screens. */
const MAP_HEIGHT = 440;
const MAP_HEIGHT_WIDE = 520;

/** Collapsed or open, kept for the visit so leaving the step and coming back does not reopen it. */
let panelOpen = true;
export const resetScanMapPanelState = () => {
  panelOpen = true;
};

const stateLabel = (state: SourceState): string =>
  state === 'scanning'
    ? i18n.translate('xpack.nightshift.scanMap.scanning', { defaultMessage: 'scanning' })
    : state === 'failed'
      ? i18n.translate('xpack.nightshift.scanMap.failed', { defaultMessage: 'failed' })
      : i18n.translate('xpack.nightshift.scanMap.done', { defaultMessage: 'done' });

/** "GitHub · scanning · 140 services". */
export const legendText = (legend: SourceLegend): string =>
  [
    sourceLabel(legend.source),
    stateLabel(legend.state),
    legend.services > 0
      ? i18n.translate('xpack.nightshift.scanMap.legendServices', {
          defaultMessage: '{count, plural, one {# service} other {# services}}',
          values: { count: legend.services },
        })
      : legend.teams > 0
        ? i18n.translate('xpack.nightshift.scanMap.legendTeams', {
            defaultMessage: '{count, plural, one {# team} other {# teams}}',
            values: { count: legend.teams },
          })
        : undefined,
  ]
    .filter(Boolean)
    .join(' · ');

/** "3 sources · 54 teams (12 found in more than one) · 520 services · 23 need an owner · 2 still scanning". */
export const summaryText = (summary: FeedSummary): string =>
  [
    i18n.translate('xpack.nightshift.scanMap.summarySources', {
      defaultMessage: '{count, plural, one {# source} other {# sources}}',
      values: { count: summary.sources.length },
    }),
    i18n.translate('xpack.nightshift.scanMap.summaryTeams', {
      defaultMessage:
        '{count, plural, one {# team} other {# teams}}{several, plural, =0 {} other { ({several} found in more than one)}}',
      values: { count: summary.teams, several: summary.teamsInSeveralSources },
    }),
    i18n.translate('xpack.nightshift.scanMap.summaryServices', {
      defaultMessage: '{count, plural, one {# service} other {# services}}',
      values: { count: summary.services },
    }),
    summary.incidents > 0
      ? i18n.translate('xpack.nightshift.scanMap.summaryIncidents', {
          defaultMessage: '{count, plural, one {# incident} other {# incidents}}',
          values: { count: summary.incidents },
        })
      : undefined,
    summary.needOwner > 0
      ? i18n.translate('xpack.nightshift.scanMap.summaryNeedOwner', {
          defaultMessage: '{count} need an owner',
          values: { count: summary.needOwner },
        })
      : undefined,
    summary.scanning > 0
      ? i18n.translate('xpack.nightshift.scanMap.summaryScanning', {
          defaultMessage: '{count} still scanning',
          values: { count: summary.scanning },
        })
      : undefined,
  ]
    .filter(Boolean)
    .join(' · ');

/** The source's own logo, from its connector type. */
export const sourceLogo = (source: string): IconType => scanSourceIcon(source);

/** What onboarding calls each kind the scans find: teams, services, and each wiki type by name. */
export const onboardingKindLabel = (kind: KnowledgeNodeKind, singular = false): string =>
  kind === 'postmortem'
    ? singular
      ? i18n.translate('xpack.nightshift.scanMap.kind.incident', { defaultMessage: 'Incident' })
      : i18n.translate('xpack.nightshift.scanMap.kind.incidents', { defaultMessage: 'Incidents' })
    : singular
      ? getKindSingularLabel(kind)
      : getKindLabel(kind);

const listOf = (items: string[]): string =>
  items.length <= 1
    ? items.join('')
    : i18n.translate('xpack.nightshift.scanMap.card.list', {
        defaultMessage: '{head} and {last}',
        values: { head: items.slice(0, -1).join(', '), last: items[items.length - 1] },
      });

/** The one line of context a node's card gives: who owns it, what it owns, what it is about. */
export const cardContext = (node: KnowledgeNode, graph: KnowledgeGraph): string | undefined => {
  if (node.kind === 'team') {
    const owned = graph.nodes.filter(
      (other) => other.kind === 'service' && other.cluster === node.id
    ).length;
    return i18n.translate('xpack.nightshift.scanMap.card.owns', {
      defaultMessage: 'Owns {count, plural, one {# service} other {# services}}',
      values: { count: owned },
    });
  }
  if (node.kind === 'service') {
    const owner = graph.byId.get(node.cluster);
    return owner?.kind === 'team'
      ? i18n.translate('xpack.nightshift.scanMap.card.ownedBy', {
          defaultMessage: 'Owned by {team}',
          values: { team: owner.label },
        })
      : i18n.translate('xpack.nightshift.scanMap.card.noOwner', {
          defaultMessage: 'No owner yet',
        });
  }
  const about = [...(graph.neighbours.get(node.id) ?? [])]
    .map((id) => graph.byId.get(id))
    .find((other) => other?.kind === 'service');
  return about
    ? i18n.translate('xpack.nightshift.scanMap.card.about', {
        defaultMessage: 'About {service}',
        values: { service: about.label },
      })
    : undefined;
};

/**
 * The small, read-only card a node shows during onboarding: what it is, every source that found
 * it and one line of context. No buttons, links or flyouts: onboarding only shows what was learned.
 */
export const OnboardingNodeCard = ({
  node,
  graph,
  color,
}: {
  node: KnowledgeNode;
  graph: KnowledgeGraph;
  color: string;
}) => {
  const found = node.sources ?? [];
  const context = cardContext(node, graph);
  return (
    <div data-test-subj="nightshiftScanMapNodeCard">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type={KIND_ICONS[node.kind] ?? 'dot'} color={color} aria-hidden />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s">
            <strong>{node.label}</strong>
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="xs" color="subdued">
        {onboardingKindLabel(node.kind, true)}
      </EuiText>
      {found.length > 0 ? (
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          {found.map((source) => (
            <EuiFlexItem grow={false} key={source}>
              <SourceLogo icon={sourceLogo(source)} />
            </EuiFlexItem>
          ))}
          <EuiFlexItem>
            <EuiText size="xs" data-test-subj="nightshiftScanMapNodeCardSources">
              {i18n.translate('xpack.nightshift.scanMap.card.foundIn', {
                defaultMessage: 'Found in {sources}',
                values: {
                  sources: listOf(
                    found.map((source) => sourceLabel(source as ScanSource) ?? source)
                  ),
                },
              })}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
      {context ? (
        <EuiText size="xs" data-test-subj="nightshiftScanMapNodeCardContext">
          {context}
        </EuiText>
      ) : null}
    </div>
  );
};

/**
 * "What we're finding": one live picture of everything the scans of this visit have found, at the
 * top of the step above the connector cards. Teams are bubbles that open into named services as
 * you zoom, new finds sparkle and say their name, and the rail lists what was just found and the
 * real counts. Read-only: a click shows a small card, never a flyout. It never blocks the page and
 * collapses out of the way.
 */
export const ScanMapPanel = ({
  height,
  alwaysShow = false,
}: {
  /** Canvas height in px; defaults to the page-filling size. */
  height?: number;
  /**
   * Show the panel before any scan has data, exploring on an empty canvas, so it never appears or
   * changes size when the first scan arrives. Off by default: the panel then waits for a scan.
   */
  alwaysShow?: boolean;
} = {}): React.ReactElement | null => {
  const history = useHistory();
  const { scanIds, feed, entering } = useScanFeed();
  const graph = useMemo(() => feedToGraph(feed), [feed]);
  const summary = useMemo(() => summarizeFeed(feed), [feed]);
  const sources = useMemo(() => sourcesOf(feed), [feed]);
  const colors = useSourceColors(sources);
  const kindColors = useKindColors();
  const wide = useIsWithinMinBreakpoint('xl');
  const [isOpen, setIsOpen] = useState(panelOpen);
  // When each node arrived lives outside React state: one update per batch, not per node. A node
  // another source already found arrives as the one it was merged into, so it sparkles once.
  const [clock] = useState(() => new ArrivalClock(prefersReducedMotion()));
  const [arrivals, setArrivals] = useState(0);
  useEffect(() => {
    const ids = [...entering].map((id) => graph.canonical.get(id) ?? id);
    if (ids.length > 0 && clock.add(ids, performance.now()) > 0) {
      setArrivals((count) => count + 1);
    }
  }, [entering, clock, graph]);

  const sourceInfo = useCallback(
    (source: string): SourceInfo => {
      const label = sourceLabel(source as ScanSource) ?? source;
      return {
        label,
        icon: sourceLogo(source),
        badge: { letter: label.slice(0, 1).toUpperCase(), color: colors.get(source) ?? '#69707d' },
      };
    },
    [colors]
  );
  // A second source that found the same node shows as a thin ring in its colour.
  const ringOf = useCallback(
    (node: KnowledgeNode) =>
      node.sources && node.sources.length > 1 ? colors.get(node.sources[1]) : undefined,
    [colors]
  );
  // Which sources are connected and how their scans are doing: shown, never a filter.
  const sourceStatuses = useMemo(
    () =>
      summary.sources.map((legend) => ({
        id: legend.source,
        label: legendText(legend),
        icon: sourceLogo(legend.source),
        state: legend.state,
      })),
    [summary]
  );
  // The scans' own counts where they have them; every other type is counted off the map.
  const kindCounts = useMemo(
    () => ({
      team: summary.teams,
      service: summary.services,
      postmortem: summary.incidents,
    }),
    [summary]
  );

  if (scanIds.length === 0 && !alwaysShow) {
    return null;
  }
  const title = i18n.translate('xpack.nightshift.scanMap.title', {
    defaultMessage: "What we're finding",
  });
  // With no scan yet the map is exploring: the same spinner as a running scan, an empty canvas.
  const exploring = scanIds.length === 0;
  const scanning = summary.scanning > 0 || exploring;
  return (
    <>
      <EuiPanel hasBorder paddingSize="m" data-test-subj="nightshiftScanMapPanel">
        <EuiAccordion
          id="nightshiftScanMapAccordion"
          forceState={isOpen ? 'open' : 'closed'}
          onToggle={(open) => {
            panelOpen = open;
            setIsOpen(open);
          }}
          paddingSize="s"
          data-test-subj="nightshiftScanMapAccordion"
          buttonContent={
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              {scanning ? (
                <EuiFlexItem grow={false}>
                  <EuiLoadingSpinner size="s" />
                </EuiFlexItem>
              ) : null}
              <EuiFlexItem grow={false}>
                <EuiText size="s">
                  <strong>{title}</strong>
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          }
        >
          <EuiText
            size="xs"
            color="subdued"
            data-test-subj="nightshiftScanMapSummary"
            role="status"
          >
            {exploring
              ? i18n.translate('xpack.nightshift.scanMap.exploring', {
                  defaultMessage: 'Exploring…',
                })
              : summaryText(summary)}
          </EuiText>
          <EuiSpacer size="s" />
          {/* While nothing is found yet the canvas is empty under the title chip's spinner. */}
          <ExploreView
            mode="onboarding"
            graph={graph}
            height={height ?? (wide ? MAP_HEIGHT_WIDE : MAP_HEIGHT)}
            busy={scanning}
            done={!scanning}
            kindCounts={kindCounts}
            kindLabel={(kind) => onboardingKindLabel(kind)}
            clock={clock}
            arrivalsKey={arrivals}
            sourceInfo={sourceInfo}
            ringOf={ringOf}
            sources={sourceStatuses}
            note={
              summary.mapCapped && summary.mapNodes > 0
                ? i18n.translate('xpack.nightshift.scanMap.capped', {
                    defaultMessage: 'Showing the first {shown} of {total} on the map',
                    values: { shown: summary.mapNodes, total: summary.mapTotal },
                  })
                : undefined
            }
            renderCard={(node) => (
              <OnboardingNodeCard node={node} graph={graph} color={kindColors[node.kind]} />
            )}
          />
          {/* The hand-off at the end: only once every scan is done. */}
          {!scanning ? (
            <>
              <EuiSpacer size="s" />
              <EuiLink
                onClick={() =>
                  history.push(
                    `/knowledge/wiki?learned_in=${encodeURIComponent(scanIds.join(','))}`
                  )
                }
                data-test-subj="nightshiftScanMapSeeAll"
              >
                {i18n.translate('xpack.nightshift.scanMap.seeAll', {
                  defaultMessage: 'See everything we found',
                })}
              </EuiLink>
            </>
          ) : null}
        </EuiAccordion>
      </EuiPanel>
      <EuiSpacer size="l" />
    </>
  );
};
