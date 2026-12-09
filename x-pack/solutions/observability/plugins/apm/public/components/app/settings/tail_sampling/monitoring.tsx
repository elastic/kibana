/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  Axis,
  BarSeries,
  Chart,
  LineSeries,
  niceTimeFormatter,
  Position,
  ScaleType,
  Settings,
} from '@elastic/charts';
import {
  EuiAccordion,
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiCallOut,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiSuperDatePicker,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  useEuiTheme,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { UI_SETTINGS } from '@kbn/data-plugin/common';
import datemath from '@kbn/datemath';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import type { TimePickerQuickRange } from '../../../shared/date_picker/typings';
import { getTimeZone } from '../../../shared/charts/helper/timezone';
import { useApmPluginContext } from '../../../../context/apm_plugin/use_apm_plugin_context';
import type { NewSamplingPolicy } from './add_policy_flyout';

type SamplingPolicy = NewSamplingPolicy;

const KEPT_COLOR = '#36a18a';
const NOT_KEPT_COLOR = '#b7efe6';
const RECEIVED = 6717;
const KEPT = 1203;
const NOT_KEPT = 5220;
const SHARE_KEPT = 19;
const DECISION_BUCKETS = [
  98, 112, 108, 118, 114, 106, 102, 152, 126, 110, 116, 100, 124, 158, 104, 118, 122, 112, 140, 102,
  120, 110, 132, 126, 104, 94,
];
const WAITING_BUCKETS = [
  420, 780, 180, 620, 140, 760, 220, 480, 90, 540, 1280, 380, 980, 2100, 2800, 240,
];
const ORPHAN_NAME = 'managed-tbs-disabled';

const chartStyles = css`
  height: 220px;
`;

interface MatchRow {
  id: string;
  name: string;
  matched: number;
  rate: number;
  missing: boolean;
}

export function MonitoringTabBar({
  selected,
  onSelect,
  rangeFrom,
  rangeTo,
  onTimeChange,
  onRefresh,
  showRange,
}: {
  selected: 'policies' | 'monitoring';
  onSelect: (tab: 'policies' | 'monitoring') => void;
  rangeFrom: string;
  rangeTo: string;
  onTimeChange: (start: string, end: string) => void;
  onRefresh: () => void;
  showRange: boolean;
}) {
  return (
    <EuiFlexGroup
      alignItems="center"
      justifyContent="spaceBetween"
      gutterSize="m"
      responsive={false}
    >
      <EuiFlexItem grow={false}>
        <EuiTabs bottomBorder={false}>
          <EuiTab
            isSelected={selected === 'policies'}
            onClick={() => onSelect('policies')}
            data-test-subj="apmTailSamplingPoliciesTab"
          >
            {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.policiesTab', {
              defaultMessage: 'Policies',
            })}
          </EuiTab>
          <EuiTab
            isSelected={selected === 'monitoring'}
            onClick={() => onSelect('monitoring')}
            data-test-subj="apmTailSamplingMonitoringTab"
          >
            {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.monitoringTab', {
              defaultMessage: 'Monitoring',
            })}
          </EuiTab>
        </EuiTabs>
      </EuiFlexItem>
      {showRange && (
        <EuiFlexItem grow={false}>
          <MonitoringRangeControl
            rangeFrom={rangeFrom}
            rangeTo={rangeTo}
            onTimeChange={onTimeChange}
            onRefresh={onRefresh}
          />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
}

export function MonitoringDashboard({
  samplingOn,
  policies,
  rangeFrom,
  rangeTo,
  refreshedAt,
  impactStale,
  estimatePercent,
  onDismissImpactLag,
}: {
  samplingOn: boolean;
  policies: SamplingPolicy[];
  rangeFrom: string;
  rangeTo: string;
  refreshedAt: number;
  impactStale: boolean;
  estimatePercent: number;
  onDismissImpactLag: () => void;
}) {
  if (!samplingOn) {
    return (
      <EuiEmptyPrompt
        iconType="chartBarVerticalStack"
        title={
          <h3>
            {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.emptyTitle', {
              defaultMessage: 'Sampling is off',
            })}
          </h3>
        }
        body={
          <p>
            {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.emptyBody', {
              defaultMessage:
                'Enable sampling to see which traces are kept and how the sampler is doing.',
            })}
          </p>
        }
      />
    );
  }

  return (
    <>
      {impactStale && (
        <>
          <EuiCallOut color="warning" size="s" iconType="info" onDismiss={onDismissImpactLag}>
            {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.lag', {
              defaultMessage:
                'We estimate {percent} of traces will be kept. The latest changes may not be reflected yet.',
              values: { percent: `${estimatePercent}%` },
            })}
          </EuiCallOut>
          <EuiSpacer size="m" />
        </>
      )}
      <EuiFlexGroup gutterSize="m">
        <Metric
          label={i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.received', {
            defaultMessage: 'Traces received',
          })}
          value={formatCount(RECEIVED)}
        />
        <Metric
          label={i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.kept', {
            defaultMessage: 'Traces kept',
          })}
          value={formatCount(KEPT)}
          tone="success"
        />
        <Metric
          label={i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.notKept', {
            defaultMessage: 'Traces not kept',
          })}
          value={formatCount(NOT_KEPT)}
        />
        <Metric
          label={i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.shareKept', {
            defaultMessage: 'Share kept',
          })}
          value={`${SHARE_KEPT}%`}
        />
      </EuiFlexGroup>
      <EuiSpacer size="l" />
      <EuiPanel hasBorder paddingSize="m" hasShadow={false}>
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.decisionsTitle', {
              defaultMessage: 'Sampling decisions over time',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        <DecisionsChart rangeFrom={rangeFrom} rangeTo={rangeTo} refreshedAt={refreshedAt} />
      </EuiPanel>
      <EuiSpacer size="l" />
      <MonitoringDetails
        policies={policies}
        rangeFrom={rangeFrom}
        rangeTo={rangeTo}
        refreshedAt={refreshedAt}
      />
    </>
  );
}

