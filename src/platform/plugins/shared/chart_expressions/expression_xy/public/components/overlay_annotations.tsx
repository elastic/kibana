/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import type { LineAnnotationEvent, RectAnnotationEvent } from '@elastic/charts';
import { getAccessorByDimension } from '@kbn/chart-expressions-common';
import {
  AvailableAnnotationIcons,
  type AvailableAnnotationIcon,
} from '@kbn/event-annotation-common';
import type {
  ManualRangeEventAnnotationRow,
  PointEventAnnotationRow,
} from '@kbn/event-annotation-plugin/common';
import type { DatatableColumn } from '@kbn/expressions-plugin/common';
import type { FormatFactory } from '@kbn/field-formats-plugin/common';
import type {
  CommonXYDataLayerConfig,
  MergedAnnotation,
  XYAnnotationsOverlay,
  XYOverlay,
  XYOverlayAccessor,
  XYOverlayDatum,
} from '../../common';
import { mapAnnotationClickEvents } from '../helpers/annotation_click';
import type { OverlayAnnotationClickEvent } from '../types';
import { Annotations, type AnnotationsProps, getAnnotationsGroupedByInterval } from './annotations';

/** Same cap as the ES|QL annotation fetch: the rest of a bucket shows as "+N more" in the tooltip. */
const ROWS_PER_BUCKET = 10;
const ROW_ID_PREFIX = 'xy-overlay-annotation';
const DEFAULT_ICON: AvailableAnnotationIcon = 'triangle';

const ANNOTATION_ICONS: ReadonlySet<string> = new Set(Object.values(AvailableAnnotationIcons));

const isAnnotationIcon = (icon: string | undefined): icon is AvailableAnnotationIcon =>
  icon !== undefined && ANNOTATION_ICONS.has(icon);

export const isAnnotationsOverlay = (overlay: XYOverlay): overlay is XYAnnotationsOverlay =>
  overlay.type === 'annotations';

/** The rows and lookups needed to draw one annotations overlay and to route its clicks. */
export interface OverlayAnnotationSet {
  readonly overlay: XYAnnotationsOverlay;
  readonly groupedLineAnnotations: MergedAnnotation[];
  readonly rangeAnnotations: ManualRangeEventAnnotationRow[];
  readonly columns: DatatableColumn[];
  /** The provider's original row for each annotation row id, sent back on click. */
  readonly datumsByRowId: ReadonlyMap<string, XYOverlayDatum>;
}

type OverlayAnnotationClickData = OverlayAnnotationClickEvent['data'];

const toMs = (value: unknown): number | undefined => {
  const ms = typeof value === 'number' ? value : Date.parse(String(value));
  return Number.isFinite(ms) ? ms : undefined;
};

const readTime = (accessor: XYOverlayAccessor, datum: XYOverlayDatum): number | undefined =>
  toMs(typeof accessor === 'function' ? accessor(datum) : datum[accessor]);

/** The start of every X bucket the layer draws, ascending, so markers line up with bars. */
const getLayerBuckets = ({ table, xAccessor }: CommonXYDataLayerConfig): number[] => {
  const xColumnId = xAccessor ? getAccessorByDimension(xAccessor, table.columns) : undefined;
  if (!xColumnId) {
    return [];
  }
  const buckets = table.rows.flatMap((row) => {
    const ms = toMs(row[xColumnId]);
    return ms === undefined ? [] : [ms];
  });
  return [...new Set(buckets)].sort((a, b) => a - b);
};

/** The last bucket that starts at or before `time`; `time` itself when it is before every bucket. */
const snapToBucket = (buckets: readonly number[], time: number): number => {
  let low = 0;
  let high = buckets.length - 1;
  let snapped = time;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (buckets[middle] <= time) {
      snapped = buckets[middle];
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return snapped;
};

/** Tooltip columns are namespaced per overlay so two overlays never share a column id. */
const getFieldColumnId = (overlayIndex: number, name: string): string =>
  `field:${JSON.stringify([overlayIndex, name])}`;

/** Keeps the first rows of each bucket and records how many were left out on the last kept row. */
const limitRowsPerBucket = <
  T extends { type: string; time: string; bucket: number; skippedCount?: number }
>(
  rows: readonly T[]
): T[] => {
  const kept: T[] = [];
  const counts = new Map<string, number>();
  const lastKept = new Map<string, T>();
  for (const row of [...rows].sort((a, b) => a.time.localeCompare(b.time))) {
    const key = `${row.type}:${row.bucket}`;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count <= ROWS_PER_BUCKET) {
      kept.push(row);
      lastKept.set(key, row);
    } else {
      const last = lastKept.get(key);
      if (last) {
        last.skippedCount = count - ROWS_PER_BUCKET;
      }
    }
  }
  return kept;
};

