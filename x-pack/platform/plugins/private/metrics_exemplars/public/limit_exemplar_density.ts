/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { calculateBounds } from '@kbn/data-plugin/common';
import type { TimeRange } from '@kbn/es-query';
import type { LensXYOverlayDatum } from '@kbn/lens-common';
import { clamp, groupBy, mean, orderBy } from 'lodash';
import { SIGMA_MULTIPLIER, SLICE_COUNT } from './constants';
import { getTimestamp, getValue } from './exemplar_accessors';

const standardDeviation = (values: number[]): number => {
  const avg = mean(values);
  const variance = mean(values.map((value) => (value - avg) ** 2));

  return Math.sqrt(variance);
};

/** Keeps the highest exemplar of a slice, then any lower one that is more than `threshold` below it. */
export const limitVerticalDensity = (
  exemplars: LensXYOverlayDatum[],
  threshold: number
): LensXYOverlayDatum[] => {
  // Highest value first, so the peak is always kept. If equal values, the newer one wins.
  const highestFirst = orderBy(exemplars, [getValue, getTimestamp], ['desc', 'desc']);

  const kept: LensXYOverlayDatum[] = [];
  // Nothing kept yet, so the first exemplar always passes the check below.
  let lastKeptValue = Infinity;

  for (const exemplar of highestFirst) {
    const value = getValue(exemplar);

    // Compared to the last exemplar we kept
    if (lastKeptValue - value > threshold) {
      kept.push(exemplar);
      lastKeptValue = value;
    }
  }

  return kept;
};

/**
 * Draws fewer exemplars where they overlap. The time range is cut into equal slices, and each
 * slice keeps its highest exemplar plus any that fall below it above the given threshold.
 */
export const limitExemplarDensity = (
  exemplars: LensXYOverlayDatum[],
  timeRange?: TimeRange
): LensXYOverlayDatum[] => {
  // The time range can be relative, like "now-15m", so turn it into real timestamps first.
  const { min, max } = timeRange ? calculateBounds(timeRange) : {};
  if (exemplars.length < 2 || !min || !max) {
    return exemplars;
  }

  const start = min.valueOf();
  const end = max.valueOf();
  const sliceWidth = (end - start) / SLICE_COUNT;

  // Which slice an exemplar falls into.
  const sliceIndex = (exemplar: LensXYOverlayDatum) => {
    const elapsed = getTimestamp(exemplar) - start;
    const index = Math.floor(elapsed / sliceWidth);

    // Handle exemplars falling outside of the time range.
    return clamp(index, 0, SLICE_COUNT - 1);
  };

  // Each exemplar lands in exactly one slice
  const slices = groupBy(exemplars, sliceIndex);
  const threshold = SIGMA_MULTIPLIER * standardDeviation(exemplars.map(getValue));

  return Object.values(slices).flatMap((slice) => limitVerticalDensity(slice, threshold));
};
