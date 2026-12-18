/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  Axis,
  BarSeries,
  Chart,
  Partition,
  PartitionLayout,
  Position,
  ScaleType,
  Settings,
} from '@elastic/charts';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiPanel,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { useKibana } from '../../../common/lib/kibana';
import type { DetonationRow, DetonationVerdict } from './detonation_rows';
import * as i18n from './translations';

const CHART_HEIGHT = 180;
const DONUT_SIZE = 160;
/** Color of the Malicious verdict, also used for the indicator and coverage gap bars. */
const MALICIOUS_COLOR = '#d76d55';
const VERDICTS: DetonationVerdict[] = ['Malicious', 'Suspicious', 'Benign'];

const WidgetPanel = memo(
  ({
    title,
    subtitle,
    children,
    testId,
  }: {
    title: string;
    subtitle?: string;
    children: React.ReactNode;
    testId: string;
  }) => (
    <EuiPanel hasBorder hasShadow={false} paddingSize="m" data-test-subj={testId}>
      <EuiTitle size="xxs">
        <h3>{title}</h3>
      </EuiTitle>
      {subtitle && (
        <EuiText size="xs" color="subdued">
          {subtitle}
        </EuiText>
      )}
      <div css={{ marginTop: 8 }}>{children}</div>
    </EuiPanel>
  )
);
WidgetPanel.displayName = 'WidgetPanel';

interface DonutDatum {
  label: string;
  count: number;
  color: string;
}

