/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { css } from '@emotion/react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiPanel,
  EuiScreenReaderOnly,
  EuiSkeletonText,
  EuiSpacer,
  EuiStat,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { HttpStart } from '@kbn/core-http-browser';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type {
  MetricDefinition,
  MetricValue,
  ObjectInsightsResponse,
  VersionInsight,
  VersionWindowState,
} from '../../common';
import type { ChangeHistoryInsightsDataProps, ChangeHistoryInsightsFetchProps } from '../types';
import { getErrorMessage } from '../api/insights_client';
import { useChangeHistoryInsights } from '../hooks/use_change_history_insights';
import type { DeltaDirection, MetricDelta } from './formatters';
import {
  computeMetricDelta,
  formatDuration,
  formatMetricValue,
  formatPercentChange,
  formatPerDayRate,
} from './formatters';

export interface ChangeHistoryInsightsViewFetchProps extends ChangeHistoryInsightsFetchProps {
  readonly http: HttpStart;
}

export type ChangeHistoryInsightsViewProps =
  | ChangeHistoryInsightsViewFetchProps
  | ChangeHistoryInsightsDataProps;

interface VersionRow {
  readonly insight: VersionInsight;
  readonly baseline: VersionInsight | undefined;
}

type DeltaAssessment = 'improvement' | 'regression' | 'neutral';

const ASSESSMENT_COLOR: Readonly<Record<DeltaAssessment, 'success' | 'danger' | 'hollow'>> = {
  improvement: 'success',
  regression: 'danger',
  neutral: 'hollow',
};

const ASSESSMENT_LABEL: Readonly<Record<DeltaAssessment, string | undefined>> = {
  improvement: i18n.translate('xpack.changeHistoryInsights.delta.improvement', {
    defaultMessage: 'Improved',
  }),
  regression: i18n.translate('xpack.changeHistoryInsights.delta.regression', {
    defaultMessage: 'Regressed',
  }),
  neutral: undefined,
};

const DELTA_ICON: Readonly<Record<DeltaDirection, string>> = {
  up: 'sortUp',
  down: 'sortDown',
  flat: 'minus',
};

const MISSING_METRIC: MetricValue = { value: null, perDay: null };

