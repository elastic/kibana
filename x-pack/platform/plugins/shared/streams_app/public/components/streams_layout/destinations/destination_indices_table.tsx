/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiBasicTable,
  EuiCallOut,
  EuiCode,
  EuiFieldSearch,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiIconTip,
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  euiTextTruncate,
  formatNumber,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { CriteriaWithPagination, EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { QualityIndicators } from '@kbn/dataset-quality-plugin/common';
import { DatasetQualityIndicator } from '@kbn/dataset-quality-plugin/public';
import {
  UNIT_METRICS_STREAM,
  type ResolvedDestinationIndex,
  type ResolvedDestinationIndexHealth,
} from '@kbn/streams-plugin/common';
import { RetentionColumn } from '../../stream_list_view/retention_column';
import { StorageColumn } from '../../stream_list_view/storage_column';
import {
  DATA_QUALITY_COLUMN_HEADER,
  DATA_QUALITY_DEGRADED_LABEL,
  DATA_QUALITY_FILTER_LABEL,
  DATA_QUALITY_GOOD_LABEL,
  DATA_QUALITY_POOR_LABEL,
  INGESTION_COLUMN_HEADER,
  RETENTION_COLUMN_HEADER,
  RETENTION_COLUMN_HEADER_ARIA_LABEL,
  STORAGE_COLUMN_HEADER,
} from '../../stream_list_view/translations';
import { formatRateParts } from '../../../services/unit_stats_client/format_stats';
import { useStreamsAppRouter } from '../../../hooks/use_streams_app_router';
import { useKibana } from '../../../hooks/use_kibana';
import { useStreamsPrivileges } from '../../../hooks/use_streams_privileges';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useUnitId } from '../../../hooks/use_unit_id';
import { SourceFilter, type SourceFilterOption } from '../sources/source_filter';
import {
  buildDestinationIndexRows,
  sortDestinationIndexRows,
  type DestinationIndexRow,
  type DestinationIndexSort,
  type DestinationIndexSortField,
} from './destination_index_stats';
import { useDestinationIndexStats } from './destinations_context';
import type { DestinationDetailActorRef } from './state_machines/destination_detail_state_machine';
import type {
  ResolvedIndicesError,
  ResolvedIndicesStatus,
} from './state_machines/destinations_state_machine';

const PAGE_SIZE_OPTIONS = [10, 25, 50];
// The index name takes the spare width and grows to fit the name, with a tooltip showing the full
// name; when the table is wider than its container it scrolls sideways. Stat columns keep a fixed
// width and never wrap.
const NAME_COLUMN_MIN_WIDTH = '100px';
const NAME_COLUMN_MAX_WIDTH = '250px';
const STAT_COLUMN_WIDTH = '120px';
const truncateStyles = css`
  ${euiTextTruncate()}
`;
const noWrapStyles = css`
  white-space: nowrap;
`;
const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_SORT: DestinationIndexSort = { field: 'name', direction: 'asc' };

const DATA_STREAM_ONLY_TOOLTIP = i18n.translate(
  'xpack.streams.destinations.indices.dataStreamOnlyTooltip',
  { defaultMessage: 'Only available for data streams.' }
);

const QUALITY_UNAVAILABLE_TOOLTIP = i18n.translate(
  'xpack.streams.destinations.indices.qualityUnavailableTooltip',
  {
    defaultMessage:
      "Data quality is unavailable because one or more required statistics couldn't be loaded.",
  }
);

const DOCUMENTS_WRITTEN_COLUMN_HEADER = i18n.translate(
  'xpack.streams.destinations.indices.documentsWrittenColumnLabel',
  { defaultMessage: 'Docs written' }
);

const DOCUMENTS_WRITTEN_COLUMN_TOOLTIP = i18n.translate(
  'xpack.streams.destinations.indices.documentsWrittenColumnTooltip',
  {
    defaultMessage:
      'Documents this destination wrote to the index in the selected time range, not counting those that went to its failure store. Other writers of the index are not counted.',
  }
);