export function MonitoringShowMore({
  policies,
  rangeFrom,
  rangeTo,
  refreshedAt,
}: {
  policies: SamplingPolicy[];
  rangeFrom: string;
  rangeTo: string;
  refreshedAt: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <EuiSpacer size="m" />
      <EuiAccordion
        id="apmTailSamplingShowMore"
        forceState={open ? 'open' : 'closed'}
        onToggle={setOpen}
        buttonContent={
          open
            ? i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.showLess', {
                defaultMessage: 'Show less',
              })
            : i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.showMore', {
                defaultMessage: 'Show more',
              })
        }
        data-test-subj="apmTailSamplingMonitoringShowMore"
      >
        <EuiSpacer size="m" />
        <MonitoringDetails
          policies={policies}
          rangeFrom={rangeFrom}
          rangeTo={rangeTo}
          refreshedAt={refreshedAt}
        />
      </EuiAccordion>
    </>
  );
}

function MonitoringDetails({
  policies,
  rangeFrom,
  rangeTo,
  refreshedAt,
}: {
  policies: SamplingPolicy[];
  rangeFrom: string;
  rangeTo: string;
  refreshedAt: number;
}) {
  const rows = useMemo(() => matchRows(policies), [policies]);
  const columns = useMemo<Array<EuiBasicTableColumn<MatchRow>>>(
    () => [
      {
        field: 'name',
        name: i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.column.policy', {
          defaultMessage: 'Policy',
        }),
        render: (name: string, row: MatchRow) => (
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>{name}</EuiFlexItem>
            {row.missing && (
              <EuiFlexItem grow={false}>
                <EuiBadge color="default">
                  {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.notInSaved', {
                    defaultMessage: 'Not in the saved policies',
                  })}
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        ),
      },
      {
        field: 'matched',
        name: i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.column.matched', {
          defaultMessage: 'Traces matched',
        }),
        align: 'right',
        render: (matched: number) => formatCount(matched),
      },
      {
        field: 'rate',
        name: i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.column.rate', {
          defaultMessage: 'Match rate',
        }),
        align: 'right',
        render: (rate: number) => formatRate(rate),
      },
    ],
    []
  );

  return (
    <>
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.matchesTitle', {
            defaultMessage: 'Matches per policy',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        <p>
          {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.matchesHelp', {
            defaultMessage:
              'A trace can match several policies, so matches do not add up to the traces kept.',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiBasicTable<MatchRow>
        items={rows}
        columns={columns}
        tableLayout="auto"
        data-test-subj="apmTailSamplingMonitoringMatches"
      />
      <EuiSpacer size="l" />
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.healthTitle', {
            defaultMessage: 'Sampler health',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="m">
        <Metric
          label={i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.dropped', {
            defaultMessage: 'Traces dropped before a decision',
          })}
          value="0"
        />
        <Metric
          label={i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.waiting', {
            defaultMessage: 'Traces waiting for a decision',
          })}
          value="95"
        />
        <Metric
          label={i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.decisionTime', {
            defaultMessage: 'Decision time, p99',
          })}
          value={i18n.translate(
            'xpack.apm.settings.tailBasedSampling.monitoring.decisionTimeValue',
            {
              defaultMessage: '1.5 ms',
            }
          )}
        />
      </EuiFlexGroup>
      <EuiSpacer size="l" />
      <EuiFlexGroup gutterSize="m" alignItems="flexStart">
        <EuiFlexItem>
          <EuiPanel hasBorder paddingSize="m" hasShadow={false}>
            <EuiTitle size="xs">
              <h4>
                {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.droppedChart', {
                  defaultMessage: 'Traces dropped before a decision',
                })}
              </h4>
            </EuiTitle>
            <EuiSpacer size="s" />
            <HealthChart
              rangeFrom={rangeFrom}
              rangeTo={rangeTo}
              refreshedAt={refreshedAt}
              values={WAITING_BUCKETS.map(() => 0)}
              max={1}
            />
          </EuiPanel>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiPanel hasBorder paddingSize="m" hasShadow={false}>
            <EuiTitle size="xs">
              <h4>
                {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.waitingChart', {
                  defaultMessage: 'Traces waiting for a decision',
                })}
              </h4>
            </EuiTitle>
            <EuiSpacer size="s" />
            <HealthChart
              rangeFrom={rangeFrom}
              rangeTo={rangeTo}
              refreshedAt={refreshedAt}
              values={WAITING_BUCKETS}
              max={3000}
            />
          </EuiPanel>
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: 'success' }) {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiFlexItem>
      <EuiPanel hasBorder paddingSize="m" hasShadow={false}>
        <EuiText size="s" color="subdued">
          <p>{label}</p>
        </EuiText>
        <EuiSpacer size="xs" />
        <EuiTitle size="m">
          <h4
            css={
              tone === 'success'
                ? css`
                    color: ${euiTheme.colors.success};
                  `
                : undefined
            }
          >
            {value}
          </h4>
        </EuiTitle>
      </EuiPanel>
    </EuiFlexItem>
  );
}