const dateFormatter = new Intl.DateTimeFormat(i18n.getLocale(), {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const assessDelta = (
  direction: DeltaDirection,
  lowerIsBetter: boolean | undefined
): DeltaAssessment => {
  if (direction === 'flat' || lowerIsBetter === undefined) {
    return 'neutral';
  }
  return (direction === 'down') === lowerIsBetter ? 'improvement' : 'regression';
};

const getMetric = (insight: VersionInsight, metricId: string): MetricValue =>
  insight.metrics[metricId] ?? MISSING_METRIC;

const getComparableValue = (
  insight: VersionInsight,
  { id, computePerDayRate }: MetricDefinition
): number | null => {
  if (insight.window.state !== 'active') {
    return null;
  }
  const { value, perDay } = getMetric(insight, id);
  return computePerDayRate ? perDay : value;
};

const getMetricDelta = (row: VersionRow, metric: MetricDefinition): MetricDelta | null => {
  if (row.insight.window.state !== 'active' || !row.baseline) {
    return null;
  }
  return computeMetricDelta(
    getComparableValue(row.insight, metric),
    getComparableValue(row.baseline, metric)
  );
};

const buildRows = (versions: readonly VersionInsight[]): VersionRow[] => {
  const rows: VersionRow[] = [];
  let baseline: VersionInsight | undefined;
  for (let index = versions.length - 1; index >= 0; index--) {
    const insight = versions[index];
    rows.unshift({ insight, baseline });
    if (insight.window.state === 'active') {
      baseline = insight;
    }
  }
  return rows;
};

const getMaxValue = (versions: readonly VersionInsight[], metric: MetricDefinition): number =>
  versions.reduce((max, insight) => Math.max(max, getComparableValue(insight, metric) ?? 0), 0);

const getVersionLabel = ({ versionId, sequence }: VersionInsight['window']): string =>
  sequence === undefined
    ? versionId.slice(0, 8)
    : i18n.translate('xpack.changeHistoryInsights.version.sequence', {
        defaultMessage: 'v{sequence}',
        values: { sequence },
      });

const DeltaBadge = ({
  delta: { direction, percentChange },
  lowerIsBetter,
}: {
  readonly delta: MetricDelta;
  readonly lowerIsBetter: boolean | undefined;
}) => {
  const assessment = assessDelta(direction, lowerIsBetter);
  const assessmentLabel = ASSESSMENT_LABEL[assessment];
  return (
    <EuiBadge
      color={ASSESSMENT_COLOR[assessment]}
      iconType={DELTA_ICON[direction]}
      data-test-subj="changeHistoryInsightsDelta"
    >
      {formatPercentChange(percentChange)}
      {assessmentLabel && (
        <EuiScreenReaderOnly>
          <span> {assessmentLabel}</span>
        </EuiScreenReaderOnly>
      )}
    </EuiBadge>
  );
};

const ComparisonBar = ({ ratio }: { readonly ratio: number }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      aria-hidden={true}
      data-test-subj="changeHistoryInsightsComparisonBar"
      css={css`
        height: ${euiTheme.size.xs};
        border-radius: ${euiTheme.border.radius.small};
        background-color: ${euiTheme.colors.backgroundLightPrimary};
        overflow: hidden;
      `}
    >
      <div
        css={css`
          height: 100%;
          background-color: ${euiTheme.colors.backgroundFilledPrimary};
        `}
        style={{ width: `${ratio * 100}%` }}
      />
    </div>
  );
};

const MetricCell = ({
  row,
  metric,
  maxValue,
}: {
  readonly row: VersionRow;
  readonly metric: MetricDefinition;
  readonly maxValue: number;
}) => {
  const { euiTheme } = useEuiTheme();
  const { value, perDay } = getMetric(row.insight, metric.id);
  const { state } = row.insight.window;
  const comparableValue = getComparableValue(row.insight, metric);
  const delta = getMetricDelta(row, metric);
  const rate = formatPerDayRate(perDay);
  const isRateSuppressed =
    rate === null && metric.computePerDayRate === true && state === 'active' && value !== null;

  return (
    <div
      css={css`
        min-width: ${euiTheme.base * 7}px;
        width: 100%;
      `}
    >
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>{formatMetricValue(value, metric.format)}</strong>
          </EuiText>
        </EuiFlexItem>
        {delta && (
          <EuiFlexItem grow={false}>
            <DeltaBadge delta={delta} lowerIsBetter={metric.lowerIsBetter} />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {rate !== null && (
        <EuiText size="xs" color="subdued">
          {rate}
        </EuiText>
      )}
      {isRateSuppressed && (
        <EuiText size="xs" color="subdued">
          {i18n.translate('xpack.changeHistoryInsights.metric.rateTooShort', {
            defaultMessage: 'Too short for rate',
          })}{' '}
          <EuiIconTip
            type="info"
            size="s"
            color="subdued"
            content={i18n.translate('xpack.changeHistoryInsights.metric.rateTooShortTooltip', {
              defaultMessage:
                'This version was live for less than an hour, so a daily rate would be misleading.',
            })}
          />
        </EuiText>
      )}
      {comparableValue !== null && (
        <>
          <EuiSpacer size="xs" />
          <ComparisonBar ratio={maxValue > 0 ? Math.max(comparableValue, 0) / maxValue : 0} />
        </>
      )}
    </div>
  );
};

const StateBadge = ({ state }: { readonly state: VersionWindowState }) => {
  switch (state) {
    case 'active':
      return null;
    case 'inactive':
      return (
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">
            {i18n.translate('xpack.changeHistoryInsights.version.inactive', {
              defaultMessage: 'Inactive',
            })}
          </EuiBadge>
        </EuiFlexItem>
      );
    case 'deleted':
      return (
        <EuiFlexItem grow={false}>
          <EuiBadge color="danger">
            {i18n.translate('xpack.changeHistoryInsights.version.deleted', {
              defaultMessage: 'Deleted',
            })}
          </EuiBadge>
        </EuiFlexItem>
      );
    default: {
      const unhandledState: never = state;
      return unhandledState;
    }
  }
};

const VersionCell = ({ insight: { window } }: VersionRow) => (
  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
    <EuiFlexItem grow={false}>
      <EuiText size="s">
        <strong title={window.versionId}>{getVersionLabel(window)}</strong>
      </EuiText>
    </EuiFlexItem>
    {window.isCurrent && (
      <EuiFlexItem grow={false}>
        <EuiBadge color="primary">
          {i18n.translate('xpack.changeHistoryInsights.version.current', {
            defaultMessage: 'Current',
          })}
        </EuiBadge>
      </EuiFlexItem>
    )}
    <StateBadge state={window.state} />
  </EuiFlexGroup>
);

const ChangedCell = ({ insight: { window, actor, changeSummary, action } }: VersionRow) => (
  <div>
    <EuiText size="s">{changeSummary ?? action}</EuiText>
    <EuiText size="xs" color="subdued">
      {i18n.translate('xpack.changeHistoryInsights.version.changedBy', {
        defaultMessage: '{actor} on {date}',
        values: {
          actor: actor.fullName || actor.username,
          date: dateFormatter.format(new Date(window.from)),
        },
      })}
    </EuiText>
  </div>
);

const SummaryBar = ({
  latest,
  metricDefinitions,
}: {
  readonly latest: VersionRow;
  readonly metricDefinitions: readonly MetricDefinition[];
}) => (
  <EuiPanel hasBorder paddingSize="m" data-test-subj="changeHistoryInsightsSummary">
    <EuiText size="xs" color="subdued">
      {latest.baseline
        ? i18n.translate('xpack.changeHistoryInsights.summary.comparedWithPrevious', {
            defaultMessage: '{latest} compared with {previous}',
            values: {
              latest: getVersionLabel(latest.insight.window),
              previous: getVersionLabel(latest.baseline.window),
            },
          })
        : i18n.translate('xpack.changeHistoryInsights.summary.noPrevious', {
            defaultMessage: '{latest}, no earlier version to compare with',
            values: { latest: getVersionLabel(latest.insight.window) },
          })}
    </EuiText>
    <EuiSpacer size="s" />
    <EuiFlexGroup gutterSize="l" wrap responsive={false}>
      {metricDefinitions.map((metric) => {
        const delta = getMetricDelta(latest, metric);
        return (
          <EuiFlexItem grow={false} key={metric.id}>
            <EuiStat
              title={formatMetricValue(getMetric(latest.insight, metric.id).value, metric.format)}
              description={metric.label}
              titleSize="s"
              reverse
            >
              {delta && <DeltaBadge delta={delta} lowerIsBetter={metric.lowerIsBetter} />}
            </EuiStat>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  </EuiPanel>
);

const InsightsContent = ({
  data: { objectTitle, metricDefinitions, versions, hasMore },
  onRefresh,
  isRefreshing = false,
}: {
  readonly data: ObjectInsightsResponse;
  readonly onRefresh?: () => void;
  readonly isRefreshing?: boolean;
}) => {
  const rows = useMemo(() => buildRows(versions), [versions]);
  const latest = rows.find(({ insight }) => insight.window.state === 'active');

  const columns = useMemo((): Array<EuiBasicTableColumn<VersionRow>> => {
    const metricColumns = metricDefinitions.map((metric): EuiBasicTableColumn<VersionRow> => {
      const maxValue = getMaxValue(versions, metric);
      return {
        name: metric.label,
        render: (row: VersionRow) => <MetricCell row={row} metric={metric} maxValue={maxValue} />,
      };
    });
    return [
      {
        name: i18n.translate('xpack.changeHistoryInsights.column.version', {
          defaultMessage: 'Version',
        }),
        render: (row: VersionRow) => <VersionCell {...row} />,
      },
      {
        name: i18n.translate('xpack.changeHistoryInsights.column.changed', {
          defaultMessage: 'Changed',
        }),
        render: (row: VersionRow) => <ChangedCell {...row} />,
      },
      {
        name: i18n.translate('xpack.changeHistoryInsights.column.timeLive', {
          defaultMessage: 'Time live',
        }),
        render: ({ insight }: VersionRow) => formatDuration(insight.window.durationMs),
      },
      ...metricColumns,
    ];
  }, [metricDefinitions, versions]);

  return (
    <div data-test-subj="changeHistoryInsights">
      <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
        <EuiFlexItem>
          {objectTitle && (
            <EuiTitle size="s">
              <h3>{objectTitle}</h3>
            </EuiTitle>
          )}
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.changeHistoryInsights.header.versionCount', {
              defaultMessage: '{count, plural, one {# version} other {# versions}}',
              values: { count: versions.length },
            })}
          </EuiText>
        </EuiFlexItem>
        {onRefresh && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              iconType="refresh"
              size="s"
              isLoading={isRefreshing}
              onClick={onRefresh}
              data-test-subj="changeHistoryInsightsRefresh"
            >
              {i18n.translate('xpack.changeHistoryInsights.header.refresh', {
                defaultMessage: 'Refresh',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {versions.length === 0 ? (
        <EuiEmptyPrompt
          iconType="clock"
          titleSize="xs"
          title={
            <h3>
              {i18n.translate('xpack.changeHistoryInsights.empty.title', {
                defaultMessage: 'No version history yet',
              })}
            </h3>
          }
          body={
            <p>
              {i18n.translate('xpack.changeHistoryInsights.empty.body', {
                defaultMessage: 'Versions of this object appear here once a change is recorded.',
              })}
            </p>
          }
          data-test-subj="changeHistoryInsightsEmpty"
        />
      ) : (
        <>
          {latest && metricDefinitions.length > 0 && (
            <>
              <SummaryBar latest={latest} metricDefinitions={metricDefinitions} />
              <EuiSpacer size="m" />
            </>
          )}
          <EuiBasicTable<VersionRow>
            items={rows}
            itemId={(row) => row.insight.window.versionId}
            columns={columns}
            tableCaption={i18n.translate('xpack.changeHistoryInsights.table.caption', {
              defaultMessage: 'Metrics for each version',
            })}
            data-test-subj="changeHistoryInsightsTable"
          />
          {hasMore && (
            <>
              <EuiSpacer size="s" />
              <EuiText size="xs" color="subdued" data-test-subj="changeHistoryInsightsHasMore">
                {i18n.translate('xpack.changeHistoryInsights.footer.hasMore', {
                  defaultMessage:
                    'Showing the latest {count, plural, one {# version} other {# versions}}.',
                  values: { count: versions.length },
                })}
              </EuiText>
            </>
          )}
        </>
      )}
    </div>
  );
};

const FetchedInsights = (props: ChangeHistoryInsightsViewFetchProps) => {
  const { data, isLoading, error, refetch } = useChangeHistoryInsights(props);

  if (error) {
    return (
      <KbnDangerCallout
        announceOnMount
        title={i18n.translate('xpack.changeHistoryInsights.error.title', {
          defaultMessage: 'Unable to load change history insights',
        })}
        text={<p>{getErrorMessage(error)}</p>}
        actionProps={{
          primary: {
            children: i18n.translate('xpack.changeHistoryInsights.error.retry', {
              defaultMessage: 'Retry',
            }),
            onClick: refetch,
            'data-test-subj': 'changeHistoryInsightsRetry',
          },
        }}
        data-test-subj="changeHistoryInsightsError"
      />
    );
  }

  if (!data) {
    return <EuiSkeletonText lines={4} data-test-subj="changeHistoryInsightsLoading" />;
  }

  return <InsightsContent data={data} onRefresh={refetch} isRefreshing={isLoading} />;
};

export const ChangeHistoryInsightsView = (props: ChangeHistoryInsightsViewProps): JSX.Element =>
  'data' in props ? <InsightsContent data={props.data} /> : <FetchedInsights {...props} />;