const INGESTION_COLUMN_TOOLTIP = i18n.translate(
  'xpack.streams.destinations.indices.ingestionColumnTooltip',
  { defaultMessage: 'Documents this destination wrote per second over the selected time range.' }
);

const formatIngestionRate = (docsPerSecond: number): string =>
  i18n.translate('xpack.streams.destinations.indices.ingestionCellValue', {
    defaultMessage: '{rate} docs/s',
    values: { rate: formatRateParts(docsPerSecond).value },
  });

const STATS_UNAVAILABLE_TOOLTIP = i18n.translate(
  'xpack.streams.destinations.indices.statsUnavailableTooltip',
  { defaultMessage: 'Unable to load this value.' }
);

const HEALTH_COLORS: Record<ResolvedDestinationIndexHealth, 'success' | 'warning' | 'danger'> = {
  green: 'success',
  yellow: 'warning',
  red: 'danger',
};

const HEALTH_LABELS: Record<ResolvedDestinationIndexHealth, string> = {
  green: i18n.translate('xpack.streams.destinations.indices.healthGreenLabel', {
    defaultMessage: 'Green',
  }),
  yellow: i18n.translate('xpack.streams.destinations.indices.healthYellowLabel', {
    defaultMessage: 'Yellow',
  }),
  red: i18n.translate('xpack.streams.destinations.indices.healthRedLabel', {
    defaultMessage: 'Red',
  }),
};

const QUALITY_FILTER_OPTIONS: Array<SourceFilterOption<QualityIndicators>> = [
  { key: 'good', label: DATA_QUALITY_GOOD_LABEL },
  { key: 'degraded', label: DATA_QUALITY_DEGRADED_LABEL },
  { key: 'poor', label: DATA_QUALITY_POOR_LABEL },
];

const UnavailableValue = ({
  tooltip,
  dataTestSubj = 'streamsDestinationIndexValueUnavailable',
}: {
  tooltip: string;
  dataTestSubj?: string;
}) => (
  <EuiToolTip content={tooltip}>
    <span tabIndex={0} data-test-subj={dataTestSubj}>
      -
    </span>
  </EuiToolTip>
);

const DataStreamOnlyValue = () => (
  <UnavailableValue
    tooltip={DATA_STREAM_ONLY_TOOLTIP}
    dataTestSubj="streamsDestinationIndexDataStreamOnly"
  />
);

const isModifiedClick = (event: React.MouseEvent): boolean =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

interface DestinationIndicesTableProps {
  destinationId: string;
  indices: ResolvedDestinationIndex[];
  indicesStatus: ResolvedIndicesStatus;
  indicesError?: ResolvedIndicesError;
  hasConnectedSource: boolean;
  showMapLink?: boolean;
  destinationDetailRef?: DestinationDetailActorRef;
  /** Called on mount; the details then follow the page time range and the indices. */
  onShowDestinationDetail: (destinationId: string, viewerId: string) => void;
  /** Called on unmount, so the details stop once nothing displays them. */
  onHideDestinationDetail: (destinationId: string, viewerId: string) => void;
  /** Opens an index in place. When omitted, index links navigate to the index page. */
  onIndexClick?: (indexName: string) => void;
  /** Search and data quality filter above the table. */
  showToolbar?: boolean;
}

const MapLink = ({ children }: { children: React.ReactNode }) => {
  const router = useStreamsAppRouter();
  const { rangeFrom, rangeTo } = useTimeRange();
  const unitId = useUnitId();
  const mapParams = { path: { unitId, tab: 'map' }, query: { rangeFrom, rangeTo } } as const;

  return (
    <EuiLink
      href={router.link('/v2/unit/{unitId}/{tab}', mapParams)}
      onClick={(event: React.MouseEvent) => {
        if (isModifiedClick(event)) {
          return;
        }
        event.preventDefault();
        router.push('/v2/unit/{unitId}/{tab}', mapParams);
      }}
      data-test-subj="streamsDestinationIndicesMapLink"
    >
      {children}
    </EuiLink>
  );
};

