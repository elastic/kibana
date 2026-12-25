/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  Chart,
  type ElementClickListener,
  Heatmap,
  type HeatmapElementEvent,
  type HeatmapStyle,
  timeFormatter,
  Predicate,
  type RecursivePartial,
  ScaleType,
  Settings,
} from '@elastic/charts';
import { EuiFlexGroup, EuiLoadingChart, euiPaletteWarm } from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import type { CoreStart } from '@kbn/core/public';
import { SEVERITY_LABELS } from '@kbn/agentic-investigations-common';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { getTimeZone } from '@kbn/visualization-utils';
import {
  INVESTIGATION_SEVERITIES,
  isInvestigationSeverity,
  type InvestigationSeverity,
  type InvestigationSeverityBucket,
} from '../../../common';
import {
  type InvestigationsHeatmapFilters,
  toSeverityBucketsQuery,
  useSeverityBuckets,
} from './use_severity_buckets';
import { HEATMAP_ARIA_LABEL, HEATMAP_ERROR_TITLE, HEATMAP_NAME } from './translations';

const HEATMAP_HEIGHT = 200;
const DAY_SECONDS = 86400;
const SEVERITY_ROWS = [...INVESTIGATION_SEVERITIES].reverse();
const [LOW_COLOR, MEDIUM_COLOR, HIGH_COLOR, TOP_COLOR] = euiPaletteWarm(4);
const COUNT_BANDS = [
  { start: 1, end: 2, color: LOW_COLOR },
  { start: 2, end: 5, color: MEDIUM_COLOR },
  { start: 5, end: 10, color: HIGH_COLOR },
  { start: 10, end: Infinity, color: TOP_COLOR },
];

const heatmapStyle: RecursivePartial<HeatmapStyle> = {
  brushTool: { visible: false },
  cell: { maxWidth: 'fill', label: { visible: false } },
};

/** The table filter change for a clicked cell. */
export interface HeatmapCellFilter {
  severity: InvestigationSeverity;
  createdAfter: string;
  createdBefore: string;
}

export interface HeatmapCell {
  x: string;
  y: InvestigationSeverity;
  value: number | null;
}

/** One cell per bucket and severity. A zero count is `null`, so the cell stays empty and unclickable. */
export const toHeatmapData = (buckets: InvestigationSeverityBucket[]): HeatmapCell[] =>
  buckets.flatMap(({ start, counts }) =>
    SEVERITY_ROWS.map((severity) => ({ x: start, y: severity, value: counts[severity] || null }))
  );

/**
 * The inclusive created range of a bucket: its start to 1 ms before the next bucket, or the
 * range end for the last bucket.
 */
export const toCellFilter = (
  buckets: InvestigationSeverityBucket[],
  index: number,
  severity: InvestigationSeverity,
  rangeEnd: string
): HeatmapCellFilter => {
  const next = buckets[index + 1];
  return {
    severity,
    createdAfter: buckets[index].start,
    createdBefore: next ? new Date(Date.parse(next.start) - 1).toISOString() : rangeEnd,
  };
};

const isHeatmapElementEvent = (
  event: Parameters<ElementClickListener>[0][number]
): event is HeatmapElementEvent => Array.isArray(event) && 'yIndex' in event[0];

interface InvestigationsHeatmapProps {
  filters: InvestigationsHeatmapFilters;
  onCellClick: (filter: HeatmapCellFilter) => void;
}

/** Investigations started per time bucket and severity, for the table filters. */
export const InvestigationsHeatmap = ({ filters, onCellClick }: InvestigationsHeatmapProps) => {
  const { data, isError } = useSeverityBuckets(filters);
  const baseTheme = useElasticChartsTheme();
  const { uiSettings } = useKibana<CoreStart>().services;

  if (isError && !data) {
    return <KbnDangerCallout size="s" title={HEATMAP_ERROR_TITLE} />;
  }

  if (!data) {
    return (
      <EuiFlexGroup justifyContent="center" alignItems="center" css={{ height: HEATMAP_HEIGHT }}>
        <EuiLoadingChart size="xl" />
      </EuiFlexGroup>
    );
  }

  const { buckets } = data;
  const { bucket_size_seconds: bucketSeconds } = toSeverityBucketsQuery(filters);
  const formatTime = timeFormatter(bucketSeconds < DAY_SECONDS ? 'MM-DD HH:mm' : 'YYYY-MM-DD');
  const timeZone = getTimeZone(uiSettings);

  const handleElementClick: ElementClickListener = ([event]) => {
    if (!event || !isHeatmapElementEvent(event)) {
      return;
    }
    const [{ datum }] = event;
    const index = buckets.findIndex(({ start }) => start === datum.x);
    if (index === -1 || !isInvestigationSeverity(datum.y)) {
      return;
    }
    onCellClick(toCellFilter(buckets, index, datum.y, filters.createdBefore));
  };

  return (
    <div css={{ height: HEATMAP_HEIGHT }} data-test-subj="investigationsHeatmap">
      <Chart>
        <Settings
          baseTheme={baseTheme}
          theme={{ heatmap: heatmapStyle }}
          ariaLabel={HEATMAP_ARIA_LABEL}
          onElementClick={handleElementClick}
        />
        <Heatmap
          id="investigationsHeatmap"
          name={HEATMAP_NAME}
          data={toHeatmapData(buckets)}
          xAccessor="x"
          yAccessor="y"
          valueAccessor="value"
          xScale={{ type: ScaleType.Ordinal, sort: Predicate.DataIndex }}
          yScale={{ type: ScaleType.Ordinal, sort: Predicate.DataIndex }}
          colorScale={{ type: 'bands', bands: COUNT_BANDS }}
          xAxisLabelName=""
          xAxisShowOverlappingLabels={false}
          xAxisLabelFormatter={(value) => formatTime(Date.parse(String(value)), { timeZone })}
          yAxisLabelName=""
          yAxisLabelFormatter={(value) =>
            isInvestigationSeverity(value) ? SEVERITY_LABELS[value] : String(value)
          }
        />
      </Chart>
    </div>
  );
};
