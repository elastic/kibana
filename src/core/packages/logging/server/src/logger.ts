/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Duration } from 'moment-timezone';
import type { LogLevelId, MetaFilterConfig } from '@kbn/logging';

export type { MetaFilterConfig };

/**
 * Per-logger rate limit configuration.
 *
 * @public
 */
export interface LoggerRateLimitConfig {
  /** Whether rate limiting is active. Defaults to `true` when `rateLimit` is configured. Set to `false` to opt out of an inherited rate limit. */
  enabled?: boolean;
  /** Token-bucket capacity (and records replenished per `window`) for each log level on this logger. Required integer >= 1 when `enabled` is `true`. */
  maxRecords?: number;
  /** Token-bucket replenishment period (defaults to `1m`, minimum `1s`). Suppression summaries are emitted lazily at most once per `window` on subsequent activity. */
  window?: Duration;
}

/**
 * Describes the configuration of a given logger.
 *
 * @public
 */
export interface LoggerConfigType {
  appenders: string[];
  name: string;
  level: LogLevelId;
  /**
   * Meta-based filters to apply on top of the nominal log level.
   * Omit or set to `[]` to inherit from the nearest ancestor with filters configured.
   * Set to `null` to opt out of inherited filters.
   */
  filters?: MetaFilterConfig[] | null;
  /**
   * Per-logger rate limit applied independently per log level (excluding `fatal`).
   * Omit to inherit from the nearest ancestor. Set `{ enabled: false }` to opt out.
   */
  rateLimit?: LoggerRateLimitConfig;
}