const EmptyIndicesMessage = ({
  hasConnectedSource,
  showMapLink,
}: Pick<DestinationIndicesTableProps, 'hasConnectedSource' | 'showMapLink'>) => {
  const {
    v2: { manage: canManage },
  } = useStreamsPrivileges();

  if (hasConnectedSource) {
    return (
      <FormattedMessage
        id="xpack.streams.destinations.indices.noWrittenIndicesDescription"
        defaultMessage="This destination didn't write to any indices in the selected time range."
      />
    );
  }
  if (!canManage) {
    return (
      <FormattedMessage
        id="xpack.streams.destinations.indices.noConnectedSourcesReadOnlyDescription"
        defaultMessage="No sources are connected to this destination yet."
      />
    );
  }
  if (showMapLink) {
    return (
      <FormattedMessage
        id="xpack.streams.destinations.indices.noConnectedSourcesWithMapLinkDescription"
        defaultMessage="No sources are connected to this destination yet. Connect one on <mapLink>the Map</mapLink> to start sending data."
        values={{ mapLink: (...chunks: React.ReactNode[]) => <MapLink>{chunks}</MapLink> }}
      />
    );
  }
  return (
    <FormattedMessage
      id="xpack.streams.destinations.indices.noConnectedSourcesDescription"
      defaultMessage="No sources are connected to this destination yet. Connect one to start sending data."
    />
  );
};