/** Thin donut with the total in the middle and a legend with counts on the right. */
const Donut = memo(
  ({ data, totalLabel, testId }: { data: DonutDatum[]; totalLabel: string; testId: string }) => {
    const baseTheme = useElasticChartsTheme();
    const total = data.reduce((sum, d) => sum + d.count, 0);
    const colorByLabel = useMemo(() => new Map(data.map((d) => [d.label, d.color])), [data]);
    return (
      <EuiFlexGroup
        direction="column"
        gutterSize="s"
        alignItems="flexStart"
        justifyContent="center"
        responsive={false}
        css={{ minHeight: CHART_HEIGHT }}
        data-test-subj={testId}
      >
        <EuiFlexItem grow={false} css={{ alignSelf: 'center' }}>
          <div css={{ position: 'relative', width: DONUT_SIZE, height: DONUT_SIZE }}>
            <Chart size={{ width: DONUT_SIZE, height: DONUT_SIZE }}>
              <Settings
                baseTheme={baseTheme}
                showLegend={false}
                theme={{
                  partition: {
                    emptySizeRatio: 0.82,
                    outerSizeRatio: 1,
                    linkLabel: { maximumSection: 0 },
                    sectorLineWidth: 2,
                  },
                }}
              />
              <Partition
                id={`${testId}Partition`}
                data={data}
                layout={PartitionLayout.sunburst}
                valueAccessor={(d: DonutDatum) => d.count}
                layers={[
                  {
                    groupByRollup: (d: DonutDatum) => d.label,
                    nodeLabel: () => '',
                    shape: { fillColor: (key: unknown) => colorByLabel.get(String(key)) ?? '#ccc' },
                  },
                ]}
              />
            </Chart>
            <div
              css={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
              }}
            >
              <EuiText size="s" textAlign="center">
                <strong>{total}</strong>
                <br />
                {totalLabel}
              </EuiText>
            </div>
          </div>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
            {data.map((d) => (
              <EuiFlexItem grow={false} key={d.label}>
                <EuiHealth color={d.color} textSize="xs">
                  {`${d.label} · ${d.count}`}
                </EuiHealth>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }
);
Donut.displayName = 'Donut';

export const getFileType = (fileName: string): string => {
  const name = fileName.toLowerCase();
  if (/\.(exe|msi|bin)(\.|$)/.test(name) || name.endsWith('.exe')) return 'EXE';
  if (/\.(dll|sys)$/.test(name)) return 'DLL/SYS';
  if (/\.(docx?|docm|xlsx?|xlsm|pptx?)$/.test(name)) return 'Office';
  if (name.endsWith('.pdf')) return 'PDF';
  if (/\.(zip|rar|7z)$/.test(name)) return 'Archive';
  if (/\.(sh|js|ps1|crx)$/.test(name)) return 'Script';
  return 'Other';
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Start of the day (UTC) of an ISO date, as epoch ms. */
const dayStart = (iso: string) => {
  const d = new Date(iso);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

interface BarListItem {
  label: string;
  count: number;
  /** Optional type shown as a small badge before the label. */
  type?: string;
}

/** Fake rules that fired in detonations but are disabled in the environment. */
const COVERAGE_GAPS: BarListItem[] = [
  { label: 'Suspicious Process Injection via CreateRemoteThread', count: 12 },
  { label: 'Scheduled Task Created by Unsigned Binary', count: 9 },
  { label: 'Registry Run Key Modification by Unsigned Process', count: 7 },
  { label: 'Outbound Connection to Known C2 Infrastructure', count: 5 },
  { label: 'PowerShell Encoded Command Execution', count: 4 },
];

/** Fake indicators seen across malicious samples. */
const TOP_INDICATORS: BarListItem[] = [
  { label: '185.220.101.47', type: 'IP', count: 14 },
  { label: 'Win32_NukeBot', type: 'YARA', count: 11 },
  { label: 'update-cdn.cloud-sync.biz', type: 'Domain', count: 9 },
  { label: 'NukeBot', type: 'Family', count: 8 },
  { label: 'c2.freshmarket-api.net', type: 'Domain', count: 5 },
];

/** Horizontal bars: label (with optional type) on top, a bar proportional to the count, and the count. */
const BarList = memo(({ items, testId }: { items: BarListItem[]; testId: string }) => {
  const { euiTheme } = useEuiTheme();
  const max = Math.max(...items.map((item) => item.count));
  return (
    <div
      css={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: CHART_HEIGHT }}
      data-test-subj={testId}
    >
      {items.map(({ label, count, type }) => (
        <div key={label}>
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            {type && (
              <EuiFlexItem grow={false}>
                <EuiBadge color="hollow">{type}</EuiBadge>
              </EuiFlexItem>
            )}
            <EuiFlexItem css={{ minWidth: 0 }}>
              <EuiText
                size="xs"
                css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                title={label}
              >
                {label}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem>
              <div
                css={{
                  height: 8,
                  borderRadius: 4,
                  background: euiTheme.colors.lightShade,
                  overflow: 'hidden',
                }}
              >
                <div
                  css={{
                    height: '100%',
                    width: `${(count / max) * 100}%`,
                    borderRadius: 4,
                    background: MALICIOUS_COLOR,
                  }}
                />
              </div>
            </EuiFlexItem>
            <EuiFlexItem grow={false} css={{ minWidth: 24, textAlign: 'right' }}>
              <EuiText size="xs">
                <strong>{count}</strong>
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </div>
      ))}
    </div>
  );
});
BarList.displayName = 'BarList';

interface DetonateWidgetsProps {
  rows: DetonationRow[];
}

/** Analytics widgets above the detonations table: verdict breakdown, top submitters and trend. */
const WidgetsGrid = memo(({ rows }: DetonateWidgetsProps) => {
  const { euiTheme } = useEuiTheme();
  const baseTheme = useElasticChartsTheme();

  const verdictColors = useMemo<Record<DetonationVerdict, string>>(
    () => ({
      Malicious: MALICIOUS_COLOR,
      Suspicious: '#d1c066',
      Benign: '#6db19a',
    }),
    []
  );

  const verdictData = useMemo(
    () =>
      VERDICTS.map((verdict) => ({
        label: verdict,
        color: verdictColors[verdict],
        count: rows.filter((row) => row.verdict === verdict).length,
      })).filter((d) => d.count > 0),
    [rows, verdictColors]
  );

  // One point per day and verdict, stacked into a bar per day. Detonations without a verdict yet
  // (still running) are not counted.
  const trendData = useMemo(() => {
    const counts = new Map<string, { x: number; verdict: DetonationVerdict; y: number }>();
    rows.forEach((row) => {
      if (!row.verdict) {
        return;
      }
      const x = dayStart(row.submitted);
      const key = `${x}-${row.verdict}`;
      const existing = counts.get(key);
      if (existing) {
        existing.y += 1;
      } else {
        counts.set(key, { x, verdict: row.verdict, y: 1 });
      }
    });
    return [...counts.values()].sort((a, b) => a.x - b.x);
  }, [rows]);

  return (
    <EuiFlexGroup gutterSize="m" responsive data-test-subj="detonateWidgets">
      <EuiFlexItem>
        <WidgetPanel title={i18n.WIDGET_VERDICTS} testId="detonateWidgetVerdicts">
          <Donut
            data={verdictData}
            totalLabel={i18n.WIDGET_DETONATIONS}
            testId="detonateVerdictDonut"
          />
        </WidgetPanel>
      </EuiFlexItem>
      <EuiFlexItem>
        <WidgetPanel
          title={i18n.WIDGET_COVERAGE_GAPS}
          subtitle={i18n.WIDGET_COVERAGE_GAPS_SUBTITLE}
          testId="detonateWidgetCoverageGaps"
        >
          <BarList items={COVERAGE_GAPS} testId="detonateCoverageGaps" />
        </WidgetPanel>
      </EuiFlexItem>
      <EuiFlexItem>
        <WidgetPanel
          title={i18n.WIDGET_TOP_INDICATORS}
          subtitle={i18n.WIDGET_TOP_INDICATORS_SUBTITLE}
          testId="detonateWidgetTopIndicators"
        >
          <BarList items={TOP_INDICATORS} testId="detonateTopIndicators" />
        </WidgetPanel>
      </EuiFlexItem>
      <EuiFlexItem>
        <WidgetPanel title={i18n.WIDGET_TREND} testId="detonateWidgetTrend">
          <Chart size={{ height: CHART_HEIGHT }} data-test-subj="detonateTrendChart">
            <Settings baseTheme={baseTheme} showLegend={false} xDomain={{ minInterval: DAY_MS }} />
            <Axis
              id="time"
              position={Position.Bottom}
              tickFormat={(v) =>
                new Date(v).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  timeZone: 'UTC',
                })
              }
            />
            <Axis id="count" position={Position.Left} integersOnly />
            <BarSeries
              id="trend"
              name={i18n.WIDGET_DETONATIONS}
              data={trendData}
              xAccessor="x"
              yAccessors={['y']}
              splitSeriesAccessors={['verdict']}
              stackAccessors={['x']}
              xScaleType={ScaleType.Time}
              yScaleType={ScaleType.Linear}
              color={({ seriesKeys }) =>
                verdictColors[seriesKeys[0] as DetonationVerdict] ?? euiTheme.colors.primary
              }
            />
          </Chart>
          <EuiFlexGroup
            gutterSize="m"
            justifyContent="center"
            responsive={false}
            wrap
            data-test-subj="detonateTrendLegend"
          >
            {VERDICTS.map((verdict) => (
              <EuiFlexItem grow={false} key={verdict}>
                <EuiHealth color={verdictColors[verdict]} textSize="xs">
                  {verdict}
                </EuiHealth>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </WidgetPanel>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
});
WidgetsGrid.displayName = 'WidgetsGrid';

const WIDGETS_EXPANDED_STORAGE_KEY = 'securitySolution.detonate.widgetsExpanded';
const VERDICT_COLORS: Record<DetonationVerdict, string> = {
  Malicious: MALICIOUS_COLOR,
  Suspicious: '#d1c066',
  Benign: '#6db19a',
};

/** One row with the numbers of the summary charts, shown when they are collapsed. */
const WidgetsSummary = memo(({ rows }: DetonateWidgetsProps) => {
  const { euiTheme } = useEuiTheme();
  const topGap = COVERAGE_GAPS[0];
  const topIndicator = TOP_INDICATORS[0];
  const dividerStyles = {
    borderInlineStart: `1px solid ${euiTheme.colors.lightShade}`,
    paddingInlineStart: euiTheme.size.l,
  };

  return (
    <EuiFlexGroup alignItems="center" gutterSize="l" wrap data-test-subj="detonateWidgetsSummary">
      <EuiFlexItem grow={false}>
        <EuiFlexGroup gutterSize="m" responsive={false} data-test-subj="detonateWidgetsVerdicts">
          {VERDICTS.map((verdict) => (
            <EuiFlexItem grow={false} key={verdict}>
              <EuiHealth color={VERDICT_COLORS[verdict]}>
                <EuiText size="xs">
                  {`${verdict}: ${rows.filter((row) => row.verdict === verdict).length}`}
                </EuiText>
              </EuiHealth>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ ...dividerStyles, maxWidth: 380 }}>
        <EuiText size="xs" className="eui-textTruncate" data-test-subj="detonateWidgetsTopGap">
          <strong>{i18n.WIDGETS_TOP_GAP}</strong>
          {topGap.label}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ ...dividerStyles, maxWidth: 320 }}>
        <EuiText
          size="xs"
          className="eui-textTruncate"
          data-test-subj="detonateWidgetsTopIndicator"
        >
          <strong>{i18n.WIDGETS_TOP_INDICATOR}</strong>
          {`${topIndicator.type} ${topIndicator.label}`}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
});
WidgetsSummary.displayName = 'WidgetsSummary';

/**
 * Analytics widgets above the detonations table, in a panel that collapses to one row with the
 * main numbers, like the charts of the Alerts page. The choice is remembered.
 */
export const DetonateWidgets = memo(({ rows }: DetonateWidgetsProps) => {
  const { storage } = useKibana().services;
  const [isExpanded, setIsExpanded] = useState<boolean>(
    () => storage.get(WIDGETS_EXPANDED_STORAGE_KEY) ?? true
  );
  const toggle = useCallback(() => {
    setIsExpanded((expanded) => {
      storage.set(WIDGETS_EXPANDED_STORAGE_KEY, !expanded);
      return !expanded;
    });
  }, [storage]);

  const toggleLabel = isExpanded ? i18n.WIDGETS_COLLAPSE : i18n.WIDGETS_EXPAND;
  const toggleButton = (
    <EuiToolTip content={toggleLabel} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType={isExpanded ? 'chevronSingleDown' : 'chevronSingleRight'}
        color="text"
        aria-label={toggleLabel}
        aria-expanded={isExpanded}
        onClick={toggle}
        data-test-subj="detonateWidgetsToggle"
      />
    </EuiToolTip>
  );

  return (
    <EuiPanel hasBorder hasShadow={false} paddingSize="s" data-test-subj="detonateWidgetsPanel">
      {isExpanded ? (
        <>
          {toggleButton}
          <WidgetsGrid rows={rows} />
        </>
      ) : (
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>{toggleButton}</EuiFlexItem>
          <EuiFlexItem>
            <WidgetsSummary rows={rows} />
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
    </EuiPanel>
  );
});
DetonateWidgets.displayName = 'DetonateWidgets';
