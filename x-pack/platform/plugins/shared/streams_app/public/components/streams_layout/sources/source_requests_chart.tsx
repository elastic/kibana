/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { SourceRequestSeriesView } from '../../../services/unit_stats_client/types';
import { StackedBucketsChart } from '../destinations/delivery_chart';

interface SourceRequestBucket {
  x: number;
  accepted: number;
  authentication: number;
  authorization: number;
  throttled: number;
  other: number;
}

/** Every bucket of the window. A bucket with no point had no requests, so it is 0. */
export const toSourceRequestBuckets = ({
  bucketMs,
  window,
  points,
}: SourceRequestSeriesView): SourceRequestBucket[] => {
  const bucketOf = (time: number) => Math.floor(time / bucketMs) * bucketMs;
  const byBucket = new Map(points.map((point) => [bucketOf(Date.parse(point.start)), point]));
  const end = Date.parse(window.end);

  const buckets: SourceRequestBucket[] = [];
  for (let x = bucketOf(Date.parse(window.start)); x < end; x += bucketMs) {
    const point = byBucket.get(x);
    const classes = point ? point.authentication + point.authorization + point.throttled : 0;
    buckets.push({
      x,
      accepted: point ? Math.max(0, point.total - point.failed) : 0,
      authentication: point?.authentication ?? 0,
      authorization: point?.authorization ?? 0,
      throttled: point?.throttled ?? 0,
      other: point ? Math.max(0, point.failed - classes) : 0,
    });
  }
  return buckets;
};

/** The requests of a source in each bucket of the window, as stacked bars. */
export function SourceRequestsChart({
  series,
  onBrushEnd,
  dataTestSubj = 'streamsSourceRequestsChart',
}: {
  series: SourceRequestSeriesView;
  onBrushEnd?: (range: { from: string; to: string }) => void;
  dataTestSubj?: string;
}) {
  const { euiTheme } = useEuiTheme();
  const buckets = useMemo(() => toSourceRequestBuckets(series), [series]);

  const bars = [
    {
      id: 'accepted',
      name: i18n.translate('xpack.streams.sources.requests.chart.accepted', {
        defaultMessage: 'Accepted',
      }),
      color: euiTheme.colors.vis.euiColorVis0,
    },
    {
      id: 'authentication',
      name: i18n.translate('xpack.streams.sources.requests.chart.authentication', {
        defaultMessage: 'Authentication',
      }),
      color: euiTheme.colors.vis.euiColorVisDanger0,
    },
    {
      id: 'authorization',
      name: i18n.translate('xpack.streams.sources.requests.chart.authorization', {
        defaultMessage: 'Authorization',
      }),
      color: euiTheme.colors.vis.euiColorVisWarning0,
    },
    {
      id: 'throttled',
      name: i18n.translate('xpack.streams.sources.requests.chart.throttled', {
        defaultMessage: 'Throttled',
      }),
      color: euiTheme.colors.vis.euiColorVisWarning1,
    },
    {
      id: 'other',
      name: i18n.translate('xpack.streams.sources.requests.chart.other', {
        defaultMessage: 'Other failures',
      }),
      color: euiTheme.colors.vis.euiColorVisGrey1,
    },
  ] as const;

  return (
    <StackedBucketsChart
      buckets={buckets}
      bars={bars}
      window={series.window}
      bucketMs={series.bucketMs}
      onBrushEnd={onBrushEnd}
      dataTestSubj={dataTestSubj}
    />
  );
}
