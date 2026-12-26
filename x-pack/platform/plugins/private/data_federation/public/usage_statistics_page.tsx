/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useCallback, useMemo, useState } from 'react';
import { useHistory } from 'react-router-dom';
import { css } from '@emotion/react';
import {
  type EuiBasicTableColumn,
  EuiInMemoryTable,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiFieldSearch,
  EuiPanel,
  EuiPopover,
  EuiSelectable,
  type EuiSelectableOption,
  EuiSpacer,
  EuiStat,
  EuiSuperDatePicker,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import {
  AreaSeries,
  Axis,
  Chart,
  Position,
  ScaleType,
  Settings,
  Tooltip,
  TooltipStickTo,
  niceTimeFormatter,
} from '@elastic/charts';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { AppHeader } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';

import { DATASETS_PATH } from './app_paths';
import {
  type TrendMetric,
  TREND_METRICS,
  TREND_METRIC_LABELS,
  generateSummary,
  generateTrendData,
  generateFqsByDataset,
  generateFqsByDataSource,
  generateTopQueries,
  type FqsByDatasetRow,
  type FqsByDataSourceRow,
  type TopQueryRow,
  type StatValue,
} from './usage_statistics_mock_data';

const CHART_HEIGHT = 280;

const DEFAULT_START = 'now-24h';
const DEFAULT_END = 'now';

const COMMONLY_USED_RANGES = [
  { start: 'now-1h', end: 'now', label: 'Last 1 hour' },
  { start: 'now-24h', end: 'now', label: 'Last 24 hours' },
  { start: 'now-7d', end: 'now', label: 'Last 7 days' },
  { start: 'now-30d', end: 'now', label: 'Last 30 days' },
  { start: 'now-90d', end: 'now', label: 'Last 90 days' },
  { start: 'now-1y', end: 'now', label: 'Last 1 year' },
];

const formatFqs = (value: number): string => value.toLocaleString();

const StatTrendDescription: FunctionComponent<{
  label: string;
  change: number;
}> = ({ label, change }) => {
  const isPositive = change > 0;
  const isNegative = change < 0;

  return (
    <>
      <EuiText size="xs" color="subdued">
        {label}
      </EuiText>
      <EuiSpacer size="xs" />
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon
            type={isPositive ? 'sortUp' : isNegative ? 'sortDown' : 'minus'}
            color={isPositive ? 'success' : isNegative ? 'danger' : 'subdued'}
            size="s"
            aria-hidden={true}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color={isPositive ? 'success' : isNegative ? 'danger' : 'subdued'}>
            {Math.abs(change)}%
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
};

const StatCard: FunctionComponent<{
  label: string;
  stat: StatValue;
  format?: (v: number) => string;
}> = ({ label, stat, format = (v) => v.toLocaleString() }) => (
  <EuiFlexItem>
    <EuiPanel hasBorder paddingSize="m">
      <EuiStat
        title={format(stat.value)}
        titleSize="m"
        description={<StatTrendDescription label={label} change={stat.change} />}
        descriptionElement="div"
        reverse
      />
    </EuiPanel>
  </EuiFlexItem>
);

const renderTrend = (value: number) => {
  const isPositive = value > 0;
  const isNegative = value < 0;
  const icon = isPositive ? '↑' : isNegative ? '↓' : '→';
  const color = isPositive ? 'success' : isNegative ? 'danger' : 'subdued';
  return (
    <EuiText size="s" color={color}>
      {icon} {Math.abs(value)}%
    </EuiText>
  );
};

const fqsByDatasetColumns: Array<EuiBasicTableColumn<FqsByDatasetRow>> = [
  {
    field: 'dataset',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataset.dataset', {
      defaultMessage: 'Dataset',
    }),
    sortable: true,
  },
  {
    field: 'dataSource',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataset.dataSource', {
      defaultMessage: 'Data source',
    }),
    sortable: true,
  },
  {
    field: 'fqs',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataset.fqs', {
      defaultMessage: 'FQS',
    }),
    sortable: true,
    render: formatFqs,
  },
  {
    field: 'queryCount',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataset.queryCount', {
      defaultMessage: 'Queries',
    }),
    sortable: true,
    render: (value: number) => value.toLocaleString(),
  },
  {
    field: 'cancelledCount',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataset.cancelledCount', {
      defaultMessage: 'Cancelled',
    }),
    sortable: true,
    render: (value: number) => value.toLocaleString(),
  },
  {
    field: 'avgFqsPerQuery',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataset.avgFqsPerQuery', {
      defaultMessage: 'Avg FQS/query',
    }),
    sortable: true,
    render: (value: number) => value.toLocaleString(),
  },
  {
    field: 'trend',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataset.trend', {
      defaultMessage: 'Trend',
    }),
    sortable: true,
    render: renderTrend,
  },
];