function MonitoringRangeControl({
  rangeFrom,
  rangeTo,
  onTimeChange,
  onRefresh,
}: {
  rangeFrom: string;
  rangeTo: string;
  onTimeChange: (start: string, end: string) => void;
  onRefresh: () => void;
}) {
  const { core } = useApmPluginContext();
  const commonlyUsedRanges = useMemo(() => {
    const quickRanges =
      core?.uiSettings?.get<TimePickerQuickRange[]>(UI_SETTINGS.TIMEPICKER_QUICK_RANGES) ?? [];
    return quickRanges.map(({ from, to, display }) => ({
      start: from,
      end: to,
      label: display,
    }));
  }, [core?.uiSettings]);

  return (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiSuperDatePicker
          compressed
          start={rangeFrom}
          end={rangeTo}
          onTimeChange={({ start, end }) => onTimeChange(start, end)}
          showUpdateButton={false}
          commonlyUsedRanges={commonlyUsedRanges}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          fill
          iconType="refresh"
          onClick={onRefresh}
          data-test-subj="apmTailSamplingMonitoringRefresh"
        >
          {i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.refresh', {
            defaultMessage: 'Refresh',
          })}
        </EuiButton>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

function DecisionsChart({
  rangeFrom,
  rangeTo,
  refreshedAt,
}: {
  rangeFrom: string;
  rangeTo: string;
  refreshedAt: number;
}) {
  const { core } = useApmPluginContext();
  const baseTheme = useElasticChartsTheme();
  const series = useMemo(
    () => buildBuckets(rangeFrom, rangeTo, refreshedAt, DECISION_BUCKETS),
    [rangeFrom, rangeTo, refreshedAt]
  );
  const kept = series.points.map((point) => ({
    x: point.x,
    y: Math.round(point.y * (SHARE_KEPT / 100)),
  }));
  const notKept = series.points.map((point, index) => ({
    x: point.x,
    y: point.y - kept[index].y,
  }));
  const xFormatter = niceTimeFormatter([series.min, series.max]);

  return (
    <div css={chartStyles}>
      <Chart>
        <Settings
          baseTheme={baseTheme}
          theme={{ background: { color: 'transparent' } }}
          showLegend
          legendPosition={Position.Bottom}
          locale={i18n.getLocale()}
          xDomain={{ min: series.min, max: series.max }}
        />
        <Axis
          id="decisions-x"
          position={Position.Bottom}
          tickFormat={xFormatter}
          gridLine={{ visible: false }}
        />
        <Axis
          id="decisions-y"
          position={Position.Left}
          domain={{ min: 0, max: 180 }}
          ticks={4}
          tickFormat={(value) => String(Math.round(value))}
          gridLine={{ visible: true }}
        />
        <BarSeries
          id="decisions-kept"
          name={i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.seriesKept', {
            defaultMessage: 'Kept',
          })}
          timeZone={getTimeZone(core?.uiSettings)}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['y']}
          stackAccessors={['x']}
          data={kept}
          color={KEPT_COLOR}
        />
        <BarSeries
          id="decisions-not-kept"
          name={i18n.translate('xpack.apm.settings.tailBasedSampling.monitoring.seriesNotKept', {
            defaultMessage: 'Not kept',
          })}
          timeZone={getTimeZone(core?.uiSettings)}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['y']}
          stackAccessors={['x']}
          data={notKept}
          color={NOT_KEPT_COLOR}
        />
      </Chart>
    </div>
  );
}

