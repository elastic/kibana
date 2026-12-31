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
import { Endzones, getTimeChartXDomain } from '@kbn/charts-plugin/public';
import type { DatatableUtilitiesService } from '@kbn/data-plugin/common';
import { getAccessorByDimension, getColumnByAccessor } from '@kbn/chart-expressions-common';
import type { AxisExtentConfigResult, CommonXYDataLayerConfig } from '../../common';

export interface XDomain {
  min?: number;
  max?: number;
  minInterval?: number;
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

const getNumericHistogramDomain = (
  datatableUtilitites: DatatableUtilitiesService,
  layers: CommonXYDataLayerConfig[],
  interval: number,
  hasBars: boolean
): { min: number; max: number } | undefined => {
  const domains = layers.flatMap(({ xAccessor, table }) => {
    const xColumn = xAccessor ? getColumnByAccessor(xAccessor, table.columns) : undefined;
    return (xColumn && datatableUtilitites.getNumberHistogramMeta(xColumn)?.domain) ?? [];
  });

  if (domains.length === 0) return;

  const xValues = getXValues(layers).filter(Number.isFinite);
  const min = Math.min(...domains.map((domain) => domain.min), ...xValues);
  const lastBucket = Math.max(min, ...domains.map((domain) => domain.max), ...xValues);

  // Bars already extend to the end of the last bucket.
  return { min, max: hasBars ? lastBucket : lastBucket + interval };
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
) => {
  if (!isTimeVis) {
    const baseDomain = isHistogram ? { minInterval, min: NaN, max: NaN } : undefined;

    if (isFullyQualified(baseDomain)) {
      const numericDomain = getNumericHistogramDomain(
        datatableUtilitites,
        layers,
        baseDomain.minInterval,
        hasBars
      );

      return {
        baseDomain,
        extendedDomain: {
          min: xExtent?.lowerBound ?? numericDomain?.min ?? NaN,
          max: xExtent?.upperBound ?? numericDomain?.max ?? NaN,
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

  const {
    min,
    max,
    minInterval: minIntervalForDomain,
  } = getTimeChartXDomain({
    keys: xValues,
    interval: baseDomain.minInterval,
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
  histogramMode,
  darkMode,
}: {
  baseDomain?: XDomain;
  extendedDomain?: XDomain;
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
      hideTooltips={false}
    />
  ) : null;
};
