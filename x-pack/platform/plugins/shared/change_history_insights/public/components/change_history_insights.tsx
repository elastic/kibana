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
  InsufficientDataReason,
  MetricComparisonDirection,
  MetricDefinition,
  MetricValue,
  ObjectInsightsResponse,
  VersionInsight,
  VersionWindowState,
} from '../../common';
import type { ChangeHistoryInsightsDataProps, ChangeHistoryInsightsFetchProps } from '../types';
import { getErrorMessage } from '../api/insights_client';
import { useChangeHistoryInsights } from '../hooks/use_change_history_insights';
import {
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

const IMPROVED_LABEL = i18n.translate('xpack.changeHistoryInsights.delta.improvement', {
  defaultMessage: 'Improved',
});

const REGRESSED_LABEL = i18n.translate('xpack.changeHistoryInsights.delta.regression', {
  defaultMessage: 'Regressed',
});

const DELTA_ICON: Readonly<Record<MetricComparisonDirection, string>> = {
  up: 'sortUp',
  down: 'sortDown',
  flat: 'minus',
};

const MISSING_METRIC: MetricValue = { value: null, perDay: null };

const dateFormatter = new Intl.DateTimeFormat(i18n.getLocale(), {
  dateStyle: 'medium',
  timeStyle: 'short',
});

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
  color,
  direction,
  percentChange,
  label,
}: {
  readonly color: 'success' | 'danger' | 'hollow';
  readonly direction: MetricComparisonDirection;
  readonly percentChange: number;
  readonly label?: string;
}) => (
  <EuiBadge
    color={color}
    iconType={DELTA_ICON[direction]}
    data-test-subj="changeHistoryInsightsDelta"
  >
    {formatPercentChange(percentChange)}
    {label && (
      <EuiScreenReaderOnly>
        <span> {label}</span>
      </EuiScreenReaderOnly>
    )}
  </EuiBadge>
);

const SubduedNote = ({
  label,
  tooltip,
  'data-test-subj': dataTestSubj,
}: {
  readonly label: string;
  readonly tooltip: string;
  readonly 'data-test-subj'?: string;
}) => (
  <EuiText size="xs" color="subdued" data-test-subj={dataTestSubj}>
    {label} <EuiIconTip type="info" size="s" color="subdued" content={tooltip} />
  </EuiText>
);

/** A suppressed rate on the current version already has its own note, so only a short baseline is called out. */
const InsufficientDataNote = ({
  reason,
  isRateSuppressed,
}: {
  readonly reason: InsufficientDataReason;
  readonly isRateSuppressed: boolean;
}) => {
  switch (reason) {
    case 'low_sample_count':
      return (
        <SubduedNote
          data-test-subj="changeHistoryInsightsComparisonNote"
          label={i18n.translate('xpack.changeHistoryInsights.comparison.lowVolume', {
            defaultMessage: 'Low volume',
          })}
          tooltip={i18n.translate('xpack.changeHistoryInsights.comparison.lowVolumeTooltip', {
            defaultMessage:
              'Too few events across this version and the one it is compared with to compare them reliably.',
          })}
        />
      );
    case 'window_too_short':
      return isRateSuppressed ? null : (
        <SubduedNote
          data-test-subj="changeHistoryInsightsComparisonNote"
          label={i18n.translate('xpack.changeHistoryInsights.comparison.baselineTooShort', {
            defaultMessage: 'Baseline too short',
          })}
          tooltip={i18n.translate(
            'xpack.changeHistoryInsights.comparison.baselineTooShortTooltip',
            {
              defaultMessage:
                'The version this one is compared with was live for less than an hour, so its daily rate cannot be compared.',
            }
          )}
        />
      );
    default: {
      const unhandledReason: never = reason;
      return unhandledReason;
    }
  }
};

