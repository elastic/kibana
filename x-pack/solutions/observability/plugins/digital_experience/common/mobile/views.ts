/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HistogramBuckets } from '../types/applications';

/** Rows of each table of the Views section. */
export const MOBILE_VIEWS_LIMIT = 10;

/** Loads a screen needs before it is ranked among the slowest, so a few loads can't rank it. */
export const MOBILE_VIEWS_MIN_LOADS = 20;

export interface MobileViewUsage {
  screen: string;
  loads: number;
  users: number;
}

export interface MobileViewErrors {
  screen: string;
  errors: number;
  /** Errors ÷ loads of the screen; undefined when the screen has no loads. */
  errorRate?: number;
}

export interface MobileViewLoadTime {
  screen: string;
  loads: number;
  /** In milliseconds. */
  averageLoadTimeMs: number;
}

export interface MobileViewCrashes {
  screen: string;
  crashes: number;
}

export interface MobileViewsResponse {
  byUsage: MobileViewUsage[];
  byErrors: MobileViewErrors[];
  slowest: MobileViewLoadTime[];
  crashes: MobileViewCrashes[];
}

export interface MobileRenderingBucket {
  /** Start of the bucket, in milliseconds. */
  timestamp: number;
  /** Screen visits that sent a rendering event. */
  visits: number;
  /** Of those, the visits with at least one frozen frame. */
  frozenVisits: number;
  slowFrames: number;
  totalFrames: number;
}

export interface MobileRenderingResponse {
  /** The buckets the series covers; only those with frame data have a point. */
  histogram: HistogramBuckets;
  buckets: MobileRenderingBucket[];
}

/** Visits with a frozen frame as a percentage of the visits that sent frame data. */
export const frozenVisitsPercent = ({ visits, frozenVisits }: MobileRenderingBucket): number =>
  visits > 0 ? (frozenVisits / visits) * 100 : 0;

/** Slow frames as a percentage of all frames of the visits that sent frame data. */
export const slowFramesPercent = ({ slowFrames, totalFrames }: MobileRenderingBucket): number =>
  totalFrames > 0 ? (slowFrames / totalFrames) * 100 : 0;
