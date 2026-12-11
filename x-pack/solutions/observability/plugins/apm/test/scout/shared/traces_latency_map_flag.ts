/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiServicesFixture } from '@kbn/scout-oblt';

// Mirrors `OBSERVABILITY_TRACES_LATENCY_MAP_ENABLED_FEATURE_FLAG_KEY` in
// `apm/common/apm_feature_flags.ts`. The Scout projects don't reference the APM plugin, so the
// key is duplicated here.
const TRACES_LATENCY_MAP_ENABLED_FEATURE_FLAG_KEY = 'observability.tracesLatencyMapEnabled';

type CoreApiServices = Pick<ApiServicesFixture, 'core'>;

/**
 * Turns the traces latency map feature flag on for the whole Kibana server: the map shows
 * on the Traces page, and in Discover. Keep it out of parallel suites, where it would reach
 * the other workers, and always pair it with `removeTracesLatencyMapOverride` in teardown.
 * Local servers only: `PUT /internal/core/_settings` needs `coreApp.allowDynamicConfigOverrides`,
 * which Cloud deployments don't set, so tag suites with the `@local-*` tags.
 */
export const enableTracesLatencyMap = async ({ core }: CoreApiServices): Promise<void> => {
  await core.settings({
    'feature_flags.overrides': { [TRACES_LATENCY_MAP_ENABLED_FEATURE_FLAG_KEY]: true },
  });
};

/**
 * Removes the override added by `enableTracesLatencyMap`, so the flag goes back to its
 * default (off).
 */
export const removeTracesLatencyMapOverride = async ({ core }: CoreApiServices): Promise<void> => {
  await core.settings({
    'feature_flags.overrides': { [TRACES_LATENCY_MAP_ENABLED_FEATURE_FLAG_KEY]: null },
  });
};
