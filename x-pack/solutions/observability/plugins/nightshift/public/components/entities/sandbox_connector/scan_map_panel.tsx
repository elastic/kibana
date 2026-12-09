/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  useIsWithinMinBreakpoint,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useHistory } from 'react-router-dom';
import type { ScanSource } from '@kbn/nightshift-investigations-plugin/common';
import { sourceLabel } from '../../../data/source_scan/scan_summary';
import { KnowledgeMap } from '../../../pages/knowledge/wiki/knowledge_map';
import { layoutKnowledgeGraph } from '../../../pages/knowledge/wiki/graph_layout';
import { useSourceColors } from '../../../pages/knowledge/wiki/source_colors';
import { ObjectFlyoutProvider } from '../../../pages/ownership/ownership_flyouts';
import { useOpenObject, type ObjectRef } from '../../../pages/ownership/object_navigation';
import {
  feedToGraph,
  sourcesOf,
  summarizeFeed,
  entryIdOf,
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
const NO_HIDDEN = new Set<string>();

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

const LiveMap = ({ graph, colors, nodeSources, entering, pulsing }: MapProps) => {
  const open = useOpenObject();
  const layout = useMemo(() => layoutKnowledgeGraph(graph), [graph]);
  const wide = useIsWithinMinBreakpoint('xl');
  return (
    <KnowledgeMap
      compact
      graph={graph}
      layout={layout}
      hidden={NO_HIDDEN}
      height={wide ? MAP_HEIGHT_WIDE : MAP_HEIGHT}
      colorBy="source"
      sourceColors={colors}
      nodeSources={nodeSources}
      enteringIds={entering}
      pulseIds={pulsing}
      showClusters={false}
      onSelect={(id) => {
        const node = id ? graph.byId.get(id) : undefined;
        if (!node) {
          return;
        }
        const ref: ObjectRef =
          node.kind === 'team'
            ? { kind: 'team', id: node.teamSlug ?? node.label }
            : node.kind === 'service'
              ? { kind: 'service', id: node.service ?? node.label }
              : { kind: 'entry', id: entryIdOf(node.id) };
        open(ref);
      }}
    />
  );
};

interface MapProps {
  graph: ReturnType<typeof feedToGraph>;
  colors: ReturnType<typeof useSourceColors>;
  nodeSources: Map<string, string[]>;
  entering: ReadonlySet<string>;
  pulsing: ReadonlySet<string>;
}

/**
 * "What we're finding": one live map of everything the scans of this visit have found, at the top
 * of the step above the connector cards. Hidden until a scan runs or finishes. The numbers are the
 * scans' own counts, the same as the cards say; the map's size is a quiet note when the cap bites. It only reads the feed, never blocks the
 * page, and collapses out of the way.
 */
export const ScanMapPanel = (): React.ReactElement | null => {
  const history = useHistory();
  const { scanIds, feed, entering, pulsing } = useScanFeed();
  const graph = useMemo(() => feedToGraph(feed), [feed]);
  const summary = useMemo(() => summarizeFeed(feed), [feed]);
  const sources = useMemo(() => sourcesOf(feed), [feed]);
  const colors = useSourceColors(sources);
  const [isOpen, setIsOpen] = useState(panelOpen);
  const nodeSources = useMemo(
    () => new Map([...feed.nodes.values()].map((node) => [node.id, [...node.sources]])),
    [feed]
  );

  if (scanIds.length === 0) {
    return null;
  }
  const title = i18n.translate('xpack.nightshift.scanMap.title', {
    defaultMessage: "What we're finding",
  });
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
              {summary.scanning > 0 ? (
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
          <EuiFlexGroup
            gutterSize="xs"
            wrap
            responsive={false}
            data-test-subj="nightshiftScanMapLegend"
          >
            {summary.sources.map((legend) => (
              <EuiFlexItem grow={false} key={legend.source}>
                <EuiBadge
                  color={colors.get(legend.source) ?? 'hollow'}
                  data-test-subj={`nightshiftScanMapLegend-${legend.source as ScanSource}`}
                >
                  {legendText(legend)}
                </EuiBadge>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
          <EuiSpacer size="xs" />
          <EuiText
            size="xs"
            color="subdued"
            data-test-subj="nightshiftScanMapSummary"
            role="status"
          >
            {summaryText(summary)}
          </EuiText>
          <EuiSpacer size="s" />
          {graph.nodes.length > 0 ? (
            <ObjectFlyoutProvider>
              <LiveMap
                graph={graph}
                colors={colors}
                nodeSources={nodeSources}
                entering={entering}
                pulsing={pulsing}
              />
            </ObjectFlyoutProvider>
          ) : (
            <EuiText size="s" color="subdued" data-test-subj="nightshiftScanMapEmpty">
              {i18n.translate('xpack.nightshift.scanMap.empty', {
                defaultMessage:
                  'Nothing found yet. Teams and services appear here as they are found.',
              })}
            </EuiText>
          )}
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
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
