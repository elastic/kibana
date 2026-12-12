/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DeliverySeriesView } from '../../../services/unit_stats_client/types';
import { StackedBucketsChart } from '../charts/stacked_buckets_chart';

interface DeliveryBucket {
  x: number;
  delivered: number;
  authentication: number;
  authorization: number;
  other: number;
}

/**
 * Every bucket of the window, in order, with the counts split into what was delivered, the two
 * failure classes and the failures of other causes. A bucket with no point had no attempts, so it
 * is 0. The buckets are on the grid of `bucketMs` that the series uses.
 */
export const toDeliveryBuckets = ({
  bucketMs,
  window,
  points,
}: DeliverySeriesView): DeliveryBucket[] => {
  const bucketOf = (time: number) => Math.floor(time / bucketMs) * bucketMs;
  const byBucket = new Map(points.map((point) => [bucketOf(Date.parse(point.start)), point]));
  const end = Date.parse(window.end);

  const buckets: DeliveryBucket[] = [];
  for (let x = bucketOf(Date.parse(window.start)); x < end; x += bucketMs) {
    const point = byBucket.get(x);
    buckets.push({
      x,
      delivered: point ? Math.max(0, point.total - point.failed) : 0,
      authentication: point?.authentication ?? 0,
      authorization: point?.authorization ?? 0,
      other: point ? Math.max(0, point.failed - point.authentication - point.authorization) : 0,
    });
  }
  return buckets;
};

/**
 * What was attempted per bucket. The delivered bars have the color of the documents chart, so the
 * two read alike.
 */
export function DeliveryChart({
  series,
  onBrushEnd,
  dataTestSubj = 'streamsDestinationDeliveryChart',
}: {
  series: DeliverySeriesView;
  onBrushEnd?: (range: { from: string; to: string }) => void;
  dataTestSubj?: string;
}) {
  const { euiTheme } = useEuiTheme();
  const buckets = useMemo(() => toDeliveryBuckets(series), [series]);

  const bars = [
    {
      id: 'delivered',
      name: i18n.translate('xpack.streams.unitStats.deliveryChart.delivered', {
        defaultMessage: 'Delivered',
      }),
      color: euiTheme.colors.vis.euiColorVis0,
    },
    {
      id: 'authentication',
      name: i18n.translate('xpack.streams.unitStats.deliveryChart.authentication', {
        defaultMessage: 'Authentication',
      }),
      color: euiTheme.colors.vis.euiColorVisDanger0,
    },
    {
      id: 'authorization',
      name: i18n.translate('xpack.streams.unitStats.deliveryChart.authorization', {
        defaultMessage: 'Authorization',
      }),
      color: euiTheme.colors.vis.euiColorVisWarning0,
    },
    {
      id: 'other',
      name: i18n.translate('xpack.streams.unitStats.deliveryChart.other', {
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
