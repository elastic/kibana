/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apm } from '@elastic/apm-rum';
import type { LensApiConfig, LensAttributes, LensConfigBuilder } from '@kbn/lens-embeddable-utils';
import {
  getApiChartType,
  LensPanelTransformError,
  type LensTransformDirection,
} from '../common/transforms/transform_error';

interface LensTransformErrorOptions {
  direction: LensTransformDirection;
  source: string;
  chartType?: string | null;
  cause: unknown;
}

/** Thrown when Lens fails to convert between the API format and the Lens state. */
export class LensTransformError extends Error {
  public readonly direction: LensTransformDirection;
  public readonly source: string;
  public readonly chartType?: string | null;
  public readonly cause: unknown;

  constructor({ direction, source, chartType, cause }: LensTransformErrorOptions) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(
      `Unable to transform ${direction === 'from_api' ? 'from' : 'to'} the Lens API format: ${reason}`
    );
    this.name = 'LensTransformError';
    this.direction = direction;
    this.source = source;
    this.chartType = chartType;
    this.cause = cause;
  }
}

const ERROR_TYPE_BY_DIRECTION: Readonly<Record<LensTransformDirection, string>> = {
  from_api: 'LensTransformFromApiFailure',
  to_api: 'LensTransformToApiFailure',
};

/**
 * Runs a Lens API format transform. When the API format feature flag is enabled (builder.isEnabled)
 * the original failure is reported to APM RUM and rethrown as a LensTransformError; otherwise the original error is rethrown.
 */
export const withLensTransformErrorReporting = <T>(
  {
    builder,
    direction,
    source,
    config,
  }: {
    builder: Pick<LensConfigBuilder, 'isEnabled' | 'getType' | 'getCompatibleType'>;
    direction: LensTransformDirection;
    source: string;
    /** What is being transformed; labels the failure with its API chart type. */
    config?: LensAttributes | LensApiConfig;
  },
  transform: () => T
): T => {
  try {
    return transform();
  } catch (error) {
    if (!builder.isEnabled || error instanceof LensTransformError) {
      // relay error when lens.apiFormat is disabled, or error alreay captured
      throw error;
    }

    const panelError = error instanceof LensPanelTransformError ? error : undefined;
    // label every path with the API chart type (xy, treemap), whatever format it started from
    const resolvedChartType =
      (config ? getApiChartType(builder, config) : undefined) ?? panelError?.chartType;
    const transformError = new LensTransformError({
      direction,
      source,
      chartType: resolvedChartType,
      cause: error,
    });
    // RUM drops object-valued error properties such as `cause`, and APM groups errors by type and
    // stack frames, so report the original error and carry the context in the labels
    const originalError = panelError ? panelError.cause : error;
    apm.captureError(originalError instanceof Error ? originalError : transformError, {
      labels: {
        error_type: ERROR_TYPE_BY_DIRECTION[direction],
        source,
        chart_type: resolvedChartType ?? 'unknown',
      },
    });
    throw transformError;
  }
};
