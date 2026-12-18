/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Criteria, EuiBasicTableColumn, EuiTableSelectionType } from '@elastic/eui';
import {
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHighlight,
  EuiIcon,
  EuiIconTip,
  EuiInMemoryTable,
  EuiLink,
  EuiLoadingSpinner,
  EuiSwitch,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import {
  SignificantEventsWorkflowStatus,
  type SignificantEventsWorkflowStatusResult,
} from '@kbn/significant-events-schema';
import React, { useState } from 'react';
import { useIsCpsMultiProject } from '@kbn/cps-utils';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_DETAILS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../common/ebt_constants';
import { useKibana } from '../../hooks/use_kibana';
import { KnowledgeIndicatorsColumn } from './knowledge_indicators_column';
import { OnboardingCancellationBadge } from './onboarding_cancellation_badge';
import { QueriesColumn } from './queries_column';
import { SignificantEventsColumn } from './significant_events_column';
import { SourceActionsColumn } from './source_actions_column';
import { VisualizationsColumn } from './visualizations_column';
import {
  ACTIONS_COLUMN_HEADER,
  ENABLED_COLUMN_HEADER,
  KNOWLEDGE_INDICATORS_COLUMN_HEADER,
  NO_SOURCES_MESSAGE,
  ONBOARDING_STATUS_COLUMN_HEADER,
  QUERIES_COLUMN_HEADER,
  QUERY_COLUMN_HEADER,
  SIGNIFICANT_EVENTS_COLUMN_HEADER,
  SIGNIFICANT_EVENTS_COLUMN_TOOLTIP,
  SOURCES_TABLE_CAPTION,
  TITLE_COLUMN_HEADER,
  VISUALIZATIONS_COLUMN_HEADER,
} from './translations';
import { filterSourcesByQuery, getOnboardSourceTooltip } from './utils';

const PAGE_SIZE_OPTIONS = [25, 50, 100];

interface ISourcesTableProps {
  sources: NightshiftSource[];
  onboardingResultMap: Record<string, SignificantEventsWorkflowStatusResult>;
  searchText: string;
  selection?: EuiTableSelectionType<NightshiftSource>;
  /** When true, per-row onboard actions are disabled (global pause / status loading). */
  blocksActivity?: boolean;
  /** Sources whose onboard request is in flight or accepted and not yet reflected in status. */
  generatingSourceIds?: readonly string[];
  /** Created or edited sources whose new run is not reported yet; their counts are stale. */
  awaitingRunSourceIds?: readonly string[];
  /** Explains why onboard actions are disabled (loading / error / paused). */
  activityBlockTooltip?: string;
  /** Onboarding actions and row selection. */
  canManage: boolean;
  /** Enable switch and delete, which need manage and configure. */
  canChangeSources: boolean;
  /** Source whose enable/disable request is in flight; its switch stays disabled until it settles. */
  pendingEnabledSourceId?: string;
  /** Opens the source flyout; it is read-only without `canChangeSources`. */
  onOpenSource: (source: NightshiftSource) => void;
  onToggleSourceEnabled: (source: NightshiftSource, enabled: boolean) => void;
  onOnboardSource: (sourceId: string) => void;
  onStopOnboarding: (sourceId: string) => void;
  onDeleteSource: (source: NightshiftSource) => void;
}

/** Catalog table with selection, inline enable switch, onboarding status and row actions. */
export function SourcesTable({
  sources,
  onboardingResultMap,
  searchText,
  selection,
  blocksActivity = false,
  generatingSourceIds = [],
  awaitingRunSourceIds = [],
  activityBlockTooltip,
  canManage,
  canChangeSources,
  pendingEnabledSourceId,
  onOpenSource,
  onToggleSourceEnabled,
  onOnboardSource,
  onStopOnboarding,
  onDeleteSource,
}: ISourcesTableProps) {
  const { cps } = useKibana().services;
  const isCpsMultiProject = useIsCpsMultiProject(cps?.cpsManager);
  // Surrounding whitespace is ignored, for both the filter and the title highlight.
  const searchTerm = searchText.trim();
  const items = filterSourcesByQuery(sources, searchTerm);
  // Controlled: EuiInMemoryTable goes back to page 1 whenever `items` is a new array, which happens
  // after every toggle, save, delete or status poll. A new search still starts from page 1.
  const [page, setPage] = useState({ index: 0, size: PAGE_SIZE_OPTIONS[0], searchTerm });
  const lastPageIndex = Math.max(0, Math.ceil(items.length / page.size) - 1);
  const pageIndex = page.searchTerm === searchTerm ? Math.min(page.index, lastPageIndex) : 0;

  const onboardTooltip = getOnboardSourceTooltip({ activityBlockTooltip, isCpsMultiProject });

  const actionsColumn: EuiBasicTableColumn<NightshiftSource> = {
    name: ACTIONS_COLUMN_HEADER,
    width: '110px',
    render: (source: NightshiftSource) => (
      <SourceActionsColumn
        source={source}
        onboardingStatus={onboardingResultMap[source.id]?.status}
        blocksActivity={blocksActivity}
        isOnboardPending={generatingSourceIds.includes(source.id)}
        onboardTooltip={onboardTooltip}
        onOnboard={onOnboardSource}
        onStopOnboarding={onStopOnboarding}
        onDelete={canChangeSources ? onDeleteSource : undefined}
      />
    ),
  };

  const columns: Array<EuiBasicTableColumn<NightshiftSource>> = [
    {
      field: 'title',
      name: TITLE_COLUMN_HEADER,
      sortable: true,
      render: (title: string, source: NightshiftSource) => (
        <EuiLink
          data-test-subj={`significantEventsAppSourcesTableTitleLink-${source.id}`}
          onClick={() => onOpenSource(source)}
        >
          <EuiHighlight search={searchTerm}>{title}</EuiHighlight>
        </EuiLink>
      ),
    },
    {
      field: 'esql',
      name: QUERY_COLUMN_HEADER,
      truncateText: true,
      render: (esql: string) => (
        <EuiCode transparentBackground title={esql}>
          {esql}
        </EuiCode>
      ),
    },
    {
      field: 'enabled',
      name: ENABLED_COLUMN_HEADER,
      width: '90px',
      render: (enabled: boolean, source: NightshiftSource) => (
        <EuiSwitch
          data-test-subj={`significantEventsAppSourcesTableEnabledSwitch-${source.id}`}
          label={ENABLED_COLUMN_HEADER}
          showLabel={false}
          compressed
          checked={enabled}
          disabled={!canChangeSources || pendingEnabledSourceId === source.id}
          onChange={(event) => onToggleSourceEnabled(source, event.target.checked)}
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_SOURCE,
            element: NIGHTSHIFT_EBT_ELEMENTS.SOURCES_TABLE,
            detail: enabled ? NIGHTSHIFT_EBT_DETAILS.DISABLE : NIGHTSHIFT_EBT_DETAILS.ENABLE,
          })}
        />
      ),
    },
    {
      name: ONBOARDING_STATUS_COLUMN_HEADER,
      width: '150px',
      align: 'left',
      render: (source: NightshiftSource) => {
        const onboardingResult = onboardingResultMap[source.id];

        // Generating before its status says so: a just-created or edited source, or a run that is
        // being scheduled. Keeps the spinner up until the poll reports the real state.
        if (generatingSourceIds.includes(source.id)) {
          return <EuiLoadingSpinner size="m" />;
        }

        if (onboardingResult === undefined) {
          return '-';
        }

        switch (onboardingResult.status) {
          case SignificantEventsWorkflowStatus.InProgress:
          case SignificantEventsWorkflowStatus.BeingCanceled:
            return <EuiLoadingSpinner size="m" />;
          case SignificantEventsWorkflowStatus.NotStarted:
            return '-';
          case SignificantEventsWorkflowStatus.Canceled:
            return (
              <OnboardingCancellationBadge
                cancellation={onboardingResult.cancellation}
                finishedAt={onboardingResult.finishedAt}
              />
            );
          case SignificantEventsWorkflowStatus.Completed:
            return <EuiIcon type="checkCircleFill" color="success" size="m" aria-hidden={true} />;
          case SignificantEventsWorkflowStatus.Failed:
            return (
              <EuiIconTip
                size="m"
                type="crossCircle"
                color="danger"
                content={onboardingResult.error}
              />
            );
        }
      },
    },
    {
      name: KNOWLEDGE_INDICATORS_COLUMN_HEADER,
      width: '120px',
      align: 'left',
      render: (source: NightshiftSource) => (
        <KnowledgeIndicatorsColumn
          sourceId={source.id}
          streamOnboardingResult={onboardingResultMap[source.id]}
          isAwaitingRun={awaitingRunSourceIds.includes(source.id)}
        />
      ),
    },
    {
      name: QUERIES_COLUMN_HEADER,
      width: '120px',
      align: 'left',
      render: (source: NightshiftSource) => (
        <QueriesColumn
          sourceId={source.id}
          streamOnboardingResult={onboardingResultMap[source.id]}
          isAwaitingRun={awaitingRunSourceIds.includes(source.id)}
        />
      ),
    },
    {
      name: VISUALIZATIONS_COLUMN_HEADER,
      width: '120px',
      align: 'left',
      render: (source: NightshiftSource) => (
        <VisualizationsColumn
          sourceId={source.id}
          streamOnboardingResult={onboardingResultMap[source.id]}
          isAwaitingRun={awaitingRunSourceIds.includes(source.id)}
        />
      ),
    },
    {
      name: (
        <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
          <EuiFlexItem grow={false}>{SIGNIFICANT_EVENTS_COLUMN_HEADER}</EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiIconTip
              type="info"
              color="subdued"
              content={SIGNIFICANT_EVENTS_COLUMN_TOOLTIP}
              size="s"
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
      width: '210px',
      align: 'left',
      render: (source: NightshiftSource) => <SignificantEventsColumn sourceId={source.id} />,
    },
    ...(canManage ? [actionsColumn] : []),
  ];

  return (
    <EuiInMemoryTable<NightshiftSource>
      data-test-subj="significantEventsAppSourcesTable"
      tableCaption={SOURCES_TABLE_CAPTION}
      itemId="id"
      items={items}
      columns={columns}
      selection={selection}
      noItemsMessage={NO_SOURCES_MESSAGE}
      sorting={{ sort: { field: 'title', direction: 'asc' } }}
      pagination={{ pageIndex, pageSize: page.size, pageSizeOptions: PAGE_SIZE_OPTIONS }}
      onTableChange={({ page: nextPage }: Criteria<NightshiftSource>) => {
        if (nextPage) {
          setPage({ index: nextPage.index, size: nextPage.size, searchTerm });
        }
      }}
    />
  );
}