const fqsByDataSourceColumns: Array<EuiBasicTableColumn<FqsByDataSourceRow>> = [
  {
    field: 'dataSource',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataSource.name', {
      defaultMessage: 'Data source',
    }),
    sortable: true,
  },
  {
    field: 'type',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataSource.type', {
      defaultMessage: 'Type',
    }),
    sortable: true,
  },
  {
    field: 'datasetCount',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataSource.datasetCount', {
      defaultMessage: 'Datasets',
    }),
    sortable: true,
  },
  {
    field: 'fqs',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataSource.fqs', {
      defaultMessage: 'FQS',
    }),
    sortable: true,
    render: formatFqs,
  },
  {
    field: 'queryCount',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataSource.queryCount', {
      defaultMessage: 'Queries',
    }),
    sortable: true,
    render: (value: number) => value.toLocaleString(),
  },
  {
    field: 'cancelledCount',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataSource.cancelledCount', {
      defaultMessage: 'Cancelled',
    }),
    sortable: true,
    render: (value: number) => value.toLocaleString(),
  },
  {
    field: 'trend',
    name: i18n.translate('xpack.dataFederation.usage.fqsByDataSource.trend', {
      defaultMessage: 'Trend',
    }),
    sortable: true,
    render: renderTrend,
  },
];

const topQueriesColumns: Array<EuiBasicTableColumn<TopQueryRow>> = [
  {
    field: 'rank',
    name: '#',
    width: '40px',
  },
  {
    field: 'query',
    name: i18n.translate('xpack.dataFederation.usage.topQueries.query', {
      defaultMessage: 'Query',
    }),
    truncateText: true,
    render: (value: string) => (
      <EuiText
        size="xs"
        css={css`
          font-family: monospace;
        `}
      >
        {value}
      </EuiText>
    ),
  },
  {
    field: 'dataset',
    name: i18n.translate('xpack.dataFederation.usage.topQueries.dataset', {
      defaultMessage: 'Dataset',
    }),
    sortable: true,
  },
  {
    field: 'dataSource',
    name: i18n.translate('xpack.dataFederation.usage.topQueries.dataSource', {
      defaultMessage: 'Data source',
    }),
    sortable: true,
  },
  {
    field: 'user',
    name: i18n.translate('xpack.dataFederation.usage.topQueries.user', {
      defaultMessage: 'User',
    }),
    sortable: true,
  },
  {
    field: 'fqs',
    name: i18n.translate('xpack.dataFederation.usage.topQueries.fqs', {
      defaultMessage: 'FQS',
    }),
    sortable: true,
    render: formatFqs,
  },
  {
    field: 'executedAt',
    name: i18n.translate('xpack.dataFederation.usage.topQueries.lastRun', {
      defaultMessage: 'Last run',
    }),
    sortable: true,
    render: (value: string) => new Date(value).toLocaleString(),
  },
];