const ComparisonIndicator = ({
  metric: { perDay, comparison },
}: {
  readonly metric: MetricValue;
}) => {
  if (!comparison) {
    return null;
  }
  switch (comparison.verdict) {
    case 'improved':
      return <DeltaBadge color="success" {...comparison} label={IMPROVED_LABEL} />;
    case 'regressed':
      return <DeltaBadge color="danger" {...comparison} label={REGRESSED_LABEL} />;
    case 'changed':
    case 'no_change':
      return <DeltaBadge color="hollow" {...comparison} />;
    case 'insufficient_data':
      return <InsufficientDataNote reason={comparison.reason} isRateSuppressed={perDay === null} />;
    default: {
      const unhandledComparison: never = comparison;
      return unhandledComparison;
    }
  }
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
  insight,
  metric,
  maxValue,
}: {
  readonly insight: VersionInsight;
  readonly metric: MetricDefinition;
  readonly maxValue: number;
}) => {
  const { euiTheme } = useEuiTheme();
  const metricValue = getMetric(insight, metric.id);
  const { value, perDay } = metricValue;
  const { state } = insight.window;
  const comparableValue = getComparableValue(insight, metric);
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
        {metricValue.comparison && (
          <EuiFlexItem grow={false}>
            <ComparisonIndicator metric={metricValue} />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {rate !== null && (
        <EuiText size="xs" color="subdued">
          {rate}
        </EuiText>
      )}
      {isRateSuppressed && (
        <SubduedNote
          label={i18n.translate('xpack.changeHistoryInsights.metric.rateTooShort', {
            defaultMessage: 'Too short for rate',
          })}
          tooltip={i18n.translate('xpack.changeHistoryInsights.metric.rateTooShortTooltip', {
            defaultMessage:
              'This version was live for less than an hour, so a daily rate would be misleading.',
          })}
        />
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

const VersionCell = ({ window }: VersionInsight) => (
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

const ChangedCell = ({ window, actor, changeSummary, action }: VersionInsight) => (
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
  baseline,
  hasMore,
  metricDefinitions,
}: {
  readonly latest: VersionInsight;
  readonly baseline: VersionInsight | undefined;
  readonly hasMore: boolean;
  readonly metricDefinitions: readonly MetricDefinition[];
}) => {
  const latestLabel = getVersionLabel(latest.window);
  const subtitle = baseline
    ? i18n.translate('xpack.changeHistoryInsights.summary.comparedWithPrevious', {
        defaultMessage: '{latest} compared with {previous}',
        values: {
          latest: latestLabel,
          previous: getVersionLabel(baseline.window),
        },
      })
    : hasMore
      ? i18n.translate('xpack.changeHistoryInsights.summary.noPreviousInView', {
          defaultMessage: '{latest}, no earlier active version in this view',
          values: { latest: latestLabel },
        })
      : i18n.translate('xpack.changeHistoryInsights.summary.noPrevious', {
          defaultMessage: '{latest}, no earlier version to compare with',
          values: { latest: latestLabel },
        });

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="changeHistoryInsightsSummary">
      <EuiText size="xs" color="subdued">
        {subtitle}
      </EuiText>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="l" wrap responsive={false}>
        {metricDefinitions.map((metric) => {
          const metricValue = getMetric(latest, metric.id);
          return (
            <EuiFlexItem grow={false} key={metric.id}>
              <EuiStat
                title={formatMetricValue(metricValue.value, metric.format)}
                description={metric.label}
                titleSize="s"
                reverse
              >
                <ComparisonIndicator metric={metricValue} />
              </EuiStat>
            </EuiFlexItem>
          );
        })}
      </EuiFlexGroup>
    </EuiPanel>
  );
};

const InsightsContent = ({
  data: { objectTitle, metricDefinitions, versions, hasMore },
  onRefresh,
  isRefreshing = false,
}: {
  readonly data: ObjectInsightsResponse;
  readonly onRefresh?: () => void;
  readonly isRefreshing?: boolean;
}) => {
  const items = useMemo(() => [...versions], [versions]);
  const latest = versions.find(({ window }) => window.state === 'active');
  const baselineVersionId = latest?.baselineVersionId;
  const baseline =
    baselineVersionId === undefined
      ? undefined
      : versions.find(({ window }) => window.versionId === baselineVersionId);

  const columns = useMemo((): Array<EuiBasicTableColumn<VersionInsight>> => {
    const metricColumns = metricDefinitions.map((metric): EuiBasicTableColumn<VersionInsight> => {
      const maxValue = getMaxValue(versions, metric);
      return {
        name: metric.label,
        render: (insight: VersionInsight) => (
          <MetricCell insight={insight} metric={metric} maxValue={maxValue} />
        ),
      };
    });
    return [
      {
        name: i18n.translate('xpack.changeHistoryInsights.column.version', {
          defaultMessage: 'Version',
        }),
        render: (insight: VersionInsight) => <VersionCell {...insight} />,
      },
      {
        name: i18n.translate('xpack.changeHistoryInsights.column.changed', {
          defaultMessage: 'Changed',
        }),
        render: (insight: VersionInsight) => <ChangedCell {...insight} />,
      },
      {
        name: i18n.translate('xpack.changeHistoryInsights.column.timeLive', {
          defaultMessage: 'Time live',
        }),
        render: ({ window }: VersionInsight) => formatDuration(window.durationMs),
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
              <SummaryBar
                latest={latest}
                baseline={baseline}
                hasMore={hasMore}
                metricDefinitions={metricDefinitions}
              />
              <EuiSpacer size="m" />
            </>
          )}
          <EuiBasicTable<VersionInsight>
            items={items}
            itemId={({ window }) => window.versionId}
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