/** Paginated, sortable list of a destination's indices with their stats. */
export const DestinationIndicesTable = ({
  destinationId,
  indices,
  indicesStatus,
  indicesError,
  hasConnectedSource,
  showMapLink,
  destinationDetailRef,
  onShowDestinationDetail,
  onHideDestinationDetail,
  onIndexClick,
  showToolbar = false,
}: DestinationIndicesTableProps) => {
  const router = useStreamsAppRouter();
  const { rangeFrom, rangeTo } = useTimeRange();
  const unitId = useUnitId();
  const {
    services: { telemetryClient },
  } = useKibana();
  const viewerId = useGeneratedHtmlId({ prefix: 'destinationIndicesTable' });
  const { stats, status: statsStatus } = useDestinationIndexStats(destinationDetailRef);
  const [query, setQuery] = useState('');
  const [selectedQualities, setSelectedQualities] = useState<QualityIndicators[]>([]);
  const [sort, setSort] = useState<DestinationIndexSort>(DEFAULT_SORT);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: DEFAULT_PAGE_SIZE });

  useEffect(() => {
    onShowDestinationDetail(destinationId, viewerId);
    return () => onHideDestinationDetail(destinationId, viewerId);
  }, [destinationId, onHideDestinationDetail, onShowDestinationDetail, viewerId]);

  const isStatsLoading = statsStatus === 'loading';
  const isStatsFailed = statsStatus === 'failed';
  // The rows of the previous range stay while indices reload, but what they wrote is of that range.
  const isWritesLoading = indicesStatus === 'loading';

  const rows = useMemo(() => buildDestinationIndexRows(indices, stats), [indices, stats]);
  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return rows.filter(
      (row) =>
        (!normalizedQuery || row.name.toLowerCase().includes(normalizedQuery)) &&
        (selectedQualities.length === 0 ||
          (row.quality !== undefined && selectedQualities.includes(row.quality)))
    );
  }, [query, rows, selectedQualities]);
  const sortedRows = useMemo(
    () => sortDestinationIndexRows(filteredRows, sort),
    [filteredRows, sort]
  );
  const pageIndex = Math.min(
    pagination.pageIndex,
    Math.max(0, Math.ceil(sortedRows.length / pagination.pageSize) - 1)
  );
  const pageRows = useMemo(
    () => sortedRows.slice(pageIndex * pagination.pageSize, (pageIndex + 1) * pagination.pageSize),
    [pageIndex, pagination.pageSize, sortedRows]
  );

  const columns = useMemo<Array<EuiBasicTableColumn<DestinationIndexRow>>>(() => {
    const indexLinkProps = (indexName: string, tab: 'overview' | 'quality') => ({
      href: router.link('/v2/indices/{indexName}/{tab}', {
        path: { indexName, tab },
        query: { rangeFrom, rangeTo, unitId },
      }),
      onClick: (event: React.MouseEvent) => {
        telemetryClient.trackDestinationExistingOpened({ target: 'index' });
        if (isModifiedClick(event)) {
          return;
        }
        event.preventDefault();
        if (onIndexClick && tab === 'overview') {
          onIndexClick(indexName);
          return;
        }
        router.push('/v2/indices/{indexName}/{tab}', {
          path: { indexName, tab },
          query: { rangeFrom, rangeTo, unitId },
        });
      },
    });

    const renderStat = (
      row: DestinationIndexRow,
      value: number | undefined,
      render: (knownValue: number) => React.ReactNode
    ) => {
      if (!row.isDataStream) {
        return <DataStreamOnlyValue />;
      }
      if (isStatsLoading) {
        return <EuiLoadingSpinner size="s" />;
      }
      if (value === undefined || isStatsFailed) {
        return <EuiIconTip type="warning" color="warning" content={STATS_UNAVAILABLE_TOOLTIP} />;
      }
      return <span css={noWrapStyles}>{render(value)}</span>;
    };

    return [
      {
        field: 'name',
        name: i18n.translate('xpack.streams.destinations.indices.nameColumnLabel', {
          defaultMessage: 'Index name',
        }),
        sortable: true,
        truncateText: true,
        minWidth: NAME_COLUMN_MIN_WIDTH,
        maxWidth: NAME_COLUMN_MAX_WIDTH,
        render: (name: string) => (
          <EuiToolTip
            content={name}
            display="block"
            anchorProps={{ css: truncateStyles }}
            disableScreenReaderOutput
          >
            <EuiLink
              data-test-subj="streamsDestinationIndexLink"
              {...indexLinkProps(name, 'overview')}
            >
              {name}
            </EuiLink>
          </EuiToolTip>
        ),
      },
      {
        field: 'documents',
        name: DOCUMENTS_WRITTEN_COLUMN_HEADER,
        nameTooltip: { content: DOCUMENTS_WRITTEN_COLUMN_TOOLTIP },
        sortable: true,
        align: 'right',
        width: STAT_COLUMN_WIDTH,
        render: (documents: number) =>
          isWritesLoading ? (
            <EuiLoadingSpinner size="s" data-test-subj="streamsDestinationIndexWritesLoading" />
          ) : (
            <span css={noWrapStyles}>{formatNumber(documents, '0,0')}</span>
          ),
      },
      {
        field: 'throughput',
        name: INGESTION_COLUMN_HEADER,
        nameTooltip: { content: INGESTION_COLUMN_TOOLTIP },
        sortable: true,
        align: 'right',
        width: STAT_COLUMN_WIDTH,
        render: (throughput: number) =>
          isWritesLoading ? (
            <EuiLoadingSpinner size="s" data-test-subj="streamsDestinationIndexWritesLoading" />
          ) : (
            <span css={noWrapStyles} data-test-subj="streamsDestinationIndexIngestion">
              {formatIngestionRate(throughput)}
            </span>
          ),
      },
      {
        field: 'storageBytes',
        name: STORAGE_COLUMN_HEADER,
        sortable: true,
        align: 'right',
        width: STAT_COLUMN_WIDTH,
        render: (storageBytes: number | undefined, row: DestinationIndexRow) =>
          renderStat(row, storageBytes, (value) => (
            <StorageColumn sizeBytes={value} isLoading={false} />
          )),
      },
      {
        field: 'health',
        name: i18n.translate('xpack.streams.destinations.indices.healthColumnLabel', {
          defaultMessage: 'Health',
        }),
        sortable: true,
        align: 'right',
        width: STAT_COLUMN_WIDTH,
        render: (health: ResolvedDestinationIndexHealth | undefined, row: DestinationIndexRow) => {
          if (!row.isDataStream) {
            return <DataStreamOnlyValue />;
          }
          return health ? (
            <EuiHealth color={HEALTH_COLORS[health]} textSize="s" css={noWrapStyles}>
              {HEALTH_LABELS[health]}
            </EuiHealth>
          ) : (
            '-'
          );
        },
      },
      {
        field: 'quality',
        name: DATA_QUALITY_COLUMN_HEADER,
        sortable: true,
        align: 'right',
        width: STAT_COLUMN_WIDTH,
        render: (quality: QualityIndicators | undefined, row: DestinationIndexRow) => {
          if (!row.isDataStream) {
            return <DataStreamOnlyValue />;
          }
          if (isStatsFailed) {
            return (
              <EuiIconTip type="warning" color="warning" content={STATS_UNAVAILABLE_TOOLTIP} />
            );
          }
          if (!quality && !isStatsLoading) {
            return <UnavailableValue tooltip={QUALITY_UNAVAILABLE_TOOLTIP} />;
          }
          return (
            <EuiLink
              data-test-subj={`streamsDataQualityLink-${row.name}`}
              {...indexLinkProps(row.name, 'quality')}
            >
              <DatasetQualityIndicator
                dataTestSubj={`dataQualityIndicator-${row.name}`}
                quality={quality ?? 'good'}
                isLoading={isStatsLoading}
                showTooltip={true}
              />
            </EuiLink>
          );
        },
      },
      {
        field: 'failureStoreEnabled',
        name: i18n.translate('xpack.streams.destinations.indices.failureStoreColumnLabel', {
          defaultMessage: 'Failure store',
        }),
        sortable: true,
        align: 'right',
        width: STAT_COLUMN_WIDTH,
        render: (failureStoreEnabled: boolean | undefined, row: DestinationIndexRow) => {
          if (!row.isDataStream) {
            return <DataStreamOnlyValue />;
          }
          return failureStoreEnabled
            ? i18n.translate('xpack.streams.destinations.indices.failureStoreOnLabel', {
                defaultMessage: 'On',
              })
            : i18n.translate('xpack.streams.destinations.indices.failureStoreOffLabel', {
                defaultMessage: 'Off',
              });
        },
      },
      {
        field: 'retentionMs',
        name: (
          <span aria-label={RETENTION_COLUMN_HEADER_ARIA_LABEL}>{RETENTION_COLUMN_HEADER}</span>
        ),
        sortable: true,
        align: 'right',
        width: STAT_COLUMN_WIDTH,
        render: (_retentionMs: number, row: DestinationIndexRow) =>
          row.lifecycle ? (
            <span css={noWrapStyles}>
              <RetentionColumn
                lifecycle={row.lifecycle}
                streamName={row.name}
                dataTestSubj={`destinationIndexRetention-${row.name}`}
              />
            </span>
          ) : (
            <DataStreamOnlyValue />
          ),
      },
    ];
  }, [
    isStatsFailed,
    isStatsLoading,
    isWritesLoading,
    onIndexClick,
    rangeFrom,
    rangeTo,
    router,
    telemetryClient,
    unitId,
  ]);

  const onTableChange = ({ sort: nextSort, page }: CriteriaWithPagination<DestinationIndexRow>) => {
    if (nextSort) {
      setSort({
        field: nextSort.field as DestinationIndexSortField,
        direction: nextSort.direction,
      });
    }
    setPagination({ pageIndex: page.index, pageSize: page.size });
  };

  if (indicesStatus === 'loading' && indices.length === 0) {
    return (
      <EuiFlexGroup
        alignItems="center"
        gutterSize="s"
        responsive={false}
        data-test-subj="streamsDestinationIndicesLoading"
      >
        <EuiLoadingSpinner size="m" />
        <EuiText size="s" color="subdued">
          <FormattedMessage
            id="xpack.streams.destinations.indices.loadingDescription"
            defaultMessage="Loading indices"
          />
        </EuiText>
      </EuiFlexGroup>
    );
  }

  if (indicesStatus === 'unavailable' && indicesError?.forbidden) {
    return (
      <EuiCallOut
        announceOnMount
        size="s"
        color="warning"
        iconType="lock"
        title={i18n.translate('xpack.streams.destinations.indices.forbiddenTitle', {
          defaultMessage: "You don't have permission to view this destination's indices",
        })}
        data-test-subj="streamsDestinationIndicesForbidden"
      >
        <p>
          <FormattedMessage
            id="xpack.streams.destinations.indices.forbiddenWrittenIndicesDescription"
            defaultMessage="Listing indices requires the {readPrivilege} index privilege on {statsStream}, which records where this destination wrote, and {privilege} on the indices it writes to. Ask your administrator to grant them."
            values={{
              readPrivilege: <EuiCode>read</EuiCode>,
              statsStream: <EuiCode>{UNIT_METRICS_STREAM}</EuiCode>,
              privilege: <EuiCode>view_index_metadata</EuiCode>,
            }}
          />
        </p>
      </EuiCallOut>
    );
  }

  if (indicesStatus === 'unavailable') {
    return (
      <EuiCallOut
        announceOnMount
        size="s"
        color="danger"
        iconType="error"
        title={i18n.translate('xpack.streams.destinations.indices.loadFailedTitle', {
          defaultMessage: 'Could not load indices for this destination',
        })}
        data-test-subj="streamsDestinationIndicesError"
      >
        {indicesError && <p>{indicesError.message}</p>}
      </EuiCallOut>
    );
  }

  if (indices.length === 0) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="streamsDestinationIndicesEmpty">
        <p>
          <EmptyIndicesMessage hasConnectedSource={hasConnectedSource} showMapLink={showMapLink} />
        </p>
      </EuiText>
    );
  }

  return (
    <div data-test-subj="streamsDestinationIndicesTable">
      {showToolbar && (
        <>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem>
              <EuiFieldSearch
                fullWidth
                compressed
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPagination((current) => ({ ...current, pageIndex: 0 }));
                }}
                placeholder={i18n.translate(
                  'xpack.streams.destinations.indices.searchPlaceholder',
                  { defaultMessage: 'Search indices' }
                )}
                aria-label={i18n.translate('xpack.streams.destinations.indices.searchAriaLabel', {
                  defaultMessage: 'Search indices',
                })}
                data-test-subj="streamsDestinationIndicesSearch"
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFilterGroup compressed>
                <SourceFilter
                  label={DATA_QUALITY_FILTER_LABEL}
                  options={QUALITY_FILTER_OPTIONS}
                  selectedValues={selectedQualities}
                  onChange={(qualities) => {
                    setSelectedQualities(qualities);
                    setPagination((current) => ({ ...current, pageIndex: 0 }));
                  }}
                />
              </EuiFilterGroup>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="s" />
        </>
      )}
      <EuiBasicTable
        compressed
        responsiveBreakpoint={false}
        tableLayout="auto"
        scrollableInline
        tableCaption={i18n.translate('xpack.streams.destinations.indices.writtenTableCaption', {
          defaultMessage: 'Indices this destination wrote to in the selected time range',
        })}
        items={pageRows}
        itemId="name"
        columns={columns}
        sorting={{ sort }}
        pagination={{
          pageIndex,
          pageSize: pagination.pageSize,
          totalItemCount: sortedRows.length,
          pageSizeOptions: PAGE_SIZE_OPTIONS,
        }}
        onChange={onTableChange}
        noItemsMessage={i18n.translate(
          'xpack.streams.destinations.indices.noSearchMatchesDescription',
          { defaultMessage: 'No indices match your search.' }
        )}
      />
    </div>
  );
};
