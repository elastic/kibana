/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BUCKET_COLUMN, ENTITY_ID_COLUMN } from '../generator';
import type { OutputColumn } from '../generator';
import type { MetricSeriesByEntityId, MetricSeriesPoint } from '../../../common';
import type { PlanResult } from './types';
import { asNumber } from './utils';

/** The series of every entity and metric with a value, and the count of rows dropped. */
export interface MetricSeriesMergeResult {
  timeseries: MetricSeriesByEntityId;
  /** Rows dropped because their `entity.id` or `bucket` was null, missing or not a string. */
  droppedRows: number;
}

interface SuppliedSeries {
  supplyingPlanIndex: number;
  points: MetricSeriesPoint[];
}

const compareBucketStarts = (first: MetricSeriesPoint, second: MetricSeriesPoint): number =>
  Date.parse(first.x) - Date.parse(second.x);

/** Returns one series per entity and metric, taken whole from the first plan in plan order with a numeric value for it. */
export const mergeMetricSeries = (
  results: PlanResult[],
  columns: OutputColumn[]
): MetricSeriesMergeResult => {
  const metricNames = columns.filter(({ kind }) => kind === 'metric').map(({ name }) => name);
  const orderedPlans = [...results].sort((a, b) => a.plan.index - b.plan.index);
  const seriesByEntityId = new Map<string, Map<string, SuppliedSeries>>();
  let droppedRows = 0;

  orderedPlans.forEach(({ plan, rows }) => {
    rows.forEach((row) => {
      const entityId = row[ENTITY_ID_COLUMN];
      const bucketStart = row[BUCKET_COLUMN];
      if (typeof entityId !== 'string' || typeof bucketStart !== 'string') {
        droppedRows += 1;
        return;
      }
      const seriesByMetric = seriesByEntityId.get(entityId) ?? new Map<string, SuppliedSeries>();
      seriesByEntityId.set(entityId, seriesByMetric);

      metricNames.forEach((metric) => {
        const value = asNumber(Object.hasOwn(row, metric) ? row[metric] : undefined);
        if (value === null) {
          return;
        }
        const series = seriesByMetric.get(metric) ?? {
          supplyingPlanIndex: plan.index,
          points: [],
        };
        if (series.supplyingPlanIndex !== plan.index) {
          return;
        }
        series.points.push({ x: bucketStart, y: value });
        seriesByMetric.set(metric, series);
      });
    });
  });

  const mergedTimeseries = Object.fromEntries(
    [...seriesByEntityId].flatMap(([entityId, seriesByMetric]) => {
      const pointsByMetric = metricNames.flatMap((metric) => {
        const suppliedSeries = seriesByMetric.get(metric);
        return suppliedSeries
          ? [[metric, suppliedSeries.points.sort(compareBucketStarts)] as const]
          : [];
      });
      return pointsByMetric.length > 0
        ? [[entityId, Object.fromEntries(pointsByMetric)] as const]
        : [];
    })
  );

  return { timeseries: mergedTimeseries, droppedRows };
};
