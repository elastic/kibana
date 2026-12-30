/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LensApiConfig, LensAttributes, LensConfigBuilder } from '@kbn/lens-embeddable-utils';

/** `from_api` converts the API format to Lens state, `to_api` converts Lens state to the API format. */
export type LensTransformDirection = 'from_api' | 'to_api';

/** Thrown when the Lens API format builder fails to transform a dashboard panel. */
export class LensPanelTransformError extends Error {
  public readonly direction: LensTransformDirection;
  public readonly chartType: string;
  public readonly cause: unknown;

  constructor({
    direction,
    chartType,
    cause,
  }: {
    direction: LensTransformDirection;
    chartType: string | null | undefined;
    cause: unknown;
  }) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    const chart = chartType ?? 'unknown';
    const target = direction === 'from_api' ? 'from' : 'to';
    super(`Lens "${chart}" chart failed to transform ${target} the API format: ${reason}`);
    this.name = 'LensPanelTransformError';
    this.direction = direction;
    this.chartType = chart;
    this.cause = cause;
  }
}

/**
 * Resolves the API chart type (`xy`, `treemap`) of Lens attributes or an API config, to name a failed
 * transform. Never throws: a chart it cannot resolve keeps the name its own format gives it.
 */
export const getApiChartType = (
  builder: Pick<LensConfigBuilder, 'getType' | 'getCompatibleType'>,
  config: LensAttributes | LensApiConfig
): string | undefined => {
  const type = builder.getType(config) ?? undefined;
  if (!('visualizationType' in config)) {
    // an API config already carries its API type
    return type;
  }
  try {
    return builder.getCompatibleType(config);
  } catch {
    // unknown visualization type or partition shape
    return type;
  }
};

/** Runs a builder transform and rethrows any failure as a LensPanelTransformError with its context. */
export const withLensPanelTransformContext = <T>(
  {
    direction,
    chartType,
  }: { direction: LensTransformDirection; chartType: string | null | undefined },
  transform: () => T
): T => {
  try {
    return transform();
  } catch (cause) {
    throw new LensPanelTransformError({ direction, chartType, cause });
  }
};