export const UsageStatisticsPage: FunctionComponent = () => {
  const history = useHistory();
  const { euiTheme } = useEuiTheme();
  const chartBaseTheme = useElasticChartsTheme();

  const [start, setStart] = useState(DEFAULT_START);
  const [end, setEnd] = useState(DEFAULT_END);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMetric, setSelectedMetric] = useState<TrendMetric>('totalFqs');
  const [isMetricPopoverOpen, setIsMetricPopoverOpen] = useState(false);

  const handleTimeChange = useCallback(
    ({ start: newStart, end: newEnd }: { start: string; end: string }) => {
      setStart(newStart);
      setEnd(newEnd);
    },
    []
  );

  const normalizedQuery = searchQuery.toLowerCase().trim();

  const summary = useMemo(
    () => generateSummary(start, end, normalizedQuery),
    [start, end, normalizedQuery]
  );
  const trendData = useMemo(
    () => generateTrendData(start, end, selectedMetric, normalizedQuery),
    [start, end, selectedMetric, normalizedQuery]
  );
  const fqsByDatasetRaw = useMemo(() => generateFqsByDataset(start, end), [start, end]);
  const fqsByDataSourceRaw = useMemo(() => generateFqsByDataSource(start, end), [start, end]);
  const topQueriesRaw = useMemo(() => generateTopQueries(start, end), [start, end]);

  const fqsByDataset = useMemo(
    () =>
      normalizedQuery
        ? fqsByDatasetRaw.filter(
            (row) =>
              row.dataset.toLowerCase().includes(normalizedQuery) ||
              row.dataSource.toLowerCase().includes(normalizedQuery)
          )
        : fqsByDatasetRaw,
    [fqsByDatasetRaw, normalizedQuery]
  );

  const fqsByDataSource = useMemo(
    () =>
      normalizedQuery
        ? fqsByDataSourceRaw.filter(
            (row) =>
              row.dataSource.toLowerCase().includes(normalizedQuery) ||
              row.type.toLowerCase().includes(normalizedQuery)
          )
        : fqsByDataSourceRaw,
    [fqsByDataSourceRaw, normalizedQuery]
  );

  const topQueries = useMemo(
    () =>
      normalizedQuery
        ? topQueriesRaw.filter(
            (row) =>
              row.dataset.toLowerCase().includes(normalizedQuery) ||
              row.dataSource.toLowerCase().includes(normalizedQuery) ||
              row.user.toLowerCase().includes(normalizedQuery) ||
              row.query.toLowerCase().includes(normalizedQuery)
          )
        : topQueriesRaw,
    [topQueriesRaw, normalizedQuery]
  );

  const trendStart = trendData.length > 0 ? trendData[0].timestamp : Date.now();
  const trendEnd = trendData.length > 0 ? trendData[trendData.length - 1].timestamp : Date.now();
  const xFormatter = useMemo(
    () => niceTimeFormatter([trendStart, trendEnd]),
    [trendStart, trendEnd]
  );

  return (
    <>
      <AppHeader
        title={i18n.translate('xpack.dataFederation.usageStatistics.pageTitle', {
          defaultMessage: 'Usage statistics',
        })}
        back={{
          label: i18n.translate('xpack.dataFederation.usageStatistics.backLabel', {
            defaultMessage: 'ES|QL Data Federation',
          }),
          href: DATASETS_PATH,
          onClick: (e) => {
            e.preventDefault();
            history.push(DATASETS_PATH);
          },
        }}
        spacing="bleed"
      />

      <EuiSpacer size="l" />

      {/* Search bar + date picker */}
      <EuiFlexGroup gutterSize="m" responsive={false}>
        <EuiFlexItem>
          <EuiFieldSearch
            placeholder={i18n.translate('xpack.dataFederation.usage.searchPlaceholder', {
              defaultMessage: 'Filter by dataset, data source, or user…',
            })}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            isClearable
            fullWidth
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <div
            css={css`
              width: 500px;
            `}
          >
            <EuiSuperDatePicker
              start={start}
              end={end}
              onTimeChange={handleTimeChange}
              commonlyUsedRanges={COMMONLY_USED_RANGES}
              updateButtonProps={{ fill: false }}
            />
          </div>
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="l" />

      {/* Summary stats — row 1 */}
      <EuiFlexGroup gutterSize="m">
        <StatCard label="Total FQS consumed" stat={summary.totalFqs} format={formatFqs} />
        <StatCard label="Total queries" stat={summary.totalQueries} />
        <StatCard label="Cancelled queries" stat={summary.cancelledQueries} />
      </EuiFlexGroup>

      <EuiSpacer size="m" />

      {/* Summary stats — row 2 */}
      <EuiFlexGroup gutterSize="m">
        <StatCard label="New data sources added" stat={summary.newDataSources} />
        <StatCard label="Unique data sources (≥1 query)" stat={summary.uniqueDataSources} />
        <StatCard label="New datasets added" stat={summary.newDatasets} />
        <StatCard label="Unique datasets (≥1 query)" stat={summary.uniqueDatasets} />
      </EuiFlexGroup>

      <EuiSpacer size="l" />

      {/* Usage trends chart */}
      <EuiPanel hasBorder paddingSize="m">
        <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size="xs">
              <h3>
                {i18n.translate('xpack.dataFederation.usage.trendsTitle', {
                  defaultMessage: 'Usage trends',
                })}
              </h3>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFilterGroup>
              <EuiPopover
                aria-label="Select trend metric"
                button={
                  <EuiFilterButton
                    iconType="chevronSingleDown"
                    onClick={() => setIsMetricPopoverOpen((open) => !open)}
                    hasActiveFilters
                  >
                    {TREND_METRIC_LABELS[selectedMetric]}
                  </EuiFilterButton>
                }
                isOpen={isMetricPopoverOpen}
                closePopover={() => setIsMetricPopoverOpen(false)}
                panelPaddingSize="none"
                anchorPosition="downRight"
              >
                <EuiSelectable
                  singleSelection
                  options={TREND_METRICS.map(
                    (metric): EuiSelectableOption => ({
                      key: metric,
                      label: TREND_METRIC_LABELS[metric],
                      checked: metric === selectedMetric ? 'on' : undefined,
                    })
                  )}
                  onChange={(options) => {
                    const selected = options.find((o) => o.checked === 'on');
                    if (selected?.key) {
                      setSelectedMetric(selected.key as TrendMetric);
                    }
                    setIsMetricPopoverOpen(false);
                  }}
                >
                  {(list) => (
                    <div
                      css={css`
                        width: 220px;
                      `}
                    >
                      {list}
                    </div>
                  )}
                </EuiSelectable>
              </EuiPopover>
            </EuiFilterGroup>
          </EuiFlexItem>
        </EuiFlexGroup>

        <EuiSpacer size="m" />

        <Chart
          size={{ width: '100%', height: CHART_HEIGHT }}
          css={css`
            .echChart__brushMask {
              fill: ${euiTheme.colors.lightShade};
            }
          `}
        >
          <Settings showLegend={false} locale={i18n.getLocale()} baseTheme={chartBaseTheme} />
          <Tooltip
            stickTo={TooltipStickTo.Top}
            headerFormatter={({ value }) => xFormatter(value)}
          />
          <Axis
            id="x-axis"
            position={Position.Bottom}
            showOverlappingTicks
            tickFormat={xFormatter}
            gridLine={{ visible: false }}
          />
          <Axis
            id="y-axis"
            position={Position.Left}
            ticks={5}
            tickFormat={(value) => Number(value).toLocaleString()}
          />
          <AreaSeries
            id="trend"
            name={TREND_METRIC_LABELS[selectedMetric]}
            color={euiTheme.colors.vis.euiColorVis0}
            xScaleType={ScaleType.Time}
            yScaleType={ScaleType.Linear}
            xAccessor="timestamp"
            yAccessors={['value']}
            data={trendData}
          />
        </Chart>
      </EuiPanel>

      <EuiSpacer size="l" />

      {/* FQS by Dataset */}
      <EuiPanel hasBorder paddingSize="m">
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('xpack.dataFederation.usage.fqsByDatasetTitle', {
              defaultMessage: 'FQS consumption by dataset',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="m" />
        <EuiInMemoryTable<FqsByDatasetRow>
          items={fqsByDataset}
          columns={fqsByDatasetColumns}
          tableLayout="auto"
          tableCaption="FQS consumption by dataset"
          pagination={{ initialPageSize: 10, pageSizeOptions: [5, 10, 25] }}
          sorting={{ sort: { field: 'fqs', direction: 'desc' } }}
        />
      </EuiPanel>

      <EuiSpacer size="l" />

      {/* FQS by Data Source */}
      <EuiPanel hasBorder paddingSize="m">
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('xpack.dataFederation.usage.fqsByDataSourceTitle', {
              defaultMessage: 'FQS consumption by data source',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="m" />
        <EuiInMemoryTable<FqsByDataSourceRow>
          items={fqsByDataSource}
          columns={fqsByDataSourceColumns}
          tableLayout="auto"
          tableCaption="FQS consumption by data source"
          pagination={{ initialPageSize: 10, pageSizeOptions: [5, 10, 25] }}
          sorting={{ sort: { field: 'fqs', direction: 'desc' } }}
        />
      </EuiPanel>

      <EuiSpacer size="l" />

      {/* Top 10 Queries */}
      <EuiPanel hasBorder paddingSize="m">
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('xpack.dataFederation.usage.topQueriesTitle', {
              defaultMessage: 'Top 10 queries by FQS',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="m" />
        <EuiInMemoryTable<TopQueryRow>
          items={topQueries}
          columns={topQueriesColumns}
          tableLayout="auto"
          tableCaption="Top 10 queries by FQS"
          pagination={{ initialPageSize: 10, pageSizeOptions: [5, 10, 25] }}
          sorting={{ sort: { field: 'fqs', direction: 'desc' } }}
        />
      </EuiPanel>

      <EuiSpacer size="xl" />
    </>
  );
};
