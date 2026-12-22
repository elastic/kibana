/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isUndefined, uniq } from 'lodash';
import React from 'react';
import moment from 'moment';
import type { DomainRange } from '@elastic/charts';
import {
  Endzones,
  getTimeChartXDomain,
  type TimeChartInterval,
  type TimeChartIntervalUnit,
} from '@kbn/charts-plugin/public';
import type { DatatableUtilitiesService } from '@kbn/data-plugin/common';
import { getAccessorByDimension, getColumnByAccessor } from '@kbn/chart-expressions-common';
import type { AxisExtentConfigResult, CommonXYDataLayerConfig } from '../../common';

export interface XDomain {
  min?: number;
  max?: number;
  minInterval?: number;
}

export interface XDomainResult {
  baseDomain?: DomainRange;
  extendedDomain?: DomainRange;
  lastBucketStart?: number;
  lastBucketEnd?: number;
}

const getTimeVisMeta = (
  datatableUtilitites: DatatableUtilitiesService,
  layers: CommonXYDataLayerConfig[]
) => {
  let dateHistogram:
    | {
        meta: NonNullable<ReturnType<typeof datatableUtilitites.getDateHistogramMeta>>;
        field: string | undefined;
      }
    | undefined;
  let appliedTimeRange: ReturnType<typeof datatableUtilitites.getColumnTimeRange> | undefined;
  const domains: { min: number; max: number }[] = [];

  for (const { xAccessor, table } of layers) {
    const xColumn = xAccessor ? getColumnByAccessor(xAccessor, table.columns) : null;
    if (!xColumn) continue;

    const meta = datatableUtilitites.getDateHistogramMeta(xColumn); // called ONCE per layer
    if (meta) {
      dateHistogram ??= { meta, field: xColumn.meta.field }; // first match only
      if (meta.domain) domains.push(meta.domain); // all layers
    }

    appliedTimeRange ??= datatableUtilitites.getColumnTimeRange(xColumn); // first match only
  }

  return {
    dateHistogram,
    appliedTimeRange,
    computedDomain:
      domains.length === 0
        ? undefined
        : {
            min: Math.min(...domains.map(({ min }) => min)),
            max: Math.max(...domains.map(({ max }) => max)),
          },
  };
};

const INTERVAL_STRING_RE = /^(\d+(?:\.\d+)?)\s*(ms|[smhdwMy])$/;

const parseMetaInterval = (
  interval: string | undefined,
  minIntervalMs: number
): TimeChartInterval | undefined => {
  const match = interval?.trim().match(INTERVAL_STRING_RE);
  if (!match) return undefined;
  const parsed: TimeChartInterval = {
    value: parseFloat(match[1]),
    unit: match[2] as TimeChartIntervalUnit,
  };
  // Only preserve the meta unit (e.g. '1M' / '1y') when it matches minIntervalMs,
  // so explicit minTimeBarInterval overrides stay in effect.
  return moment.duration(parsed.value, parsed.unit).asMilliseconds() === minIntervalMs
    ? parsed
    : undefined;
};

export const getXValues = (layers: CommonXYDataLayerConfig[]) => {
  return uniq(
    layers
      .flatMap<number>(({ table, xAccessor }) => {
        const accessor = xAccessor ? getAccessorByDimension(xAccessor, table.columns) : undefined;
        return table.rows.map((row) => accessor && row[accessor] && row[accessor].valueOf());
      })
      .filter((v) => !isUndefined(v))
      .sort((a, b) => a - b)
  );
};

export const getXDomain = (
  datatableUtilitites: DatatableUtilitiesService,
  layers: CommonXYDataLayerConfig[],
  minInterval: number | undefined,
  isTimeVis: boolean,
  isHistogram: boolean,
  hasBars: boolean,
  timeZone: string,
  xExtent?: AxisExtentConfigResult
): XDomainResult => {
  if (!isTimeVis) {
    const baseDomain = isHistogram ? { minInterval, min: NaN, max: NaN } : undefined;

    if (isFullyQualified(baseDomain)) {
      if (xExtent) {
        return {
          baseDomain,
          extendedDomain: {
            min: xExtent.lowerBound ?? NaN,
            max: xExtent.upperBound ?? NaN,
            minInterval: baseDomain.minInterval,
          },
        };
      }

      const xValues = getXValues(layers);
      const domainMin = Math.min(xValues[0], baseDomain.min);
      const domainMax = Math.max(xValues[xValues.length - 1], baseDomain.max);
      return {
        baseDomain,
        extendedDomain: {
          min: domainMin,
          max: domainMax,
          minInterval: baseDomain.minInterval,
        },
      };
    } else {
      return {
        baseDomain,
        extendedDomain: baseDomain,
      };
    }
  }

  const { dateHistogram, appliedTimeRange, computedDomain } = getTimeVisMeta(
    datatableUtilitites,
    layers
  );

  const from = dateHistogram?.meta?.timeRange?.from;
  const to = dateHistogram?.meta?.timeRange?.to;

  const baseDomain = {
    min: from ? moment(from).valueOf() : NaN,
    max: to ? moment(to).valueOf() : NaN,
    minInterval,
  };

  if (!isFullyQualified(baseDomain)) {
    if (appliedTimeRange?.from && appliedTimeRange?.to) {
      const clampedDomain = {
        min: moment(appliedTimeRange.from).valueOf(),
        max: moment(appliedTimeRange.to).valueOf(),
        minInterval,
      };
      return {
        extendedDomain: clampedDomain,
        baseDomain: clampedDomain,
      };
    }

    return {
      extendedDomain: baseDomain,
      baseDomain,
    };
  }

  const xValues = getXValues(layers);
  const interval =
    parseMetaInterval(dateHistogram?.meta?.interval, baseDomain.minInterval) ??
    baseDomain.minInterval;

  const {
    min,
    max,
    minInterval: minIntervalForDomain,
    lastBucketStart,
    lastBucketEnd,
  } = getTimeChartXDomain({
    keys: xValues,
    interval,
    range: { start: baseDomain.min, end: baseDomain.max },
    timeZone,
    hasBars,
    computedDomain,
  });

  return {
    extendedDomain: {
      min,
      max,
      minInterval: minIntervalForDomain,
    },
    baseDomain,
    ...(Number.isFinite(lastBucketStart) ? { lastBucketStart } : {}),
    ...(Number.isFinite(lastBucketEnd) ? { lastBucketEnd } : {}),
  };
};

function isFullyQualified(
  xDomain: XDomain | undefined
): xDomain is { min: number; max: number; minInterval: number } {
  return Boolean(
    xDomain &&
    typeof xDomain.min === 'number' &&
    typeof xDomain.max === 'number' &&
    xDomain.minInterval
  );
}

export const XyEndzones = function ({
  baseDomain,
  extendedDomain,
  lastBucketStart,
  lastBucketEnd,
  histogramMode,
  darkMode,
}: {
  baseDomain?: XDomain;
  extendedDomain?: XDomain;
  lastBucketStart?: number;
  lastBucketEnd?: number;
  histogramMode: boolean;
  darkMode: boolean;
}) {
  return isFullyQualified(baseDomain) && isFullyQualified(extendedDomain) ? (
    <Endzones
      isFullBin={!histogramMode}
      isDarkMode={darkMode}
      domainStart={baseDomain.min}
      domainEnd={baseDomain.max}
      interval={extendedDomain.minInterval}
      domainMin={extendedDomain.min}
      domainMax={extendedDomain.max}
      lastBucketStart={lastBucketStart}
      lastBucketEnd={lastBucketEnd}
      hideTooltips={false}
    />
  ) : null;
};
