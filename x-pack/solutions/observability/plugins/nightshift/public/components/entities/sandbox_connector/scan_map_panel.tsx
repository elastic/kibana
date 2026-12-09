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
import {
  SCAN_SOURCE_BY_CONNECTOR_TYPE,
  type ScanSource,
} from '@kbn/nightshift-investigations-plugin/common';
import { sourceLabel } from '../../../data/source_scan/scan_summary';
import type {
  KnowledgeNode,
  KnowledgeNodeKind,
} from '../../../pages/knowledge/wiki/knowledge_graph';
import { KIND_ICONS, useKindColors } from '../../../pages/knowledge/wiki/kind_style';
import { useSourceColors } from '../../../pages/knowledge/wiki/source_colors';
import { ExploreView, type SourceInfo } from '../../../pages/knowledge/wiki/explore/explore_view';
import { SourceLogo } from '../../../pages/knowledge/wiki/explore/explore_rail';
import {
  ArrivalClock,
  prefersReducedMotion,
} from '../../../pages/knowledge/wiki/explore/explore_model';
import { getConnectorTypeIcon } from './connector_type_icon';
import {
  feedToGraph,
  sourcesOf,
  summarizeFeed,
  type FeedNode,
  type FeedState,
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

const CONNECTOR_TYPE_OF_SOURCE = new Map(
  Object.entries(SCAN_SOURCE_BY_CONNECTOR_TYPE).map(([type, source]) => [source, type])
);

/** The source's own logo, from its connector type. */
export const sourceLogo = (source: string): IconType =>
  getConnectorTypeIcon(CONNECTOR_TYPE_OF_SOURCE.get(source as ScanSource) ?? source, undefined);

/** What onboarding calls each kind the scans find. */
export const onboardingKindLabel = (kind: KnowledgeNodeKind, singular = false): string => {
  switch (kind) {
    case 'team':
      return singular
        ? i18n.translate('xpack.nightshift.scanMap.kind.team', { defaultMessage: 'Team' })
        : i18n.translate('xpack.nightshift.scanMap.kind.teams', { defaultMessage: 'Teams' });
    case 'service':
      return singular
        ? i18n.translate('xpack.nightshift.scanMap.kind.service', { defaultMessage: 'Service' })
        : i18n.translate('xpack.nightshift.scanMap.kind.services', { defaultMessage: 'Services' });
    case 'alert':
      return singular
        ? i18n.translate('xpack.nightshift.scanMap.kind.incident', { defaultMessage: 'Incident' })
        : i18n.translate('xpack.nightshift.scanMap.kind.incidents', {
            defaultMessage: 'Incidents',
          });
    default:
      return singular
        ? i18n.translate('xpack.nightshift.scanMap.kind.wikiEntry', {
            defaultMessage: 'Wiki entry',
          })
        : i18n.translate('xpack.nightshift.scanMap.kind.wikiEntries', {
            defaultMessage: 'Wiki entries',
          });
  }
};

const listOf = (items: string[]): string =>
  items.length <= 1
    ? items.join('')
    : i18n.translate('xpack.nightshift.scanMap.card.list', {
        defaultMessage: '{head} and {last}',
        values: { head: items.slice(0, -1).join(', '), last: items[items.length - 1] },
      });

/** The one line of context a node's card gives: who owns it, what it owns, what it is about. */
export const cardContext = (node: FeedNode, feed: FeedState): string | undefined => {
  if (node.kind === 'team') {
    const owned = new Set(node.service_ids ?? []);
    for (const other of feed.nodes.values()) {
      if (other.kind === 'service' && other.owner_team_id === node.id) {
        owned.add(other.id);
      }
    }
    return i18n.translate('xpack.nightshift.scanMap.card.owns', {
      defaultMessage: 'Owns {count, plural, one {# service} other {# services}}',
      values: { count: owned.size },
    });
  }
  if (node.kind === 'service') {
    const owner = node.owner_team_id ? feed.nodes.get(node.owner_team_id) : undefined;
    return owner
      ? i18n.translate('xpack.nightshift.scanMap.card.ownedBy', {
          defaultMessage: 'Owned by {team}',
          values: { team: owner.name },
        })
      : i18n.translate('xpack.nightshift.scanMap.card.noOwner', {
          defaultMessage: 'No owner yet',
        });
  }
  const about = (node.service_ids ?? []).map((id) => feed.nodes.get(id)?.name).find(Boolean);
  return about
    ? i18n.translate('xpack.nightshift.scanMap.card.about', {
        defaultMessage: 'About {service}',
        values: { service: about },
      })
    : undefined;
};

/**
 * The small, read-only card a node shows during onboarding: what it is, where it was found and one
 * line of context. No buttons, links or flyouts: onboarding only shows what was learned.
 */
export const OnboardingNodeCard = ({
  node,
  feedNode,
  feed,
  color,
}: {
  node: KnowledgeNode;
  feedNode?: FeedNode;
  feed: FeedState;
  color: string;
}) => {
  const sources = (feedNode?.sources ?? node.sources ?? []).map((source) =>
    sourceLabel(source as ScanSource)
  );
  const context = feedNode ? cardContext(feedNode, feed) : undefined;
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
      {sources.length > 0 ? (
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          {(feedNode?.sources ?? []).map((source) => (
            <EuiFlexItem grow={false} key={source}>
              <SourceLogo icon={sourceLogo(source)} />
            </EuiFlexItem>
          ))}
          <EuiFlexItem>
            <EuiText size="xs">
              {i18n.translate('xpack.nightshift.scanMap.card.foundIn', {
                defaultMessage: 'Found in {sources}',
                values: { sources: listOf(sources) },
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
export const ScanMapPanel = (): React.ReactElement | null => {
  const history = useHistory();
  const { scanIds, feed, entering } = useScanFeed();
  const graph = useMemo(() => feedToGraph(feed), [feed]);
  const summary = useMemo(() => summarizeFeed(feed), [feed]);
  const sources = useMemo(() => sourcesOf(feed), [feed]);
  const colors = useSourceColors(sources);
  const kindColors = useKindColors();
  const wide = useIsWithinMinBreakpoint('xl');
  const [isOpen, setIsOpen] = useState(panelOpen);
  // When each node arrived lives outside React state: one update per batch, not per node.
  const [clock] = useState(() => new ArrivalClock(prefersReducedMotion()));
  const [arrivals, setArrivals] = useState(0);
  useEffect(() => {
    if (entering.size > 0 && clock.add([...entering], performance.now()) > 0) {
      setArrivals((count) => count + 1);
    }
  }, [entering, clock]);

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
  const kindCounts = useMemo(
    () => ({
      team: summary.teams,
      service: summary.services,
      alert: summary.incidents,
      topic: summary.wikiEntries,
    }),
    [summary]
  );

  if (scanIds.length === 0) {
    return null;
  }
  const title = i18n.translate('xpack.nightshift.scanMap.title', {
    defaultMessage: "What we're finding",
  });
  const scanning = summary.scanning > 0;
  const sourceRows = (
    <div data-test-subj="nightshiftScanMapLegend">
      {summary.sources.map((legend) => (
        <EuiFlexGroup
          key={legend.source}
          gutterSize="s"
          alignItems="center"
          responsive={false}
          data-test-subj={`nightshiftScanMapLegend-${legend.source}`}
        >
          <EuiFlexItem grow={false}>
            <SourceLogo icon={sourceLogo(legend.source)} size="m" />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="xs">{legendText(legend)}</EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            {legend.state === 'scanning' ? (
              <EuiLoadingSpinner size="s" />
            ) : legend.state === 'failed' ? (
              <EuiIcon type="warning" color="danger" aria-hidden />
            ) : (
              <EuiIcon type="check" color="success" aria-hidden />
            )}
          </EuiFlexItem>
        </EuiFlexGroup>
      ))}
    </div>
  );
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
            {summaryText(summary)}
          </EuiText>
          <EuiSpacer size="s" />
          {/* While nothing is found yet the canvas is empty under the title card's spinner. */}
          <ExploreView
            mode="onboarding"
            graph={graph}
            height={wide ? MAP_HEIGHT_WIDE : MAP_HEIGHT}
            title={title}
            busy={scanning}
            done={!scanning}
            kindCounts={kindCounts}
            kindLabel={(kind) => onboardingKindLabel(kind)}
            clock={clock}
            arrivalsKey={arrivals}
            sourceInfo={sourceInfo}
            ringOf={ringOf}
            sourceRows={sourceRows}
            renderCard={(node) => (
              <OnboardingNodeCard
                node={node}
                feedNode={feed.nodes.get(node.id)}
                feed={feed}
                color={kindColors[node.kind]}
              />
            )}
          />
          {!scanning || summary.mapCapped ? <EuiSpacer size="s" /> : null}
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
            {/* The hand-off at the end: only once every scan is done. */}
            {!scanning ? (
              <EuiFlexItem grow={false}>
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
              </EuiFlexItem>
            ) : null}
            {summary.mapCapped ? (
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued" data-test-subj="nightshiftScanMapTruncated">
                  {i18n.translate('xpack.nightshift.scanMap.capped', {
                    defaultMessage: 'Showing the first {shown} of {total} on the map',
                    values: { shown: summary.mapNodes, total: summary.mapTotal },
                  })}
                </EuiText>
              </EuiFlexItem>
            ) : null}
          </EuiFlexGroup>
        </EuiAccordion>
      </EuiPanel>
      <EuiSpacer size="l" />
    </>
  );
};
