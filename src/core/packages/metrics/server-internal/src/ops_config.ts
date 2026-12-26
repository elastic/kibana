/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { schema } from '@kbn/config-schema';
import type { ServiceConfigDescriptor } from '@kbn/core-base-server-internal';
import type { Duration } from 'moment';
import { PROFILING_DIR_MAX_LENGTH } from './event_loop_watchdog/sanitize';

/** @internal */
export const OPS_CONFIG_PATH = 'ops' as const;

/** @internal */
const OPS_METRICS_INTERVAL = '5s';

export { PROFILING_DIR_MAX_LENGTH };

/** @internal */
interface OpsConfigCGroupOverridesOps {
  cpuPath?: string;
  cpuAcctPath?: string;
}

/** @internal */
export interface OpsConfigEventLoopWatchdogProfiling {
  startAfter: Duration;
  maxDuration: Duration;
  cooldown: Duration;
}

/** @internal */
export interface OpsConfigEventLoopWatchdog {
  enabled: boolean;
  blockThreshold: Duration;
  profiling: OpsConfigEventLoopWatchdogProfiling & { dir?: string };
  startup: {
    blockThreshold?: Duration;
    profiling: Partial<Omit<OpsConfigEventLoopWatchdogProfiling, 'startAfter'>>;
  };
}

/** @internal */
export interface OpsConfigType {
  interval: Duration;
  cGroupOverrides: OpsConfigCGroupOverridesOps;
  eventLoopWatchdog: OpsConfigEventLoopWatchdog;
}

const blockThresholdBounds = { min: '200ms', max: '60s' } as const;
/**
 * Bounds of `profiling.startAfter` and of the per-phase `startAfter` feature flags, in
 * milliseconds. The maximum is low enough for a profile to finish before a liveness probe restarts
 * a blocked Kibana. The minimum leaves short blocks time to sample after the profiler's cold start.
 * @internal
 */
export const START_AFTER_BOUNDS_MS = { min: 500, max: 240_000 } as const;
// A longer capture makes a larger profile, which the worker holds in memory. A shorter one can
// end before the profiler's ~1.5s cold start on Serverless, leaving it empty.
const maxDurationBounds = { min: '2s', max: '10s' } as const;
const cooldownBounds = { min: '10s', max: '24h' } as const;

const configSchema = schema.object({
  interval: schema.duration({ defaultValue: OPS_METRICS_INTERVAL }),
  cGroupOverrides: schema.object({
    cpuPath: schema.maybe(schema.string()),
    cpuAcctPath: schema.maybe(schema.string()),
  }),
  eventLoopWatchdog: schema.object({
    // Fallback value of the `core.eventLoopWatchdog.enabled` feature flag, read at startup.
    // It has no effect where a flag provider or a `feature_flags.overrides` entry sets the flag.
    enabled: schema.boolean({ defaultValue: false }),
    // Minimum block length to detect in the `running` phase.
    blockThreshold: schema.duration({ defaultValue: '200ms', ...blockThresholdBounds }),
    // CPU profiling settings for long blocks. `startAfter` and `dir` apply to both phases; the
    // others apply to the `running` phase and are the defaults for `startup.profiling`. A
    // role-specific feature flag enables profiling.
    profiling: schema.object({
      // Start a profile when a block reaches this duration, or the block threshold if that's
      // longer: a block is only detected once it reaches the block threshold. Applies to both
      // phases; the per-phase `startAfter` feature flags override it.
      startAfter: schema.duration({ defaultValue: '30s', ...START_AFTER_BOUNDS_MS }),
      // Maximum duration of one profile capture.
      maxDuration: schema.duration({ defaultValue: '10s', ...maxDurationBounds }),
      // Minimum wait after a capture before another can start.
      cooldown: schema.duration({ defaultValue: '1m', ...cooldownBounds }),
      // Directory for profile files. Use an absolute path; a relative one resolves against the
      // directory Kibana was started from. Defaults to Node's `--diagnostic-dir`; without either,
      // no files are written. `bin/kibana` sets `--diagnostic-dir` to its `data` directory on
      // Linux, macOS and in Docker.
      dir: schema.maybe(schema.string({ minLength: 1, maxLength: PROFILING_DIR_MAX_LENGTH })),
    }),
    startup: schema.object({
      // Same for blocks that start in the `starting` phase; falls back to `blockThreshold`.
      blockThreshold: schema.maybe(schema.duration(blockThresholdBounds)),
      // Profiling settings for startup blocks. Each unset value uses its setting above.
      profiling: schema.object({
        maxDuration: schema.maybe(schema.duration(maxDurationBounds)),
        cooldown: schema.maybe(schema.duration(cooldownBounds)),
      }),
    }),
  }),
});

export const opsConfig: ServiceConfigDescriptor<OpsConfigType> = {
  path: OPS_CONFIG_PATH,
  schema: configSchema,
};