function HealthChart({
  rangeFrom,
  rangeTo,
  refreshedAt,
  values,
  max,
}: {
  rangeFrom: string;
  rangeTo: string;
  refreshedAt: number;
  values: number[];
  max: number;
}) {
  const { core } = useApmPluginContext();
  const baseTheme = useElasticChartsTheme();
  const series = useMemo(
    () => buildBuckets(rangeFrom, rangeTo, refreshedAt, values),
    [rangeFrom, rangeTo, refreshedAt, values]
  );
  const xFormatter = niceTimeFormatter([series.min, series.max]);

  return (
    <div css={chartStyles}>
      <Chart>
        <Settings
          baseTheme={baseTheme}
          theme={{ background: { color: 'transparent' } }}
          showLegend={false}
          locale={i18n.getLocale()}
          xDomain={{ min: series.min, max: series.max }}
        />
        <Axis
          id="health-x"
          position={Position.Bottom}
          tickFormat={xFormatter}
          gridLine={{ visible: false }}
        />
        <Axis
          id="health-y"
          position={Position.Left}
          domain={{ min: 0, max }}
          ticks={4}
          tickFormat={(value) => String(Math.round(value))}
          gridLine={{ visible: true }}
        />
        <LineSeries
          id="health-line"
          timeZone={getTimeZone(core?.uiSettings)}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['y']}
          data={series.points}
          color={KEPT_COLOR}
        />
      </Chart>
    </div>
  );
}

function buildBuckets(rangeFrom: string, rangeTo: string, refreshedAt: number, values: number[]) {
  const now = new Date(refreshedAt);
  const min =
    datemath.parse(rangeFrom, { forceNow: now })?.valueOf() ?? now.valueOf() - 30 * 60 * 1000;
  const max = datemath.parse(rangeTo, { roundUp: true, forceNow: now })?.valueOf() ?? now.valueOf();
  const step = Math.max(max - min, 60_000) / Math.max(values.length - 1, 1);
  const points = values.map((y, index) => ({ x: min + index * step, y }));
  return { points, min, max: points[points.length - 1]?.x ?? max };
}

function matchRows(policies: SamplingPolicy[]): MatchRow[] {
  const rows = policies.map((policy, index) => {
    const stats = statsFor(policy, index);
    return {
      id: policy.id,
      name: policy.name,
      matched: stats.matched,
      rate: stats.rate,
      missing: false,
    };
  });
  if (!rows.some((row) => row.name === ORPHAN_NAME)) {
    rows.push({
      id: ORPHAN_NAME,
      name: ORPHAN_NAME,
      matched: 58,
      rate: 100,
      missing: true,
    });
  }
  return rows;
}

function statsFor(policy: SamplingPolicy, index: number): { matched: number; rate: number } {
  if (policy.draft.type === 'status') {
    return { matched: 22, rate: 0.3 };
  }
  if (policy.draft.type === 'slow') {
    return { matched: 607, rate: 9.5 };
  }
  return { matched: Math.max(80, 586 - index * 40), rate: 9.2 };
}

function formatCount(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

function formatRate(rate: number): string {
  return `${Number.isInteger(rate) ? String(rate) : rate.toFixed(1)}%`;
}