interface GetOverlayAnnotationSetsParams {
  readonly overlays: readonly XYOverlay[];
  readonly dataLayers: readonly CommonXYDataLayerConfig[];
  readonly formatFactory: FormatFactory;
  readonly timeFormat: string;
  readonly isDarkMode: boolean;
}

/**
 * Turns annotations overlays into the rows the chart's annotation renderer draws. Overlays whose layer
 * is not drawn are dropped. Call it only for time charts.
 */
export const getOverlayAnnotationSets = ({
  overlays,
  dataLayers,
  formatFactory,
  timeFormat,
  isDarkMode,
}: GetOverlayAnnotationSetsParams): OverlayAnnotationSet[] =>
  overlays.flatMap((overlay, overlayIndex) => {
    if (!isAnnotationsOverlay(overlay)) {
      return [];
    }
    const layer = dataLayers.find(({ layerId }) => layerId === overlay.layerId);
    if (!layer) {
      return [];
    }

    const buckets = getLayerBuckets(layer);
    const { style = {}, tooltipColumns = [] } = overlay;
    const icon = isAnnotationIcon(style.icon) ? style.icon : DEFAULT_ICON;
    const columns: DatatableColumn[] = tooltipColumns.map((name) => ({
      id: getFieldColumnId(overlayIndex, name),
      name,
      meta: { type: 'string' },
    }));
    const datumsByRowId = new Map<string, XYOverlayDatum>();
    const pointRows: Array<PointEventAnnotationRow & { bucket: number }> = [];
    const rangeRows: Array<ManualRangeEventAnnotationRow & { bucket: number }> = [];

    overlay.data.forEach((datum, datumIndex) => {
      const start = readTime(overlay.timeAccessor, datum);
      if (start === undefined) {
        return;
      }
      const end = overlay.endTimeAccessor ? readTime(overlay.endTimeAccessor, datum) : undefined;
      const id = `${ROW_ID_PREFIX}-${overlayIndex}-${datumIndex}`;
      const bucket = snapToBucket(buckets, start);
      const label =
        typeof overlay.label === 'function' ? overlay.label(datum) : overlay.label ?? overlay.title;
      const fields: Record<string, unknown> = Object.fromEntries(
        tooltipColumns.map((name) => [getFieldColumnId(overlayIndex, name), datum[name]])
      );
      datumsByRowId.set(id, datum);

      if (end !== undefined && end >= start) {
        rangeRows.push({
          ...fields,
          id,
          type: 'range',
          time: new Date(start).toISOString(),
          endTime: new Date(end).toISOString(),
          label,
          color: style.color,
          outside: false,
          bucket,
        });
        return;
      }
      pointRows.push({
        ...fields,
        id,
        type: 'point',
        time: new Date(start).toISOString(),
        timebucket: new Date(bucket).toISOString(),
        label,
        color: style.color,
        icon,
        lineStyle: style.lineStyle,
        lineWidth: style.lineWidth,
        textVisibility: false,
        bucket,
      });
    });

    return [
      {
        overlay,
        groupedLineAnnotations: getAnnotationsGroupedByInterval(
          limitRowsPerBucket(pointRows),
          undefined,
          columns,
          formatFactory,
          timeFormat,
          isDarkMode
        ),
        rangeAnnotations: limitRowsPerBucket(rangeRows),
        columns,
        datumsByRowId,
      },
    ];
  });

/** Returns the clickable overlay rows hit by an annotation click, one entry per overlay. */
export const getClickedOverlayAnnotations = (
  sets: readonly OverlayAnnotationSet[],
  lines: LineAnnotationEvent[],
  rects: RectAnnotationEvent[]
): OverlayAnnotationClickData[] =>
  sets.flatMap(({ overlay, groupedLineAnnotations, rangeAnnotations, datumsByRowId }) => {
    if (!overlay.clickable) {
      return [];
    }
    const data = mapAnnotationClickEvents({
      lines,
      rects,
      groupedLineAnnotations,
      rangeAnnotations,
    }).flatMap(({ id }) => {
      const datum = datumsByRowId.get(id);
      return datum ? [datum] : [];
    });
    return data.length ? [{ overlayId: overlay.id, layerId: overlay.layerId, data }] : [];
  });

type OverlayAnnotationsProps = Omit<
  AnnotationsProps,
  'groupedLineAnnotations' | 'rangeAnnotations' | 'columns' | 'simpleView'
> & {
  readonly sets: readonly OverlayAnnotationSet[];
};

/** Draws annotations overlays with the chart's own annotation renderer, one set per overlay. */
export const OverlayAnnotations = ({ sets, ...annotationsProps }: OverlayAnnotationsProps) => (
  <>
    {sets.map(({ overlay, groupedLineAnnotations, rangeAnnotations, columns }, index) => (
      <Annotations
        key={`${overlay.id}-${overlay.layerId}-${index}`}
        {...annotationsProps}
        groupedLineAnnotations={groupedLineAnnotations}
        rangeAnnotations={rangeAnnotations}
        columns={columns}
      />
    ))}
  </>
);
